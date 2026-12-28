$ErrorActionPreference = "Stop"
$StudioRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $StudioRoot "backend"
$FrontendDir = Join-Path $StudioRoot "frontend"

Write-Host "Running Alembic migrations..." -ForegroundColor Yellow
Push-Location $BackendDir
& ".\.venv\Scripts\alembic.exe" upgrade head
Pop-Location

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$backendProc = Start-Process -FilePath (Join-Path $BackendDir ".venv\Scripts\uvicorn.exe") `
    -ArgumentList "app.main:app --host 127.0.0.1 --port 8000" `
    -WorkingDirectory $BackendDir `
    -PassThru

Write-Host "Starting Vite frontend on http://127.0.0.1:5173 ..." -ForegroundColor Cyan
$frontendProc = Start-Process -FilePath "cmd.exe" `
    -ArgumentList "/c npm.cmd run dev" `
    -WorkingDirectory $FrontendDir `
    -PassThru

Start-Sleep -Seconds 3
Start-Process "http://127.0.0.1:5173"
Write-Host "MITHRAMANDALI STUDIO running. Press Ctrl+C or close windows to stop." -ForegroundColor Green

try {
    Wait-Process -Id $backendProc.Id, $frontendProc.Id
} finally {
    if (!$backendProc.HasExited) { Stop-Process -Id $backendProc.Id -Force }
    if (!$frontendProc.HasExited) { Stop-Process -Id $frontendProc.Id -Force }
}
