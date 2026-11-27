targetScope = 'resourceGroup'

@description('Azure region for all resources.')
param location string = resourceGroup().location

@description('Short name used to derive resource names.')
param appName string = 'supplyshock'

@description('GitHub repository (owner/name) allowed to deploy via OIDC.')
param githubRepo string = 'ragmha/supply-shock-sim'

@description('Optional immutable-ID form of the repo used in OIDC subjects (owner@ownerId/name@repoId).')
param githubRepoWithIds string = ''

@description('Full container image reference. Leave empty to provision shared infrastructure only.')
param containerImage string = ''

@secure()
@description('Key required to toggle chaos mode on the deployed app.')
param chaosKey string

@description('Deploy the Azure SRE Agent.')
param deploySreAgent bool = true

@allowed(['Review', 'Autonomous'])
param sreAgentActionMode string = 'Review'

var suffix = uniqueString(resourceGroup().id)
var deployApp = !empty(containerImage)
var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
}

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'law-${appName}-${suffix}'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource appi 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${appName}-${suffix}'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: law.id
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'acr${appName}${suffix}'
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${appName}-app'
  location: location
}

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, appIdentity.id, roles.acrPull)
  scope: acr
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// GitHub Actions deploy identity: OIDC federated credential, no secrets stored in GitHub.
resource githubIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${appName}-github'
  location: location
}

resource githubFederation 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: githubIdentity
  name: 'github-main'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubRepo}:ref:refs/heads/main'
    audiences: ['api://AzureADTokenExchange']
  }
}

// Federated credentials on one identity must be created sequentially.
resource githubFederationIds 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = if (!empty(githubRepoWithIds)) {
  parent: githubIdentity
  name: 'github-main-ids'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubRepoWithIds}:ref:refs/heads/main'
    audiences: ['api://AzureADTokenExchange']
  }
  dependsOn: [githubFederation]
}

resource githubContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, githubIdentity.id, roles.contributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.contributor)
    principalId: githubIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource cae 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-${appName}-${suffix}'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: law.properties.customerId
        sharedKey: law.listKeys().primarySharedKey
      }
    }
  }
}

resource app 'Microsoft.App/containerApps@2024-03-01' = if (deployApp) {
  name: 'ca-${appName}'
  location: location
  tags: { 'azd-service-name': 'web' }
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${appIdentity.id}': {} }
  }
  properties: {
    managedEnvironmentId: cae.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
      }
      registries: [
        {
          server: acr.properties.loginServer
          identity: appIdentity.id
        }
      ]
      secrets: [
        { name: 'appi-connection-string', value: appi.properties.ConnectionString }
        { name: 'chaos-key', value: chaosKey }
      ]
    }
    template: {
      containers: [
        {
          name: 'web'
          image: containerImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', secretRef: 'appi-connection-string' }
            { name: 'CHAOS_KEY', secretRef: 'chaos-key' }
            { name: 'OTEL_SERVICE_NAME', value: 'supply-shock-sim' }
          ]
          probes: [
            { type: 'Liveness', httpGet: { path: '/api/health', port: 8080 }, periodSeconds: 10 }
            { type: 'Readiness', httpGet: { path: '/api/health', port: 8080 }, periodSeconds: 5 }
          ]
        }
      ]
      // SQLite is in-process and seeded at startup, so keep a single replica for consistent demos.
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
  dependsOn: [acrPull]
}

resource failedRequestsAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-${appName}-failed-requests'
  location: 'global'
  properties: {
    description: 'Supply Shock Simulator API is returning failures (HTTP 5xx). Investigate the container app ca-${appName}.'
    severity: 1
    enabled: true
    scopes: [appi.id]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT5M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'FailedRequests'
          metricNamespace: 'microsoft.insights/components'
          metricName: 'requests/failed'
          operator: 'GreaterThan'
          threshold: 5
          timeAggregation: 'Count'
        }
      ]
    }
  }
}

resource slowRequestsAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-${appName}-slow-requests'
  location: 'global'
  properties: {
    description: 'Supply Shock Simulator API average response time is above 2 seconds. Investigate the container app ca-${appName}.'
    severity: 2
    enabled: true
    scopes: [appi.id]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT5M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'SlowRequests'
          metricNamespace: 'microsoft.insights/components'
          metricName: 'requests/duration'
          operator: 'GreaterThan'
          threshold: 2000
          timeAggregation: 'Average'
        }
      ]
    }
  }
}

module sreAgent 'sre-agent.bicep' = if (deploySreAgent) {
  name: 'sre-agent'
  params: {
    location: location
    agentName: 'sre-${appName}'
    suffix: suffix
    actionMode: sreAgentActionMode
  }
}

output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output containerAppName string = deployApp ? app.name : ''
output appUrl string = deployApp ? 'https://${app!.properties.configuration.ingress.fqdn}' : ''
output githubClientId string = githubIdentity.properties.clientId
output appInsightsName string = appi.name
output sreAgentPortalUrl string = deploySreAgent ? sreAgent!.outputs.portalUrl : ''
