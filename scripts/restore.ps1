# Restore a backup folder created by backup.ps1 after verifying its checksums.
# Usage: ./scripts/restore.ps1 -BackupDir storage/backups/20261218-020000
param([Parameter(Mandatory = $true)][string]$BackupDir, [string]$MysqlBin = "mysql")
$ErrorActionPreference = "Stop"
foreach ($line in Get-Content "$BackupDir/SHA256SUMS.txt") {
  $hash, $name = $line -split "  ", 2
  if ((Get-FileHash -LiteralPath (Join-Path $BackupDir $name) -Algorithm SHA256).Hash -ne $hash) { throw "Checksum mismatch: $name. Backup is damaged; aborting." }
}
Write-Host "Checksums OK"
if (-not $env:MYSQL_ROOT_PASSWORD) { throw "Set MYSQL_ROOT_PASSWORD" }
"CREATE DATABASE IF NOT EXISTS clis_database DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" | & $MysqlBin --user=root "--password=$($env:MYSQL_ROOT_PASSWORD)"
Get-Content -Raw "$BackupDir/clis_database.sql" | & $MysqlBin --user=root "--password=$($env:MYSQL_ROOT_PASSWORD)" --default-character-set=utf8mb4 clis_database
if ($LASTEXITCODE -ne 0) { throw "restore failed" }
$root = Split-Path $PSScriptRoot -Parent
foreach ($z in Get-ChildItem "$BackupDir/*.zip") {
  $dest = if ($z.BaseName -eq "ai-models") { "$root/ai-service" } else { "$root/storage" }
  Expand-Archive -Force $z.FullName -DestinationPath $dest
}
Write-Host "Restore complete. Restart the API."
