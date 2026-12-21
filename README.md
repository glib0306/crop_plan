# CLIS — Crop Layout Intelligence System

Offline, local web application for agricultural layout planning, built to the SRS v1.0
technology baseline: **Node.js 12 (npm 6) + Express**, **Next.js 12 + React 18 + TypeScript + Material-UI**,
**MySQL 5.6**, **Python 3.7 (CPU)**, **React-Leaflet**, **Three.js**, **GeoJSON**, **WebSocket**.

```
browser ──► Next.js :3000 ──/api/v1 proxy──► Express API 127.0.0.1:4000 ──► MySQL 127.0.0.1:3306
                                                   │  (/ws WebSocket)
                                                   └──► Python AI service 127.0.0.1:5001
```
Only port 3000 needs to be reachable from client computers. The API, database and AI service bind to loopback (SRS 10).

## Repository layout

| Path | Contents |
|---|---|
| `package.json` | Root package: every npm dependency of `backend/` and `frontend/`, installed once into a single shared `node_modules/` at the root (see "npm dependencies") |
| `database/generate_schema.py` → `schema.sql` | All 93 SRS tables plus 4 documented additions the SRS asks for but gives no table: `user_sessions`, `environment_records` (climate and water-quality readings), `pumps` (pump records) and `nutrient_solutions` (hydroponic/vertical recipes). `database/migrations/001_srs_gaps.sql` then `002_nutrient_solutions.sql` upgrade a database created from an earlier schema, generated so every table follows the MySQL 5.6.3 rules below |
| `database/generate_seed.py` → `seed.sql` | 219 permissions, the 12 user-category roles, crop families, 15 reference crops (requirements, FAO-56 Kc stages, spacing, compatibility), AI model registry, soil types, fertilisers |
| `shared/layout.ts` | Authoritative layout geometry (validation, overlaps, plant rows/positions) used by the API, the 2D designer and the 3D view |
| `backend/` | Express API (`/api/v1`), sessions, CSRF, RBAC, audit, WebSocket, calculations |
| `ai-service/` | Python 3.7 AI service, standard library only (scikit-learn optional, for training) |
| `frontend/` | Next.js UI: dashboard, farms + GIS map, map layers, land/terrain/plots, 2D/3D designer, crops, allocation, calculators, rotation/intercropping, CEA + aquaponics + orchards, soil, nutrients, climate, operations, harvest, economics, AI, admin |
| `scripts/` | Database setup, backup (checksummed, optional 7-Zip AES encryption, includes all of `storage/`), restore, start-all, `package-offline.ps1` (dated offline install bundle with SHA-256 manifest; see `docs/INSTALL-OFFLINE.md`) |

## MySQL 5.6.3 baseline notes
5.6.3 is a development milestone, older than the 5.6 GA releases. The schema avoids everything it lacks:
only one auto-`CURRENT_TIMESTAMP` column per table (`created_at TIMESTAMP`; `updated_at DATETIME` is set by the API),
no fractional seconds, no native JSON (GeoJSON is validated and stored as `LONGTEXT`), no InnoDB FULLTEXT or spatial
indexes (features carry a bounding box with an ordinary index), and indexed `VARCHAR` limited to 191 characters
(767-byte prefix limit with utf8mb4). **It has been loaded and exercised on MariaDB 10.4 but not yet on MySQL 5.6.3 itself**; see "Verification".

## npm dependencies
The whole project uses **one `node_modules/` at the repository root**. npm 6 has no workspaces, so this relies on
Node's normal lookup: Node, TypeScript, webpack (Next.js) and Jest search parent folders for `node_modules`, so
`backend/`, `frontend/` and `shared/` all find the root copy.

* All dependencies are declared in the root `package.json`. `backend/package.json` and `frontend/package.json` keep
  only their scripts and settings, with no dependencies.
* Run `npm install` (or `npm ci`) **only at the root**. Running it inside `backend/` or `frontend/` would create a
  second copy.
