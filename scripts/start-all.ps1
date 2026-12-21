# Start the three local services (AI, API, web) in separate windows.
$root = Split-Path $PSScriptRoot -Parent
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root/ai-service'; python -m clis_ai.server"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root/backend'; npm start"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root/frontend'; npm start"
Write-Host "Open http://localhost:3000 once all three report ready."
