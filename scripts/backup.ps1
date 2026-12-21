# SRS 12: local backup = mysqldump + storage folder + SHA-256 manifest, optionally AES-encrypted with 7-Zip.
# Schedule daily with Windows Task Scheduler. Usage: ./scripts/backup.ps1 [-Encrypt]
param([string]$MysqldumpBin = "mysqldump", [switch]$Encrypt, [string]$SevenZip = "C:\Program Files\7-Zip\7z.exe")
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dir = Join-Path $root "storage/backups/$stamp"
New-Item -ItemType Directory -Force $dir | Out-Null
if (-not $env:DB_PASSWORD) { throw "Set DB_PASSWORD (a user with SELECT, LOCK TABLES, SHOW VIEW, TRIGGER)" }
$user = if ($env:DB_BACKUP_USER) { $env:DB_BACKUP_USER } else { "root" }
& $MysqldumpBin --single-transaction --routines --triggers --default-character-set=utf8mb4 --user=$user "--password=$($env:DB_PASSWORD)" --result-file="$dir/clis_database.sql" clis_database
if ($LASTEXITCODE -ne 0) { throw "mysqldump failed" }
# every storage folder except the backups themselves (gis: vector/raster/terrain files, photos: farm photos, ...)
Get-ChildItem (Join-Path $root "storage") -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne "backups" } | ForEach-Object {
  if (Get-ChildItem $_.FullName -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1) {
    Compress-Archive -Path $_.FullName -DestinationPath "$dir/storage-$($_.Name).zip"
  }
}
if (Test-Path "$root/ai-service/models") { Compress-Archive -Path "$root/ai-service/models" -DestinationPath "$dir/ai-models.zip" }
Copy-Item "$root/.env" "$dir/env.backup" -ErrorAction SilentlyContinue
Get-ChildItem $dir -File | ForEach-Object { "{0}  {1}" -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash, $_.Name } | Set-Content -Encoding utf8 "$dir/SHA256SUMS.txt"
if ($Encrypt) {
  if (-not $env:BACKUP_PASSPHRASE) { throw "Set BACKUP_PASSPHRASE for encrypted backups" }
  & $SevenZip a -t7z -mhe=on "-p$($env:BACKUP_PASSPHRASE)" "$dir.7z" "$dir/*" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "7-Zip failed" }
  Remove-Item -Recurse -Force $dir
  Write-Host "Encrypted backup: $dir.7z"
} else { Write-Host "Backup: $dir" }
