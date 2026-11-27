// Azure SRE Agent scoped to this resource group, modelled on github.com/microsoft/sre-agent templates.
param location string
param agentName string
param suffix string

@allowed(['Review', 'Autonomous'])
param actionMode string = 'Review'

var roles = {
  reader: 'acdd72a7-3385-48ef-bd42-f606fba81ae7'
  logAnalyticsReader: '73c42c96-874c-492b-b04d-ab87d138a893'
  monitoringContributor: '749f88d5-cbae-40b8-bcfc-e573ddc772fa'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  sreAgentAdmin: 'e79298df-d852-4c6d-84f9-5d13249d1e55'
}
// High access (Contributor) lets the agent propose and, after approval, run mitigations such as restarts or revision rollbacks.
var targetRoles = [roles.reader, roles.logAnalyticsReader, roles.monitoringContributor, roles.contributor]

resource agentLaw 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'law-${agentName}-${suffix}'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource agentAppi 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${agentName}-${suffix}'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    Request_Source: 'SreAgent'
    WorkspaceResourceId: agentLaw.id
  }
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${agentName}'
  location: location
}

resource uamiRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for role in targetRoles: {
    name: guid(resourceGroup().id, identity.id, role)
    properties: {
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role)
      principalId: identity.properties.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

#disable-next-line BCP081
resource agent 'Microsoft.App/agents@2025-05-01-preview' = {
  name: agentName
  location: location
  identity: {
    type: 'SystemAssigned, UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    knowledgeGraphConfiguration: {
      identity: identity.id
      managedResources: [resourceGroup().id]
    }
    actionConfiguration: {
      accessLevel: 'High'
      identity: identity.id
      mode: actionMode
    }
    logConfiguration: {
      applicationInsightsConfiguration: {
        appId: agentAppi.properties.AppId
        connectionString: agentAppi.properties.ConnectionString
      }
    }
    upgradeChannel: 'Stable'
    defaultModel: {
      provider: 'MicrosoftFoundry'
      name: 'Automatic'
    }
  }
  dependsOn: [uamiRoles]
}

resource systemMiRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for role in targetRoles: {
    name: guid(resourceGroup().id, agentName, 'system', role)
    properties: {
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role)
      principalId: agent.identity.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource deployerAdmin 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(agent.id, deployer().objectId, roles.sreAgentAdmin)
  scope: agent
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.sreAgentAdmin)
    principalId: deployer().objectId
    principalType: 'User'
  }
}

output agentId string = agent.id
output portalUrl string = 'https://sre.azure.com'
