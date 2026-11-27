#requires -Version 7
<#
.SYNOPSIS
  Provisions Azure infrastructure, builds the image in ACR, deploys the app and Azure SRE Agent,
  and configures GitHub Actions variables for OIDC deployments.
#>
param(
  [string]$ResourceGroup = 'rg-supply-shock-sim',
  [string]$Location = 'swedencentral',
  [string]$GitHubRepo = 'ragmha/supply-shock-sim',
  [switch]$SkipGitHubVariables
)
$ErrorActionPreference = 'Stop'
$env:PYTHONIOENCODING = 'utf-8'
$root = Split-Path $PSScriptRoot -Parent
$template = Join-Path $PSScriptRoot 'main.bicep'

function Invoke-Az { $out = az @args; if ($LASTEXITCODE) { throw "az $($args -join ' ') failed" }; $out }

Write-Host "==> Resource group $ResourceGroup ($Location)"
Invoke-Az group create -n $ResourceGroup -l $Location -o none

$chaosKey = $env:CHAOS_KEY
if (-not $chaosKey) {
  $existing = az containerapp secret show -n ca-supplyshock -g $ResourceGroup --secret-name chaos-key --query value -o tsv 2>$null
  $chaosKey = if ($LASTEXITCODE -eq 0 -and $existing) { $existing } else { [guid]::NewGuid().ToString('N').Substring(0, 16) }
}

$repoInfo = gh api "repos/$GitHubRepo" --jq '"\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"' 2>$null
$repoWithIds = if ($LASTEXITCODE -eq 0) { $repoInfo } else { '' }

Write-Host '==> Phase 1: shared infrastructure + SRE Agent'
$infra = Invoke-Az deployment group create -g $ResourceGroup -n infra --template-file $template `
  -p githubRepo=$GitHubRepo githubRepoWithIds=$repoWithIds chaosKey=$chaosKey --query properties.outputs -o json | ConvertFrom-Json
$acrName = $infra.acrName.value

$tag = (git -C $root rev-parse --short HEAD 2>$null) ?? 'manual'
$image = "$($infra.acrLoginServer.value)/supply-shock-sim:$tag"
Write-Host "==> Building $image in ACR"
Invoke-Az acr build -r $acrName -t "supply-shock-sim:$tag" --build-arg APP_VERSION=$tag --no-logs $root -o none

Write-Host '==> Phase 2: container app'
$out = Invoke-Az deployment group create -g $ResourceGroup -n app --template-file $template `
  -p githubRepo=$GitHubRepo githubRepoWithIds=$repoWithIds chaosKey=$chaosKey containerImage=$image --query properties.outputs -o json | ConvertFrom-Json

if (-not $SkipGitHubVariables) {
  Write-Host "==> Setting GitHub Actions variables on $GitHubRepo"
  $account = Invoke-Az account show -o json | ConvertFrom-Json
  @{
    AZURE_CLIENT_ID       = $out.githubClientId.value
    AZURE_TENANT_ID       = $account.tenantId
    AZURE_SUBSCRIPTION_ID = $account.id
    AZURE_RESOURCE_GROUP  = $ResourceGroup
    ACR_NAME              = $acrName
    CONTAINER_APP_NAME    = $out.containerAppName.value
  }.GetEnumerator() | ForEach-Object { gh variable set $_.Key --body $_.Value --repo $GitHubRepo | Out-Null }
}

Write-Host ''
Write-Host "App URL:        $($out.appUrl.value)"
Write-Host "SRE Agent:      $($out.sreAgentPortalUrl.value)  (agent: sre-supplyshock)"
Write-Host "Chaos key:      retrieve with: az containerapp secret show -n ca-supplyshock -g $ResourceGroup --secret-name chaos-key --query value -o tsv"