* npm 6 only puts a package's own `node_modules/.bin` on the PATH, so the `backend/` and `frontend/` scripts call their
  tools directly (for example `node ../node_modules/next/dist/bin/next build`). `cd backend; npm start` and
  `cd frontend; npm run build` therefore still work.
* The lockfile is the root `package-lock.json`. The old `backend/package-lock.json` and `frontend/package-lock.json` are
  no longer used.
* Shortcuts from the root: `npm run build` (backend, then frontend), `npm run build:backend`, `npm run build:frontend`,
  `npm test`, `npm run typecheck`, `npm run start:backend`, `npm run start:frontend`, `npm run create-admin -- <args>`.
* Versions: React 18.2.0, Next.js 12.3.4 and TypeScript 4.9.5. TypeScript has to be 4.8 or newer, because with one shared
  `node_modules` the frontend typecheck also reads Babel type files (installed with Jest) that use 4.8 syntax.
  react-leaflet stays at 3.2.5. npm warns that it expects React 17, but it works with React 18.

## Installation (offline)
The intended route is `scripts/package-offline.ps1` on a connected machine (see `docs/INSTALL-OFFLINE.md`), but it
**has not yet been updated for the shared root `node_modules`**. It still runs `npm ci` inside `backend/` and
`frontend/` and expects `backend/node_modules` and `frontend/node_modules`, so use the manual route until it is.
Manually: prepare once on a connected machine (`npm install` at the root), then copy everything to the isolated network:
the root `node_modules/` (or `npm pack` / an offline npm cache), the MySQL 5.6 installer,
Python 3.7, optionally scikit-learn wheels (`ai-service/requirements-optional.txt`), and any map tiles for `frontend/public/tiles`.

1. Install MySQL 5.6 and create `.env` from `.env.example`.
2. `./scripts/setup-database.ps1` (needs `MYSQL_ROOT_PASSWORD` and `DB_PASSWORD` set). It creates the schema and seed data and a least-privilege `clis_app` user.
3. `npm run build` at the root (backend and frontend), then `$env:CLIS_ADMIN_PASSWORD='…'; npm run create-admin -- admin "Administrator"`.
   Per package also works: `cd backend; npm run build` and `cd frontend; npm run build`.
4. `./scripts/start-all.ps1`, then open http://localhost:3000.

Regenerate SQL after changing the generators: `python database/generate_schema.py; python database/generate_seed.py`.

## Tests
* `npm test` at the root (or `cd backend; npm test`): 159 tests in 9 suites, none of which needs MySQL.
  * Calculations against reference cases: FAO-56 Example 8 Ra, Hazen-Williams, the SRS population formula, geodesic area and
    distance, rotation, intercropping and layout rules, fertiliser method (N120/P60/K60 → DAP 130.4, MOP 100, urea 209.8 kg/ha),
    GDD, gross margin, orchard densities, aquaponic sizing, Horn slope, bilinear terrain heights, plot subdivision.
  * GIS and irrigation: UTM against a published reference point, .prj detection, shapefile with a hole, zip-bomb guard, GeoTIFF
    (float32, Deflate, LZW + predictor), PNG, hand-calculated pipe hydraulics, Christiansen F, loop rejection, environment limits,
    point-in-polygon with holes, distance to lines and polygons.
  * Import/export: KML round trip and entity rejection, CRC-32, .xlsx written and read back (shared strings, date cells,
    1904 workbooks rejected).
  * Facilities, crops/AI and administration: lighting (DLI), cost calculators, pump duty check, pollination compatibility,
    rotation scenarios, allocation comparison helpers, role/permission rules (no granting what you don't hold, system roles
    protected), and the auth gates of the new endpoints.
  * Nutrient solutions: salt analyses from formulas, Hoagland No. 1 from its mmol/L definition, a balanced recipe with EC ≈ 2 mS/cm,
    source-water subtraction and a hand-calculated nitric-acid dose, solubility warnings, and per-shelf delivery (h/h_ref)^x.
