CREATE EXTENSION IF NOT EXISTS postgis;

-- Every admin upload is logged so each row can be traced to its source file.
CREATE TABLE IF NOT EXISTS dataset_uploads (
  id            bigserial PRIMARY KEY,
  filename      text        NOT NULL,
  dataset_type  text        NOT NULL CHECK (dataset_type IN ('indicators', 'projects')),
  rows_imported integer     NOT NULL CHECK (rows_imported >= 0),
  uploaded_at   timestamptz NOT NULL DEFAULT now()
);

-- Reference geography. The supplied dataset only has one reference point per
-- state (no boundaries), so geom is a Point
CREATE TABLE IF NOT EXISTS states (
  state_code text PRIMARY KEY,
  name       text NOT NULL UNIQUE,
  geom       geometry(Point, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS states_geom_gix ON states USING GIST (geom);

-- One row per state per reporting year.
CREATE TABLE IF NOT EXISTS indicators (
  id                      bigserial PRIMARY KEY,
  state_code              text     NOT NULL REFERENCES states (state_code) ON UPDATE CASCADE,
  reporting_year          smallint NOT NULL CHECK (reporting_year BETWEEN 1990 AND 2100),
  population_millions     numeric(8, 2) CHECK (population_millions >= 0),
  electricity_access_pct  numeric(5, 2) CHECK (electricity_access_pct BETWEEN 0 AND 100),
  grid_reliability_pct    numeric(5, 2) CHECK (grid_reliability_pct BETWEEN 0 AND 100),
  clean_cooking_pct       numeric(5, 2) CHECK (clean_cooking_pct BETWEEN 0 AND 100),
  mini_grid_sites         integer CHECK (mini_grid_sites >= 0),
  solar_facility_projects integer CHECK (solar_facility_projects >= 0),
  avg_tariff_ngn_kwh      numeric(8, 2) CHECK (avg_tariff_ngn_kwh >= 0),
  data_status             text   NOT NULL,   -- provenance label, always shown in the UI
  upload_id               bigint REFERENCES dataset_uploads (id) ON DELETE SET NULL,
  UNIQUE (state_code, reporting_year)
);
CREATE INDEX IF NOT EXISTS indicators_year_idx ON indicators (reporting_year);

CREATE TABLE IF NOT EXISTS projects (
  project_id            text PRIMARY KEY,
  project_name          text NOT NULL,
  state_code            text NOT NULL REFERENCES states (state_code) ON UPDATE CASCADE,
  project_type          text NOT NULL,
  status                text NOT NULL,
  capacity_kw           numeric(12, 2) CHECK (capacity_kw >= 0),
  beneficiaries_estimate integer CHECK (beneficiaries_estimate >= 0),
  commissioning_year    smallint,
  geom                  geometry(Point, 4326) NOT NULL,
  data_status           text NOT NULL,
  upload_id             bigint REFERENCES dataset_uploads (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS projects_geom_gix ON projects USING GIST (geom);
CREATE INDEX IF NOT EXISTS projects_state_idx ON projects (state_code);
