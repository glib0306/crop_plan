# CLIS offline installation (SRS 11, FR-034)

CLIS installs and runs without internet access. A package is built once on a build machine
and then copied to the farm or office server, for example on a USB drive.

## 1. Build the package (build machine)

Requirements:
- Node.js 12.22, npm, Python 3.7 and PowerShell 5.1.
- The npm packages must be available, from the local npm cache or a registry that only the build machine can reach.

Run from the repository root:

```powershell
./scripts/package-offline.ps1
```

This command:
1. Runs `npm ci` and `npm run build` for `backend/` and `frontend/`.
2. Copies the built output together with `node_modules`, the AI service, `database/schema.sql` and `seed.sql`, the scripts, and this guide.
3. Downloads the optional Python 3.7 wheels into `ai-service/wheelhouse`: numpy, scipy, scikit-learn, joblib and threadpoolctl for Windows x64, listed in `ai-service/requirements-optional.txt`. The AI service runs on the standard library alone; these wheels are only needed for model training. If no package index is reachable, the script prints a warning. In that case copy the wheels by hand.
4. Writes `MANIFEST.sha256`, with one SHA-256 hash per file, and creates `dist/clis-offline-<stamp>.zip` and `<zip>.sha256`.

`.env`, `*.pem` and `*.key` files are removed from the package. Data folders (`storage/`) are never included.

## 2. Install (offline server)

Requirements: Windows with Node.js 12.22, Python 3.7, MySQL 5.6.3 and PowerShell 5.1, all installed from local installers.

1. Check the zip before you unpack it:
   `(Get-FileHash .\clis-offline-<stamp>.zip -Algorithm SHA256).Hash`
   The result must match the `.sha256` file.
2. Unpack the zip, for example to `C:\clis`, and check every file:
   ```powershell
   cd C:\clis
   Get-Content MANIFEST.sha256 | ForEach-Object {
     $h, $f = $_ -split '  ', 2
     if ((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLower() -ne $h) { Write-Error "changed: $f" }
   }
   ```
   The package has about 52,000 files (mostly `node_modules`), so this check can take 10 minutes or more.
   It prints nothing when every file matches.
3. Configure the services: copy `.env.example` (in the package root) to `.env` and fill it in. Keep the API, the database and the AI service on 127.0.0.1.
   MySQL must not listen on the network either: in its `my.ini`, under `[mysqld]`, set `bind-address = 127.0.0.1`
   and restart MySQL. Check with `netstat -ano | findstr :3306`: it should show only `127.0.0.1:3306`.
   To upgrade an existing CLIS database instead of creating a new one, take a verified backup first, then apply the files
   in `database/migrations` in number order (each file's header explains what it changes).
4. Create the database:
   ```powershell
   $env:MYSQL_ROOT_PASSWORD='…'; $env:DB_PASSWORD='…'
   ./scripts/setup-database.ps1
   ```
   The script creates the database `clis_database` with its tables and starter data. It also creates the MySQL user
   `clis_app@localhost`, which can read and write that database only. Use the same `DB_PASSWORD` here and in `.env`.
   Run it once, on a server that has no `clis_database` yet; to upgrade an existing database, use the migrations (step 3).
   If `mysql.exe` is not on the PATH, or MySQL uses another port, add the options, for example
   `-MysqlBin 'C:\Program Files\MySQL\MySQL Server 5.6\bin\mysql.exe' -Port 3306`.
5. Create the first administrator:
   ```powershell
   cd backend; $env:CLIS_ADMIN_PASSWORD='…'; npm run create-admin -- admin "Administrator"
   ```
6. Optional, for model training only:
   ```powershell
   cd ai-service
   python -m pip install --no-index --find-links wheelhouse -r requirements-optional.txt
   ```
7. Optional, map background: CLIS never fetches map tiles from the internet. To show imagery or a base map under
   farm boundaries, copy pre-rendered tiles into `frontend/public/tiles/{z}/{x}/{y}.png` (standard XYZ / Web Mercator
   layout, for example exported from QGIS with "Generate XYZ tiles"). Without tiles the map shows a plain background,
   and boundaries, fields, layers and drawing still work.
8. Start the services with `./scripts/start-all.ps1`, then open http://localhost:3000.

## 3. Back up and restore

- **Back up:** run `./scripts/backup.ps1 [-Encrypt]`. Schedule it daily in Windows Task Scheduler. Each run writes `storage/backups/<stamp>/`, containing:
  - the database dump;
  - one zip per storage folder (GIS vector, raster and terrain files, and farm photos);
  - the AI models;
  - a SHA-256 manifest.

  With `-Encrypt`, the backup is instead a single 7-Zip AES file, `<stamp>.7z`.
- Administrators can see the list of backups under **Administration → Backups**.
- **Restore:** run `./scripts/restore.ps1 -BackupDir storage/backups/<stamp>`. The script verifies every checksum before it changes anything. For an encrypted backup, unpack the `.7z` first.

## 4. Upgrades

Build a new package and install it over the old one. Keep `.env` and `storage/`.

Apply any schema changes described in the release notes before starting the new version. Saved layouts and other versioned records are never upgraded silently: old versions stay as they were stored.