* `cd ai-service; python -m unittest discover -s tests`: 30 tests, including the Hillier & Lieberman LP for the simplex solver,
  FAO-56 TAW, Kc interpolation, suitability classes, the allocation optimiser's previous-crop and nitrogen limits, trained-model
  checksum refusal, and an HTTP round-trip.

## Requirements status
Legend: ✅ implemented · ◐ partial · ○ not started (schema tables exist for all)

| Req | Status | Notes |
|---|---|---|
| 3 Users/RBAC | ✅ | 12 roles; configurable organisation roles with a module × action permission grid (nobody can grant a permission they lack; system roles only by super admin); assign roles to users; profile, password change, admin reset with forced change; own and organisation session list with sign-out; login history and audit filters |
| FR-001 Organisations | ✅ | Super admin creates and edits organisations; org admins edit their profile; branches; activity statistics; organisation report |
| FR-002 Farms | ✅ | Register and edit (classification, ownership, location, status), versioned boundaries with history on the map, geodesic area, photos, operational records via operations |
| FR-003 Land parcels | ✅ | Parcels with boundary drawn on the farm map, DEM (ASCII grid or GeoTIFF) elevation, Horn slope and aspect, land-utilisation history per year and field. Suitability is a recorded class, not a computed analysis |
| FR-004 Fields/plots | ✅ | Create, edit (code, classification, status, parcel, parent field, boundary), automatic plot subdivision, field history (crops grown, changes) |
| FR-005 GIS | ✅ | Offline map; polygon, line and point drawing saved to layers; feature selection with properties, rename and delete; measuring; spatial analysis (features inside a polygon, nearest features); GeoJSON, KML, KMZ, zipped shapefile and GeoTIFF import; GeoJSON/KML export; CRS reprojection (EPSG:4326, 3857, WGS 84 UTM; NAD83/ETRS89/GDA94 UTM treated as WGS 84 with a note). Not supported: BigTIFF, JPEG-compressed or rotated GeoTIFFs, polygon overlay operations (intersection/union) |
| FR-006 2D designer | ✅ | Drag/drop, field boundary drawn or taken from the field's map boundary (georeferenced), beds/rows/plants, grid snap, measure, duplicate, undo/redo, version browsing and restore, layer visibility, validation, SVG/PNG/print-to-PDF (browser exports are audit-logged), publish and archive |
| FR-007 3D designer | ✅ | Three.js view of the same geometry with terrain and layer visibility. Objects are placed in 2D; the 3D view shows them but does not move them |
| FR-008 Crop master | ✅ | Edit crops (including species), varieties with rootstock and pollination group, planting/harvest seasons, requirements, stages, spacing, root and canopy characteristics, diseases, pests, companion pairs, rotation gaps. Reference crops and their varieties: super admin only |
| FR-009 Allocation | ✅ | Farm → field → plot, variety, dates, population, capacity and pH checks, server-enforced status lifecycle, comparison of 2–8 allocations or alternatives, history per field or plot |
| FR-010 Spacing/population | ✅ | Rectangular/square/triangular, headlands, borders, beds, seeds, metric/imperial |
| FR-011 Rotation | ✅ | Saved multi-year plans (validate, approve, archive), conflict rules R1–R5, side-by-side scenario ranking |
| FR-012 Intercropping | ✅ | 9-factor explainable scoring, partner suggestions, recorded relationships; weights need local calibration |
| FR-013/014/016 Greenhouse, hydroponic, vertical | ✅ | Structures and layout generators with saved structures shown again, environmental/greenhouse zones, grow lights with DLI and energy, environment readings against targets, per-shelf crop assignment, production cycles per facility. Nutrient management: single-salt recipe solver (Hoagland presets, source-water and bicarbonate correction, A/B stock tanks with solubility checks, EC estimate), draft → approved recipes with a printable mixing sheet; hydroponic reservoir top-up and channel flow; vertical-farm distribution per rack and shelf (demand, flow per event, delivery by shelf height, nutrient use per day). Uptake rates are user inputs with stated defaults |
| FR-015 Aquaponics, FR-017 Orchard | ✅ | Aquaponics: FAO 589 sizing, filtration type in the layout, water quality (nutrient circulation via TAN/nitrite/nitrate readings), supplement recipes (K, Ca, Fe). Orchards: block patterns with row bearing, pollinizers with a compatibility check, rootstocks, per-tree records |
| FR-018 Soil | ✅ | Samples, results, USDA texture, soil zones, soil type catalogue (USDA texture + WRB groups); AI suitability can use a field's latest soil test |
| FR-019 Climate | ✅ | Stations, daily observations (mean temperature, GDD, frost, Hargreaves ET0), all-or-nothing CSV or .xlsx import, monthly summary |
| FR-020 Irrigation | ✅ | Calculator, water sources, zones, schedules (draft → approved → archived), pump records checked against the network duty point, graphical network designer with shared hydraulics (branched networks only) |
| FR-021–024 Nutrients, operations, harvest, economics | ✅ | As before, plus year-over-year production history and seed and pumping-energy cost calculators that can be saved as expenses |
| FR-025–030 AI | ✅ | Rule/optimisation models with confidence and explanations; field-based inputs (soil test, history, climate ET0), variety and management inputs for yield, allocation optimiser jobs (previous crop, nitrogen budget) applied only after approval and only as new planned allocations, prediction history, review queue with uncertainty |
| FR-031 Model management | ✅ | Registry, versions, training (needs scikit-learn), evaluation, approval, deploy/rollback. A deployed yield model is used for inference only after its SHA-256 matches; otherwise rules, with the reason shown. Monitoring: MAE, MAPE, bias and interval coverage against measured yield |
| FR-032/033 Reports, import/export | ✅ | 23 reports on a Reports page (CSV, Excel, printable view for PDF via the browser); GeoJSON/KML/KMZ/shapefile/GeoTIFF import; CSV and .xlsx import; exports audit-logged. No server-side PDF renderer |
| FR-034 Offline operation | ✅ | No internet, CDN or external API is used; local tiles, local AI, local backup/restore, offline install bundle script |
| FR-035 Audit | ✅ | All writes, logins, exports (server and browser), approvals; layout, allocation, model and prediction histories |
| SRS 12 Backup | ✅ | Scripts with checksums, encryption, restore verification, all storage folders; backups listed in Administration with an age warning |

