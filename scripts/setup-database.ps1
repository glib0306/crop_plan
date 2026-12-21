# Create the CLIS database, application user, schema and seed data.
# Usage (PowerShell, from the repository root):
#   $env:MYSQL_ROOT_PASSWORD = '...'; $env:DB_PASSWORD = '...'; ./scripts/setup-database.ps1
param([string]$MysqlBin = "mysql", [string]$DbHost = "127.0.0.1", [int]$Port = 3306)
$ErrorActionPreference = "Stop"
if (-not $env:MYSQL_ROOT_PASSWORD) { throw "Set MYSQL_ROOT_PASSWORD" }
if (-not $env:DB_PASSWORD) { throw "Set DB_PASSWORD (password for the clis_app user)" }
$root = Split-Path $PSScriptRoot -Parent
$pw = $env:DB_PASSWORD.Replace("'", "''")
# Pass the root password via MYSQL_PWD instead of --password: the command-line form makes mysql
# print a warning on stderr, which Windows PowerShell 5.1 turns into a terminating error here.
$env:MYSQL_PWD = $env:MYSQL_ROOT_PASSWORD
function Invoke-Mysql([string]$sql, [string]$what) {
  $sql | & $MysqlBin --host=$DbHost --port=$Port --user=root --default-character-set=utf8mb4
  if ($LASTEXITCODE -ne 0) { throw "mysql failed on $what" }
}
try {
  foreach ($f in "$root/database/schema.sql", "$root/database/seed.sql") {
    Write-Host "Applying $f"
    Invoke-Mysql (Get-Content -Raw $f) $f
  }
  # Least privilege: the app user gets DML on clis_database only (no DDL, no GRANT).
  Write-Host "Creating user clis_app@localhost"
  Invoke-Mysql "CREATE USER 'clis_app'@'localhost' IDENTIFIED BY '$pw'; GRANT SELECT, INSERT, UPDATE, DELETE ON clis_database.* TO 'clis_app'@'localhost'; FLUSH PRIVILEGES;" "creating clis_app"
} finally { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
Write-Host "Database ready. Next: cd backend; `$env:CLIS_ADMIN_PASSWORD='...'; npm run create-admin -- admin `"Administrator`""
