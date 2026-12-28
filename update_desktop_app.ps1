$ErrorActionPreference = "Stop"

$StudioRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $StudioRoot "backend"
$FrontendDir = Join-Path $StudioRoot "frontend"
$VenvPythonW = Join-Path $BackendDir ".venv\Scripts\pythonw.exe"
$AlembicExe = Join-Path $BackendDir ".venv\Scripts\alembic.exe"
$Launcher = Join-Path $StudioRoot "desktop_launcher.pyw"
$IconPath = Join-Path $StudioRoot "assets\mithramandali_studio.ico"

Write-Host "=== MITHRAMANDALI STUDIO - Update Desktop App ===" -ForegroundColor Yellow

# 1. Rebuild frontend/dist
Write-Host "[1/3] Rebuilding frontend/dist..." -ForegroundColor Cyan
Push-Location $FrontendDir
try {
    & cmd.exe /c "npm.cmd run build"
    if ($LASTEXITCODE -ne 0) { throw "Frontend rebuild failed." }
} finally {
    Pop-Location
}

# 2. Apply schema migrations non-destructively to personal storage DB
Write-Host "[2/3] Refreshing personal database schema..." -ForegroundColor Cyan
Push-Location $BackendDir
try {
    & $AlembicExe upgrade head
    if ($LASTEXITCODE -ne 0) { throw "Alembic upgrade head failed." }
} finally {
    Pop-Location
}

# 3. Refresh shortcuts
Write-Host "[3/3] Refreshing Desktop & Start Menu shortcuts..." -ForegroundColor Cyan
$WshShell = New-Object -ComObject WScript.Shell
$DesktopShortcutPath = Join-Path ([Environment]::GetFolderPath("Desktop")) "MITHRAMANDALI STUDIO.lnk"
$StartMenuShortcutPath = Join-Path ([Environment]::GetFolderPath("Programs")) "MITHRAMANDALI STUDIO.lnk"

foreach ($ShortcutPath in @($DesktopShortcutPath, $StartMenuShortcutPath)) {
    $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
    $Shortcut.TargetPath = $VenvPythonW
    $Shortcut.Arguments = "`"$Launcher`""
    $Shortcut.WorkingDirectory = $StudioRoot
    $Shortcut.IconLocation = "$IconPath,0"
    $Shortcut.Description = "MITHRAMANDALI STUDIO - Local-First Filmmaking Pre-Production Workspace"
    $Shortcut.Save()
    Write-Host "  Updated shortcut: $ShortcutPath" -ForegroundColor Green
}

Write-Host "`nUpdate complete! User data in personal storage was preserved." -ForegroundColor Green
