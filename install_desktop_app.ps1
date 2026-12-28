$ErrorActionPreference = "Stop"

$StudioRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $StudioRoot "backend"
$FrontendDir = Join-Path $StudioRoot "frontend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
$VenvPythonW = Join-Path $BackendDir ".venv\Scripts\pythonw.exe"
$AlembicExe = Join-Path $BackendDir ".venv\Scripts\alembic.exe"
$Launcher = Join-Path $StudioRoot "desktop_launcher.pyw"
$IconPath = Join-Path $StudioRoot "assets\mithramandali_studio.ico"

Write-Host "=== MITHRAMANDALI STUDIO - Desktop App Installer ===" -ForegroundColor Yellow

if (-not (Test-Path $VenvPython)) {
    throw "Backend virtualenv not found at $VenvPython"
}

# 1. Ensure pywebview is available
Write-Host "[1/5] Checking pywebview..." -ForegroundColor Cyan
& $VenvPython -c "import webview" 2>$null
if ($LASTEXITCODE -ne 0) {
    if (Get-Command uv -ErrorAction SilentlyContinue) {
        & uv pip install --python $VenvPython pywebview
    } else {
        throw "pywebview is not installed and 'uv' was not found. Install pywebview into backend\.venv."
    }
}

# 2. Ensure custom icon exists
Write-Host "[2/5] Verifying studio icon..." -ForegroundColor Cyan
if (-not (Test-Path $IconPath)) {
    throw "Studio icon missing at $IconPath"
}

# 3. Build frontend production bundle (offline self-hosted fonts & assets)
Write-Host "[3/5] Building production frontend (frontend/dist)..." -ForegroundColor Cyan
Push-Location $FrontendDir
try {
    & cmd.exe /c "npm.cmd run build"
    if ($LASTEXITCODE -ne 0) { throw "Frontend production build failed." }
} finally {
    Pop-Location
}

# 4. Non-destructive migration into personal laptop storage + Alembic upgrade head
Write-Host "[4/5] Preparing personal storage (%USERPROFILE%\Documents\MithramandaliStudio)..." -ForegroundColor Cyan
Push-Location $BackendDir
try {
    & $VenvPython -c "import app.config as c; c.ensure_studio_directories(); r = c.migrate_legacy_data_if_needed(); print('MIGRATION:', r); print('DATA_ROOT:', c.DATA_ROOT); print('DB_PATH:', c.DB_PATH)"
    if ($LASTEXITCODE -ne 0) { throw "Personal storage migration failed." }
    & $AlembicExe upgrade head
    if ($LASTEXITCODE -ne 0) { throw "Alembic upgrade head failed." }
} finally {
    Pop-Location
}

# 5. Create Desktop and Start Menu shortcuts
Write-Host "[5/5] Creating Desktop & Start Menu shortcuts..." -ForegroundColor Cyan
$WshShell = New-Object -ComObject WScript.Shell

$DesktopShortcutPath = Join-Path ([Environment]::GetFolderPath("Desktop")) "MITHRAMANDALI STUDIO.lnk"
$StartMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) ""
$StartMenuShortcutPath = Join-Path $StartMenuDir "MITHRAMANDALI STUDIO.lnk"

foreach ($ShortcutPath in @($DesktopShortcutPath, $StartMenuShortcutPath)) {
    $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
    $Shortcut.TargetPath = $VenvPythonW
    $Shortcut.Arguments = "`"$Launcher`""
    $Shortcut.WorkingDirectory = $StudioRoot
    $Shortcut.IconLocation = "$IconPath,0"
    $Shortcut.Description = "MITHRAMANDALI STUDIO - Local-First Filmmaking Pre-Production Workspace"
    $Shortcut.Save()
    Write-Host "  Created shortcut: $ShortcutPath" -ForegroundColor Green
}

Write-Host "`nInstallation complete! Double-click 'MITHRAMANDALI STUDIO' on your Desktop to launch." -ForegroundColor Green
