$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'start-marketplace-collectors.ps1'
$taskName = 'Backero Marketplace Collectors'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptPath`""
$trigger = New-ScheduledTaskTrigger -AtLogOn
$trigger.Delay = 'PT1M'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
try {
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Starts Backero marketplace login windows and collectors after Windows sign-in.' -Force -ErrorAction Stop | Out-Null
    Write-Output "Installed scheduled task: $taskName"
} catch {
    # Some Windows policies forbid Scheduled Tasks for standard users. The
    # current user's Startup folder has the same logon behaviour and needs no
    # administrator access.
    $startup = [Environment]::GetFolderPath('Startup')
    $launcher = Join-Path $startup 'Backero Marketplace Collectors.cmd'
    $content = "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptPath`"`r`n"
    Set-Content -LiteralPath $launcher -Value $content -Encoding ASCII
    Write-Output "Installed Startup launcher: $launcher"
}