## Verification
**Verified after the move to a shared root `node_modules` and React 18 (21 December 2026):** on Node 12.22.12 and
npm 6.14.16, a clean `npm install` at the root, the backend build, 159 Jest tests, the frontend typecheck and `next build`
all succeed, with no `node_modules/` created under `backend/` or `frontend/`. The end-to-end checks below have not been
repeated on this setup, and the backend has not been started since (it needs MySQL).

**Verified (19–20 December 2026):**
* Backend and frontend TypeScript compile; `next build` succeeds (26 pages); 156 Jest tests and 30 Python tests pass.
* Database: `schema.sql` and `seed.sql` load with `sql_mode = STRICT_TRANS_TABLES` on MariaDB 10.4 (97 tables,
  219 permissions, 12 roles, 15 crops). Migrations 001 and 002, applied to a pre-migration copy, produce exactly the same
  columns and constraints as a fresh install.
* End to end, against the running API, AI service and database (`scripts/e2e`, see below): 175 workflow calls and an
  87-call read sweep (every list the UI uses and all 23 reports, with data) pass, with no server errors. The workflow covers
  farms, boundary history, fields, parcels, plot subdivision, GIS import and spatial analysis, crops, allocations and their
  lifecycle and comparison, layouts (save, review, approve, publish; an edit returns the layout to draft), rotation and
  intercropping, climate import (an invalid row rejects the whole file), soil (sand + silt + clay must be 100%), fertiliser,
  irrigation network and schedules, greenhouse / hydroponic / vertical / aquaponic systems, nutrient recipes (an approved
  recipe cannot be deleted), environment records, operations, harvest and measured yield, production batches, economics, all
  AI endpoints with review, users and roles. Permission checks: an operator must change a temporary password first, cannot
  create farms or read the audit log; writes without the CSRF token are refused.
