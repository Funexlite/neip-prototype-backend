# NEIP backend

Node.js/Express API for the Nigeria Energy Intelligence Platform prototype. It serves energy indicators from PostgreSQL/PostGIS to the public dashboard and accepts dataset uploads from an admin.

All data in this prototype is synthetic. Do not present it as official statistics.

## Requirements

- Node.js 20 or newer
- PostgreSQL 16 with the PostGIS extension

## Setup

```bash
# from the project root: start the database (applies ../db/schema.sql on first start)
docker compose up -d

cd backend
cp .env.example .env     # then edit .env (see below)
npm install
npm run seed             # loads ../data/NEIP_developer_test_dataset.xlsx
npm run dev              # http://localhost:4000
```

Without Docker, create a database, make sure PostGIS is installed, set `DATABASE_URL`, and run `npm run migrate` instead of starting the container.

## Environment variables

| Variable | Required | Default | Notes |
|---|---|---|---|
| `DATABASE_URL` | yes | none | `postgres://USER:PASSWORD@HOST:PORT/DATABASE`. Percent-encode special characters in the password. |
| `ADMIN_TOKEN` | yes, for admin routes | none | At least 16 characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. |
| `PORT` | no | `4000` | |
| `FRONTEND_ORIGIN` | no | `http://localhost:3000` | The single origin allowed by CORS. |

Restart the server after changing `.env`. `dotenv` reads it only at startup.

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Runs the API. |
| `npm run dev` | Runs the API and restarts on code changes (`node --watch`). |
| `npm run migrate` | Applies `../db/schema.sql`. Safe to re-run. |
| `npm run seed` | Imports the supplied workbook through the same validator and importer as the admin upload. |
| `npm test` | Runs the validation tests with Node's built-in test runner. They read the workbook in `../data/`, so run `npm install` first. |

## Project layout

```
src/
  server.js        starts the HTTP server
  app.js           middleware, route mounting, error handler
  db.js            shared pg connection pool
  auth.js          admin bearer-token middleware
  parse.js         reads .xlsx / .csv uploads into normalised tables
  validate.js      header normalisation, type detection, row validation (pure functions)
  importer.js      validates tables, then writes them in one transaction
  routes/public.js public read-only endpoints
  routes/admin.js  upload and upload history
scripts/           migrate.js, seed.js
test/              validate.test.js
```

## Public API

All endpoints return JSON. `year` defaults to the most recent reporting year in the database.

| Endpoint | Description |
|---|---|
| `GET /api/health` | `{ status, postgis }`. Confirms the database and PostGIS are reachable. |
| `GET /api/years` | Array of reporting years, newest first. |
| `GET /api/indicators?year=` | `{ year, data: [...] }`, one object per state with all indicators, coordinates and `data_status`. |
| `GET /api/states.geojson?year=` | GeoJSON FeatureCollection of state points, with the indicators as properties. |
| `GET /api/summary?year=` | Number of states, simple and population-weighted access, averages, totals, highest and lowest state, project counts by status, and the `data_status` values present. |
| `GET /api/projects.geojson?state=` | GeoJSON of demo projects. `state` is optional and takes a `state_code`. |
| `GET /api/states/nearest?lat=&lng=&limit=` | States nearest to a point, with `distance_km`. Uses a PostGIS KNN query. `limit` defaults to 5 (maximum 37). |

## Admin API

Send `Authorization: Bearer <ADMIN_TOKEN>` with every request.

### `POST /api/admin/upload`

Multipart form with one file in the field `file`. Accepts `.xlsx` or `.csv`, up to 5 MB.

- **Excel:** every sheet is checked. A sheet is imported if its headers match the state-indicators table (`state_code`, `electricity_access_pct`, ...) or the projects table (`project_id`, ...). Other sheets (dictionary, read-me) are skipped and reported under `skipped`.
- **CSV:** treated as a single table and detected the same way.
- **Headers** are lowercased, and non-alphanumeric runs become `_`. A trailing `_synthetic` is removed, and these aliases apply:

| Accepted header | Stored as |
|---|---|
| `grid_supply_reliability_pct` | `grid_reliability_pct` |
| `clean_cooking_access_pct` | `clean_cooking_pct` |
| `solar_public_facility_projects` | `solar_facility_projects` |
| `illustrative_average_tariff_ngn_kwh` | `avg_tariff_ngn_kwh` |

**Required indicator columns:** `state`, `state_code`, `latitude`, `longitude`, `population_millions`, `electricity_access_pct`, `grid_reliability_pct`, `clean_cooking_pct`, `mini_grid_sites`, `solar_facility_projects`, `avg_tariff_ngn_kwh`, `reporting_year`, `data_status`.

**Required project columns:** `project_id`, `project_name`, `state`, `project_type`, `status`, `capacity_kw`, `beneficiaries_estimate`, `latitude`, `longitude`, `data_status`. `commissioning_year` is optional.

**Validation rules**
- Percentages are between 0 and 100.
- Latitude is between -90 and 90, and longitude between -180 and 180.
- Counts are non-negative whole numbers. Other quantities are non-negative.
- Years are whole numbers between 1990 and 2100.
- No two rows in a file share the same `state_code` and `reporting_year`, or the same `project_id`.
- A project's `state` must match a known state name (case-insensitive), either already in the database or in the same upload.

**All-or-nothing:** the whole file is validated first. If any row fails, nothing is written. Otherwise everything is written in one transaction. Re-uploading an existing state and year, or an existing `project_id`, updates that row.

| Status | Meaning |
|---|---|
| `200` | Imported. Body: `{ ok: true, imported: [{ type, sheet, rows }], skipped: [...], errors: [] }` |
| `422` | Validation failed, nothing imported. Body: `{ ok: false, errors: [{ sheet, row, field, message }] }` |
| `400` | No file, an unsupported type, or an unreadable file |
| `401` | Wrong admin token |
| `413` | File larger than 5 MB |
| `503` | `ADMIN_TOKEN` is missing or shorter than 16 characters |

### `GET /api/admin/uploads`

The 25 most recent uploads: `id`, `filename`, `dataset_type`, `rows_imported`, `uploaded_at`.

## Database

Schema: `../db/schema.sql`.

- `states`: `state_code` (primary key), `name`, `geom` (`geometry(Point, 4326)`, GiST index)
- `indicators`: one row per state and reporting year, with CHECK constraints on every range
- `projects`: demo project records with a point geometry
- `dataset_uploads`: an audit log, with each indicator and project row pointing to the upload that last wrote it

The data has one approximate reference point per state and no boundaries.

## Security notes

- All SQL is parameterised.
- Admin tokens are compared with `crypto.timingSafeEqual` on SHA-256 hashes.
- `helmet` sets security headers, and CORS allows one configured origin.
- Uploads are held in memory, limited to one 5 MB `.xlsx` or `.csv` file, and parsed as data only.
- Unexpected errors return a generic message, with details in the server log.

## Known limitations

- Access control is one shared admin token. There are no user accounts or roles.
- There is no rate limiting.
- Text fields have no maximum length. There are also no limits on row count or decompressed spreadsheet size.
- `/api/health` exposes the PostGIS version.
- The transaction logic is inline in `importer.js`, not a shared helper.