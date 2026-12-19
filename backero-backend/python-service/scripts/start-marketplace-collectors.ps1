param(
    [int]$NetworkWaitSeconds = 180
)

$ErrorActionPreference = 'Stop'
$serviceRoot = Split-Path -Parent $PSScriptRoot
$ecosystem = Join-Path $serviceRoot 'mirrors.ecosystem.config.cjs'
$logDir = Join-Path $serviceRoot 'data\startup-logs'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null

# Do not start a browser before Wi-Fi/Ethernet has a route. This makes a
# Windows startup reliable on office networks that connect a few seconds late.
$deadline = (Get-Date).AddSeconds($NetworkWaitSeconds)
while ((Get-Date) -lt $deadline) {
    if (Test-Connection -ComputerName '1.1.1.1' -Count 1 -Quiet -ErrorAction SilentlyContinue) { break }
    Start-Sleep -Seconds 5
}
if (-not (Test-Connection -ComputerName '1.1.1.1' -Count 1 -Quiet -ErrorAction SilentlyContinue)) {
    throw 'Marketplace collectors were not started because the network was unavailable.'
}

# On Windows each seller keeper is deliberately visible. If a portal session
# expired, its normal sign-in/OTP page appears and the account owner completes
# it directly; no password, cookie, or OTP is read by this script.
$env:MARKETPLACE_KEEPER_HEADLESS = 'false'
$env:AMAZON_BROWSER_HEADED = 'true'
$pm2 = (Get-Command pm2 -ErrorAction Stop).Source
$names = 'amazon-seller-browser,marketplace-mirror-amazon,marketplace-mirror-flipkart,marketplace-mirror-meesho,marketplace-mirror-snapdeal,meesho-scheduler,snapdeal-scheduler,flipkart-scheduler,meesho-watchdog,snapdeal-watchdog'

& $pm2 start $ecosystem --only $names | Out-File (Join-Path $logDir 'marketplace-startup.log') -Append
& $pm2 save | Out-File (Join-Path $logDir 'marketplace-startup.log') -Append