* All 23 pages are served by `next start`, and sign-in works through its `/api/v1` proxy. The API (4000) and the AI service
  (5001) listen on 127.0.0.1 only.
* In a real browser (headless Edge, `scripts/e2e/browser.js`): sign-in through the form, then every page and every tab
  (23 pages, 38 further tabs) with no script errors, no failed or 5xx API calls and no on-screen errors; the browser made
  **no request to any host other than the CLIS server** (the only failures are the optional map tiles, which fall back to a
  plain background). On the farm map, distance measuring works with real mouse clicks, and the map opens zoomed to show the
  whole farm. Screenshots of every screen were reviewed by eye.
* Every record form in the browser (`scripts/e2e/records.js`, 25 forms on 11 pages): each field filled as a person would,
  Add, the new row checked, then edit and delete where offered.
* The same check at phone width (`VIEWPORT=390x844`): no page scrolls sideways; summary tiles go two per row and the
  status bar uses short labels. Text colours meet WCAG AA contrast (4.5:1). Printing (dashboard and a report, saved as
  PDF) leaves out the menus and status bar, prints on white and keeps cards whole where they fit.
* Forms in the browser (`scripts/e2e/forms.js`, 19 steps): register a farm; draw its boundary and a field with the mouse; a
  field reaching outside the farm and an allocation larger than the field are refused; new crop; allocation; soil test (and
  sand + silt + clay ≠ 100% refused); climate station; expense; operation planned then done; AI crop ranking reaches the
  review queue; plant-population calculator; layout designed with the mouse, saved and submitted for review; new user,
  sign-out, and the new user's forced password change; an operator is not offered "Register farm".

**Clean install on MySQL 5.6:** the offline package was installed by following docs/INSTALL-OFFLINE.md step by step
onto a new, empty MySQL 5.6.51 server in strict mode (`STRICT_TRANS_TABLES`). All the checks above then passed against it:
backend tests, workflow, sweep, browser at desktop and phone width, forms.js and records.js.

**Not yet verified:**
* MySQL 5.6.3 exactly. 5.6.51 is the same release series, but it is the version that was tested.
* The special-purpose forms in the browser: greenhouse and orchard designers, irrigation network, nutrient recipes,
  rotation plans, AI tools, and user and role admin. The workflow ran these through the API only.
* The SRS 16.5 test with the network physically disconnected. The browser check shows no outside requests, but a
  cable-out run on the target server is still the real test.

**Repeat the end-to-end checks** on a TEST database only (the workflow creates records):
`cd scripts/e2e; python workflow.py <admin password>; python sweep.py <admin password> ids.json`, then the browser check:
`$env:ADPW='<admin password>'; $env:INTERACT='1'; node browser.js` (add `$env:VIEWPORT='390x844'` for phone width), `node forms.js` and `node records.js` (exit code 0 = pass; screenshots go
to a temp folder; forms.js creates records too).

## Known limitations and decisions
* Trained models are Python pickle files. The AI service loads one only from its own models folder and only when its SHA-256
  matches the stored value; models trained before this check have no checksum and must be retrained.
* A user whose password was set or reset by an administrator must change it before using anything except the profile page.
* Varieties of shared reference crops can only be changed by a super administrator (varieties have no organisation column).
* Excel date cells before 1 March 1900 are off by one day (Excel's 1900 leap-year bug); 1904-system workbooks are rejected.
* Environmental zones are served under `/api/v1/greenhouses/environmental-zones`.
* Nutrient recipes use typical label analyses for fertiliser-grade calcium nitrate (15.5% N, 19% Ca) and Fe-EDTA (13% Fe);
  other salts are computed from their formulas. EC is an estimate (Σ cations ÷ 10); always confirm with a meter.

## Security notes
The mandated runtimes (Node 12, Next 12, Python 3.7, MySQL 5.6) are end-of-life and get no security fixes.
Run only on an isolated network, keep the API, database and AI service on loopback, and document the migration path (SRS 2.1).
