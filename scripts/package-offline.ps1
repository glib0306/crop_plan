# SRS 11 / FR-034: build an offline installation package on a machine WITH the npm / pip caches,
# then copy the zip to the air-gapped server. Nothing here is downloaded at install time.
#
# Usage (repository root, PowerShell):
#   ./scripts/package-offline.ps1                 # build, bundle, zip
#   ./scripts/package-offline.ps1 -SkipBuild      # bundle the current builds as they are
#   ./scripts/package-offline.ps1 -NoWheelhouse   # do not try to download Python wheels
#
# Output: dist/clis-offline-<yyyyMMdd-HHmm>.zip and a .sha256 file next to it.
# The zip holds MANIFEST.sha256 (one SHA-256 per file) that install verification checks.
param([switch]$SkipBuild, [switch]$NoWheelhouse, [string]$Python = "python", [string]$OutDir = "dist")
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$name = "clis-offline-$stamp"
$out = Join-Path $root $OutDir
$stage = Join-Path $out $name
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null

function Invoke-Step([string]$dir, [string]$cmd) {
  Write-Host ">> ($dir) $cmd"
  Push-Location (Join-Path $root $dir)
  try { & cmd /c $cmd; if ($LASTEXITCODE -ne 0) { throw "failed: $cmd" } } finally { Pop-Location }
}

if (-not $SkipBuild) {
  # npm ci needs the packages in the local npm cache (or a reachable registry on the BUILD machine only)
  Invoke-Step "backend" "npm ci"
  Invoke-Step "backend" "npm run build"
  Invoke-Step "frontend" "npm ci"
  Invoke-Step "frontend" "npm run build"
}
foreach ($req in @("backend/dist", "backend/node_modules", "frontend/.next", "frontend/node_modules")) {
  if (-not (Test-Path (Join-Path $root $req))) { throw "$req is missing; run without -SkipBuild" }
}

Write-Host ">> copying application files"
$copy = @(
  @{ src = "backend"; items = @("dist", "node_modules", "package.json", "package-lock.json") },
  @{ src = "frontend"; items = @(".next", "node_modules", "public", "package.json", "package-lock.json", "next.config.js") },
  @{ src = "ai-service"; items = @("clis_ai", "requirements-optional.txt", "models") },
  @{ src = "database"; items = @("schema.sql", "seed.sql", "migrations") },
  @{ src = "scripts"; items = @("setup-database.ps1", "start-all.ps1", "backup.ps1", "restore.ps1") },
  @{ src = "docs"; items = @("INSTALL-OFFLINE.md") },
  @{ src = "shared"; items = @("*") }
)
foreach ($c in $copy) {
  $dest = Join-Path $stage $c.src
  New-Item -ItemType Directory -Force $dest | Out-Null
  foreach ($i in $c.items) {
    $p = Join-Path (Join-Path $root $c.src) $i
    if (Test-Path $p) { Copy-Item -Recurse -Force $p $dest }
  }
}
Copy-Item (Join-Path $root "README.md") $stage
Copy-Item (Join-Path $root ".env.example") $stage
Copy-Item (Join-Path $root "userguide.pdf") $stage
# never ship secrets or data
Get-ChildItem $stage -Recurse -Force -Include ".env", "*.pem", "*.key" | Remove-Item -Force

if (-not $NoWheelhouse) {
  $wh = Join-Path $stage "ai-service/wheelhouse"
  New-Item -ItemType Directory -Force $wh | Out-Null
  # the AI service itself needs only the Python 3.7 standard library; the optional packages enable model training
  Write-Host ">> collecting optional Python wheels into ai-service/wheelhouse"
  & $Python -m pip download --dest $wh --python-version 37 --implementation cp --platform win_amd64 --only-binary=:all: -r (Join-Path $root "ai-service/requirements-optional.txt")
  if ($LASTEXITCODE -ne 0) {
    Write-Warning "pip download failed (no index reachable?). Copy the wheels for Python 3.7 into ai-service/wheelhouse by hand; see docs/INSTALL-OFFLINE.md."
  }
}

Write-Host ">> writing MANIFEST.sha256"
$manifest = Join-Path $stage "MANIFEST.sha256"
Get-ChildItem $stage -Recurse -File | Where-Object { $_.FullName -ne $manifest } | ForEach-Object {
  $rel = $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
  "{0}  {1}" -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower(), $rel
} | Set-Content -Encoding ascii $manifest

$zip = Join-Path $out "$name.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Write-Host ">> compressing $zip"
# .NET ZipFile is far faster than Compress-Archive for tens of thousands of node_modules files, and it does not treat
# [ and ] in file names (Next.js routes such as [id].js) as wildcards.
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
"{0}  {1}" -f (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower(), "$name.zip" | Set-Content -Encoding ascii "$zip.sha256"
Remove-Item -Recurse -Force $stage
Write-Host "Package: $zip"
Write-Host "Checksum: $zip.sha256"
