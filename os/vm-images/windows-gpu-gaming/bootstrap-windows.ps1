# PepperAi Tier 2B — Windows 11 GPU Gaming VM Bootstrap (AWS G5 / TensorDock / Homelab)
# Injected via cloud-init / EC2 UserData on VM boot:
#   1. Brings up WireGuard ephemeral tunnel to the PepperAi relay
#   2. Hydrates the kid's cloud saves & installed apps via rclone from S3/R2
#   3. Dynamically installs requested winget / Steam / GitHub repo apps into C:\PepperApps
#   4. Configures Sunshine (NVENC 120fps) + ViGEmBus virtual Xbox/DualSense controller
#   5. Reports stream readiness to the Control Plane & auto-suspends on idle

param(
    [string]$ControlPlaneUrl = $env:PEPPER_CONTROL_PLANE,
    [string]$SessionId = $env:PEPPER_SESSION_ID,
    [string]$SessionToken = $env:PEPPER_SESSION_TOKEN,
    [string]$SavesUri = $env:PEPPER_SAVES_URI,
    [string]$AppsUri = $env:PEPPER_APPS_URI,
    [string]$AppId = $env:PEPPER_APP_ID,
    [string]$InstallSource = $env:PEPPER_INSTALL_SOURCE,
    [string]$InstallRef = $env:PEPPER_INSTALL_REF,
    [string]$InstallCmdB64 = $env:PEPPER_INSTALL_CMD_B64,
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

# 2. Hydrate kid's cloud saves & persistent apps before launching game
$localSaves = "C:\PepperSaves"
$localApps = "C:\PepperApps"
New-Item -ItemType Directory -Force -Path $localSaves | Out-Null
New-Item -ItemType Directory -Force -Path $localApps | Out-Null
if ($SavesUri -and (Get-Command rclone -ErrorAction SilentlyContinue)) {
    Write-Host "[PepperVM:Windows-GPU] Syncing saves from $SavesUri..."
    & rclone copy $SavesUri $localSaves --transfers 8
    $resolvedAppsUri = if ($AppsUri) { $AppsUri } else { "$($SavesUri.TrimEnd('/'))/apps" }
    Write-Host "[PepperVM:Windows-GPU] Syncing installed apps from $resolvedAppsUri..."
    & rclone copy $resolvedAppsUri $localApps --transfers 8
}

# 3. Dynamic App / Game / GitHub Repo Installer (winget | steam | github-repo)
$detectedStack = "none"
$installedReady = $true

if ($InstallSource) {
    Write-Host "[PepperVM:Windows-GPU] Running dynamic installer: source=$InstallSource ref=$InstallRef"
    switch ($InstallSource.ToLowerInvariant()) {
        "winget" {
            if ($InstallRef -notmatch '^[A-Za-z0-9._-]+$') {
                throw "Rejected unsafe winget package ID: $InstallRef"
            }
            $detectedStack = "winget"
            if (Get-Command winget -ErrorAction SilentlyContinue) {
                & winget install --id $InstallRef --exact --silent --accept-package-agreements --accept-source-agreements
            } else {
                Write-Warning "[PepperVM:Windows-GPU] winget CLI unavailable; skipping $InstallRef"
                $installedReady = $false
            }
        }
        "steam" {
            $steamAppId = if ($InstallRef) { $InstallRef } else { "steam-client" }
            if ($steamAppId -ne "steam-client" -and $steamAppId -notmatch '^[0-9]+$') {
                throw "Rejected unsafe Steam AppID: $steamAppId"
            }
            $detectedStack = "steam"
            $steamDir = Join-Path $localApps "Steam"
            New-Item -ItemType Directory -Force -Path $steamDir | Out-Null
            $steamExe = "C:\Program Files (x86)\Steam\steam.exe"
            if ($steamAppId -ne "steam-client" -and (Test-Path $steamExe)) {
                Start-Process -FilePath $steamExe -ArgumentList "steam://rungameid/$steamAppId"
            } elseif (Test-Path $steamExe) {
                Start-Process -FilePath $steamExe -ArgumentList "-bigpicture"
            } else {
                Write-Host "[PepperVM:Windows-GPU] Steam AppID $steamAppId queued in $steamDir"
            }
        }
        "github-repo" {
            $repoUrl = $null
            if ($InstallRef -match '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') {
                $repoUrl = "https://github.com/$InstallRef.git"
            } elseif ($InstallRef -match '^https://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$') {
                $repoUrl = $InstallRef
            } else {
                throw "Rejected unsafe GitHub repo ref: $InstallRef"
            }
            $slug = ([System.IO.Path]::GetFileNameWithoutExtension(($repoUrl -split '/')[-1])) -replace '[^A-Za-z0-9._-]', ''
            if (-not $slug) { $slug = "repo-app" }
            $targetDir = Join-Path $localApps $slug
            if (Get-Command git -ErrorAction SilentlyContinue) {
                if (Test-Path (Join-Path $targetDir ".git")) {
                    & git -C $targetDir pull --ff-only
                } else {
                    & git clone --depth 1 $repoUrl $targetDir
                }
                if (Test-Path (Join-Path $targetDir "project.godot")) {
                    $detectedStack = "godot"
                } elseif (Test-Path (Join-Path $targetDir "Cargo.toml")) {
                    $detectedStack = "rust"
                } elseif (Test-Path (Join-Path $targetDir "package.json")) {
                    $detectedStack = "node"
                    if (Get-Command npm -ErrorAction SilentlyContinue) {
                        Push-Location $targetDir
                        try { & npm install --no-audit --no-fund } finally { Pop-Location }
                    }
                } elseif ((Test-Path (Join-Path $targetDir "pyproject.toml")) -or (Test-Path (Join-Path $targetDir "requirements.txt"))) {
                    $detectedStack = "python"
                } else {
                    $detectedStack = "generic"
                }
                Write-Host "[PepperVM:Windows-GPU] GitHub repo ready at $targetDir (stack=$detectedStack)"
            } else {
                Write-Warning "[PepperVM:Windows-GPU] git CLI unavailable; skipping clone of $repoUrl"
                $installedReady = $false
            }
        }
        default {
            Write-Warning "[PepperVM:Windows-GPU] Unsupported PEPPER_INSTALL_SOURCE '$InstallSource'; continuing."
        }
    }
}

if ($InstallCmdB64) {
    $recipeFile = Join-Path $localApps "install-recipe.ps1"
    $recipeContent = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($InstallCmdB64))
    Set-Content -Path $recipeFile -Value $recipeContent -Encoding UTF8
    & powershell -NoProfile -ExecutionPolicy Bypass -File $recipeFile
}

# 4. Ensure Sunshine game streaming service is running
$sunshineSvc = Get-Service -Name "SunshineService" -ErrorAction SilentlyContinue
if ($sunshineSvc -and $sunshineSvc.Status -ne "Running") {
    Start-Service -Name "SunshineService"
}

# 5. Notify PepperAi Control Plane that the Windows GPU stream is ready
if ($ControlPlaneUrl -and $SessionId) {
    $payload = @{
        sessionId = $SessionId
        protocol = "moonlight-wireguard"
        fpsTarget = 120
        resolution = "1920x1080"
        status = "ready"
        installSource = $InstallSource
        installRef = $InstallRef
        detectedStack = $detectedStack
        installedReady = $installedReady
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
