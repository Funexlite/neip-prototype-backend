import { Router } from 'express';
import { pool } from '../db.js';

const publicRoutes = Router();

const INDICATOR_COLUMNS = `
  s.state_code, s.name AS state,
  ST_Y(s.geom) AS latitude, ST_X(s.geom) AS longitude,
  i.reporting_year,
  i.population_millions::float8      AS population_millions,
  i.electricity_access_pct::float8   AS electricity_access_pct,
  i.grid_reliability_pct::float8     AS grid_reliability_pct,
  i.clean_cooking_pct::float8        AS clean_cooking_pct,
  i.mini_grid_sites, i.solar_facility_projects,
  i.avg_tariff_ngn_kwh::float8       AS avg_tariff_ngn_kwh,
  i.data_status`;

async function resolveYear(req) {
    if (req.query.year) {
        const y = Number(req.query.year);
        if (Number.isInteger(y)) return y;
    }
    const { rows } = await pool.query('SELECT max(reporting_year) AS y FROM indicators');
    return rows[0].y;
}

publicRoutes.get('/health', async (_req, res, next) => {
    try {
        const { rows } = await pool.query('SELECT postgis_version() AS postgis');
        res.json({ status: 'ok', postgis: rows[0].postgis });
    } catch (e) { next(e); }
});

publicRoutes.get('/years', async (_req, res, next) => {
    try {
        const { rows } = await pool.query('SELECT DISTINCT reporting_year FROM indicators ORDER BY 1 DESC');
        res.json(rows.map((r) => r.reporting_year));
    } catch (e) { next(e); }
});

publicRoutes.get('/indicators', async (req, res, next) => {
    try {
        const year = await resolveYear(req);
        const { rows } = await pool.query(
            `SELECT ${INDICATOR_COLUMNS}
       FROM indicators i JOIN states s USING (state_code)
       WHERE i.reporting_year = $1
       ORDER BY s.name`, [year]);
        res.json({ year, data: rows });
    } catch (e) { next(e); }
});

// GeoJSON straight from PostGIS, ready for Leaflet.
publicRoutes.get('/states.geojson', async (req, res, next) => {
    try {
        const year = await resolveYear(req);
        const { rows } = await pool.query(
            `SELECT ${INDICATOR_COLUMNS}, ST_AsGeoJSON(s.geom)::json AS geometry
       FROM indicators i JOIN states s USING (state_code)
       WHERE i.reporting_year = $1 ORDER BY s.name`, [year]);
        res.json({
            type: 'FeatureCollection',
            features: rows.map(({ geometry, ...properties }) => ({ type: 'Feature', geometry, properties })),
        });
    } catch (e) { next(e); }
});

publicRoutes.get('/summary', async (req, res, next) => {
    try {
        const year = await resolveYear(req);
        const agg = await pool.query(
            `SELECT count(*)::int AS states,
              round(avg(electricity_access_pct), 1)::float8 AS simple_avg_access,
              round(sum(electricity_access_pct * population_millions) / NULLIF(sum(population_millions), 0), 1)::float8
                AS population_weighted_access,
              round(avg(grid_reliability_pct), 1)::float8 AS avg_grid_reliability,
              round(avg(clean_cooking_pct), 1)::float8 AS avg_clean_cooking,
              sum(mini_grid_sites)::int AS mini_grid_sites,
              sum(solar_facility_projects)::int AS solar_facility_projects
       FROM indicators WHERE reporting_year = $1`, [year]);
        const extremes = await pool.query(
            `(SELECT 'highest' AS which, s.name AS state, i.electricity_access_pct::float8 AS value
        FROM indicators i JOIN states s USING (state_code) WHERE i.reporting_year = $1
        ORDER BY i.electricity_access_pct DESC, s.name LIMIT 1)
       UNION ALL
       (SELECT 'lowest', s.name, i.electricity_access_pct::float8
        FROM indicators i JOIN states s USING (state_code) WHERE i.reporting_year = $1
        ORDER BY i.electricity_access_pct ASC, s.name LIMIT 1)`, [year]);
        const projects = await pool.query(
            `SELECT status, count(*)::int AS count, coalesce(sum(capacity_kw), 0)::float8 AS capacity_kw
       FROM projects GROUP BY status ORDER BY status`);
        const status = await pool.query(
            'SELECT DISTINCT data_status FROM indicators WHERE reporting_year = $1', [year]);
        res.json({
            year,
            ...agg.rows[0],
            highest: extremes.rows.find((r) => r.which === 'highest') || null,
            lowest: extremes.rows.find((r) => r.which === 'lowest') || null,
            projects_by_status: projects.rows,
            data_status: status.rows.map((r) => r.data_status),
        });
    } catch (e) { next(e); }
});


publicRoutes.get('/projects.geojson', async (req, res, next) => {
    try {
        const params = [];
        let where = '';
        if (req.query.state) { params.push(req.query.state); where = 'WHERE p.state_code = $1'; }
        const { rows } = await pool.query(
            `SELECT p.project_id, p.project_name, s.name AS state, p.project_type, p.status,
              p.capacity_kw::float8 AS capacity_kw, p.beneficiaries_estimate, p.commissioning_year,
              p.data_status, ST_AsGeoJSON(p.geom)::json AS geometry
       FROM projects p JOIN states s USING (state_code) ${where} ORDER BY p.project_id`, params);
        res.json({
            type: 'FeatureCollection',
            features: rows.map(({ geometry, ...properties }) => ({ type: 'Feature', geometry, properties })),
        });
    } catch (e) { next(e); }
});

// PostGIS: states closest to a point, with distance in km
publicRoutes.get('/states/nearest', async (req, res, next) => {
    try {
        const lat = Number(req.query.lat);
        const lng = Number(req.query.lng);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 37);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
            return res.status(400).json({ error: 'lat and lng must be valid coordinates.' });
        }
        const { rows } = await pool.query(
            `SELECT state_code, name,
              round((ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) / 1000)::numeric, 1)::float8 AS distance_km
       FROM states
       ORDER BY geom <-> ST_SetSRID(ST_MakePoint($2, $1), 4326)
       LIMIT $3`, [lat, lng, limit]);
        res.json(rows);
    } catch (e) { next(e); }
});

export default publicRoutes;
