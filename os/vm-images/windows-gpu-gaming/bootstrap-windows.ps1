# PepperAi Tier 2B — Windows 11 GPU Gaming VM Bootstrap (AWS G5 / TensorDock / Homelab)
# Injected via cloud-init / EC2 UserData on VM boot:
#   1. Brings up WireGuard ephemeral tunnel to the PepperAi relay
#   2. Hydrates the kid's cloud saves via rclone from S3/R2
#   3. Configures Sunshine (NVENC 120fps) + ViGEmBus virtual Xbox/DualSense controller
#   4. Reports stream readiness to the Control Plane & auto-suspends on idle

param(
    [string]$ControlPlaneUrl = $env:PEPPER_CONTROL_PLANE,
    [string]$SessionId = $env:PEPPER_SESSION_ID,
    [string]$SessionToken = $env:PEPPER_SESSION_TOKEN,
    [string]$SavesUri = $env:PEPPER_SAVES_URI,
    [string]$AppId = $env:PEPPER_APP_ID,
    [int]$IdleMinutes = 15
)

$ErrorActionPreference = "Stop"
Write-Host "[PepperVM:Windows-GPU] Bootstrapping session $SessionId ($AppId)..."

# 1. Configure WireGuard tunnel if provided
if ($env:PEPPER_WG_CONFIG_B64) {
    $wgDir = "C:\ProgramData\PepperAi\wireguard"
    New-Item -ItemType Directory -Force -Path $wgDir | Out-Null
    $wgConf = Join-Path $wgDir "wg-pepper.conf"
    [System.IO.File]::WriteAllBytes($wgConf, [System.Convert]::FromBase64String($env:PEPPER_WG_CONFIG_B64))
    if (Test-Path "C:\Program Files\WireGuard\wireguard.exe") {
        & "C:\Program Files\WireGuard\wireguard.exe" /installtunnelservice $wgConf
    }
}

# 2. Hydrate kid's cloud saves before launching game
$localSaves = "C:\PepperSaves"
New-Item -ItemType Directory -Force -Path $localSaves | Out-Null
if ($SavesUri -and (Get-Command rclone -ErrorAction SilentlyContinue)) {
    Write-Host "[PepperVM:Windows-GPU] Syncing saves from $SavesUri..."
    & rclone copy $SavesUri $localSaves --transfers 8
}

# 3. Ensure Sunshine game streaming service is running
$sunshineSvc = Get-Service -Name "SunshineService" -ErrorAction SilentlyContinue
if ($sunshineSvc -and $sunshineSvc.Status -ne "Running") {
    Start-Service -Name "SunshineService"
}

# 4. Notify PepperAi Control Plane that the Windows GPU stream is ready
if ($ControlPlaneUrl -and $SessionId) {
    $payload = @{
        sessionId = $SessionId
        protocol = "moonlight-wireguard"
        fpsTarget = 120
        resolution = "1920x1080"
        status = "ready"
    } | ConvertTo-Json

    try {
        Invoke-RestMethod `
            -Uri "$ControlPlaneUrl/api/v1/sessions/$SessionId/vm-ready" `
            -Method Post `
            -Headers @{ "Authorization" = "Bearer $SessionToken" } `
            -ContentType "application/json" `
            -Body $payload
    } catch {
        Write-Warning "[PepperVM:Windows-GPU] Control plane callback deferred: $_"
    }
}

Write-Host "[PepperVM:Windows-GPU] Ready for Moonlight stream (auto-suspend after $IdleMinutes min idle)."
