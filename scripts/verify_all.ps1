$ErrorActionPreference = "Stop"
$StudioRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $StudioRoot "backend"
$FrontendDir = Join-Path $StudioRoot "frontend"

Write-Host "=== 1. Backend Alembic Migration Check ===" -ForegroundColor Cyan
Set-Location $BackendDir
& ".\.venv\Scripts\alembic.exe" upgrade head
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 2. Backend Pytest Suite ===" -ForegroundColor Cyan
& ".\.venv\Scripts\pytest.exe" -v
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 3. Frontend TypeScript & Vite Production Build ===" -ForegroundColor Cyan
Set-Location $FrontendDir
& cmd.exe /c "npm.cmd run build"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "ALL VERIFICATION CHECKS PASSED" -ForegroundColor Green
