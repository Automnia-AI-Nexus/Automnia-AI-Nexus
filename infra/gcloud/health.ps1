[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]{4,28}[a-z0-9]$')][string]$ProjectId,
  [string]$Region,
  [string]$BaseUrl,
  [int]$TimeoutSeconds,
  [ValidateSet('active', 'read_only')][string]$ExpectedWriteMode = 'active',
  [switch]$CheckRelayLimits,
  [switch]$SkipGmail
)

. (Join-Path $PSScriptRoot 'Common.ps1')
$config = Get-AutomniaConfig
if (-not $Region) { $Region = $config.Region }
if (-not $TimeoutSeconds) { $TimeoutSeconds = $config.HealthTimeoutSeconds }
if (-not $BaseUrl) { $BaseUrl = Get-ServiceUrl -ProjectId $ProjectId -Region $Region -ServiceName $config.ServiceName }
$BaseUrl = $BaseUrl.TrimEnd('/')

$health = Wait-HttpJson -Url "$BaseUrl/health" -TimeoutSeconds $TimeoutSeconds
$ready = Wait-HttpJson -Url "$BaseUrl/ready" -TimeoutSeconds $TimeoutSeconds
$expectedPlanHash = Get-LocalPlanMappingHash
$expectedSelectableModels = @($config.AutomniaRelaySelectableModels | ForEach-Object { ([string]$_).Trim().ToLowerInvariant() } | Where-Object { $_ } | Sort-Object -Unique)
$actualSelectableModels = @((Get-ObjectPropertyValue $health 'aiRelaySelectableModels') | ForEach-Object { ([string]$_).Trim().ToLowerInvariant() } | Where-Object { $_ } | Sort-Object -Unique)
$billing = Get-ObjectPropertyValue $health 'billing'
$platforms = @('windows-x64', 'macos-arm64', 'macos-x64', 'linux-appimage-x64', 'linux-deb-x64')
$configuredPlatforms = @(Get-ObjectPropertyValue $health.commerce 'installerPlatforms')

$checks = [ordered]@{
  healthy = $health.ok -eq $true
  sameService = $ready.service -eq $health.service -and $ready.version -eq $health.version -and $ready.schemaVersion -eq $health.schemaVersion
  service = $health.service -eq $config.ServiceName
  schemaVersion = $health.schemaVersion -eq $config.SchemaVersion
  relayModel = $health.aiRelayModel -eq $config.AutomniaRelayModel
  relaySelectableModels = (($expectedSelectableModels | ConvertTo-Json -Compress) -eq ($actualSelectableModels | ConvertTo-Json -Compress))
  tokensPerCredit = [int](Get-ObjectPropertyValue $billing 'tokensPerCredit') -eq [int]$config.TokensPerCredit
  emailProvider = ([string](Get-ObjectPropertyValue (Get-ObjectPropertyValue $health 'commerce') 'emailDeliveryProvider')) -eq $config.EmailProvider
  emailSender = (Get-ObjectPropertyValue $health.commerce 'emailDeliverySender') -eq $config.EmailSender
  emailMailbox = $config.EmailProvider -ne 'microsoft_graph' -or (Get-ObjectPropertyValue $health.commerce 'emailDeliveryMailbox') -eq $config.EmailMailbox
  shopifyStore = (Get-ObjectPropertyValue $health.commerce 'shopifyStoreDomain') -eq $config.ShopifyStoreDomain
  shopifyAdmin = (Get-ObjectPropertyValue $health.commerce 'shopifyAdminConfigured') -eq $true
  installerPortal = (Get-ObjectPropertyValue $health.commerce 'installerPortalConfigured') -eq $true
  installerPlatforms = @($platforms | Where-Object { $_ -notin $configuredPlatforms }).Count -eq 0
  vertexLocation = $health.vertexLocation -eq $config.VertexLocation
  writeMode = $health.writeMode -eq $ExpectedWriteMode
  firestore = $health.storage -eq 'firestore'
  readiness = $ready.ok -eq $true
  checkout = $health.commerce.checkoutConfigured -eq $true
  planMappings = $health.commerce.planMappingsConfigured -eq $true
  planMappingHash = $health.commerce.planMappingHash -eq $expectedPlanHash
  webhookSecrets = $health.commerce.webhookSecretsConfigured -eq $true
  emailDelivery = $health.commerce.emailDeliveryConfigured -eq $true
}
if ($CheckRelayLimits) {
  foreach ($key in @('MaxInputTokens','MaxOutputTokens','MaxToolTokens','MaxTools','MaxHistoryMessages','MaxInlineImages','MaxInlineImageChars','MaxTotalInlineImageChars')) {
    $checks["relay$key"] = [int](Get-ObjectPropertyValue $health.tokenOptimization $key) -eq [int]$config["Relay$key"]
  }
}
$passed = -not ($checks.Values -contains $false)
$result = [pscustomobject]@{
  Passed = $passed
  ProjectId = $ProjectId
  BaseUrl = $BaseUrl
  Revision = $health.revision
  Version = $health.version
  SchemaVersion = $health.schemaVersion
  Checks = $checks
}
if (-not $passed) { throw "Cloud Run health contract failed: $($result | ConvertTo-Json -Depth 10 -Compress)" }
$result
