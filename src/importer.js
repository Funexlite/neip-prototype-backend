// Validates parsed tables and writes them to PostgreSQL/PostGIS in a single
// transaction: either the whole upload is imported or nothing is.
import {
    detectDatasetType,
    missingColumns,
    validateIndicators,
    validateProjects,
    INDICATOR_FIELDS,
    PROJECT_FIELDS,
} from './validate.js';

// Returns { ok, imported: [{ type, sheet, rows }], skipped: [sheet], errors: [...] }
export async function importTables(pool, tables, filename) {
    const errors = [];
    const skipped = [];
    const plans = []; // { type, sheet, clean }


    // Pass 1: classify + validate indicators first, so projects in the same file can reference states that this upload introduces.
    const classified = tables
        .map((t) => ({ ...t, type: detectDatasetType(t.headers) }))
        .filter((t) => {
            if (!t.type) {
                skipped.push(t.name);
                return false;
            }
            return true;
        })
        .sort((a, b) => (a.type === 'indicators' ? -1 : 1) - (b.type === 'indicators' ? -1 : 1));

    if (!classified.length) {
        return {
            ok: false,
            imported: [],
            skipped,
            errors: [{
                sheet: filename, row: 1, field: 'header',
                message: 'No recognisable dataset found. Expected a state indicators table (state_code, electricity_access_pct, ...) or a projects table (project_id, ...).'
            }],
        };
    }

    const { rows: dbStates } = await pool.query('SELECT state_code, name FROM states');
    const stateLookup = new Map(dbStates.map((s) => [s.name.toLowerCase(), s.state_code]));

    for (const t of classified) {
        const fields = t.type === 'indicators' ? INDICATOR_FIELDS : PROJECT_FIELDS;
        const missing = missingColumns(t.headers, fields);
        if (missing.length) {
            errors.push({
                sheet: t.name, row: 1, field: 'header',
                message: `missing required column(s): ${missing.join(', ')}`
            });
            continue;
        }
        const res = t.type === 'indicators' ? validateIndicators(t.rows) : validateProjects(t.rows, stateLookup);
        res.errors.forEach((e) => errors.push({ sheet: t.name, ...e }));
        if (t.type === 'indicators') {
            res.clean.forEach((r) => stateLookup.set(r.state.toLowerCase(), r.state_code));
        }
        plans.push({ type: t.type, sheet: t.name, clean: res.clean });
    }

    if (errors.length) return { ok: false, imported: [], skipped, errors };

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const imported = [];
        for (const plan of plans) {
            const up = await client.query(
                `INSERT INTO dataset_uploads (filename, dataset_type, rows_imported)
         VALUES ($1, $2, $3) RETURNING id`,
                [filename, plan.type, plan.clean.length]
            );
            const uploadId = up.rows[0].id;
            for (const r of plan.clean) {
                if (plan.type === 'indicators') await upsertIndicator(client, r, uploadId);
                else await upsertProject(client, r, uploadId);
            }
            imported.push({ type: plan.type, sheet: plan.sheet, rows: plan.clean.length });
        }
        await client.query('COMMIT');
        return { ok: true, imported, skipped, errors: [] };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function upsertIndicator(client, r, uploadId) {
    await client.query(
        `INSERT INTO states (state_code, name, geom)
     VALUES ($1, $2, ST_SetSRID(ST_MakePoint($4, $3), 4326))
     ON CONFLICT (state_code) DO UPDATE SET name = EXCLUDED.name, geom = EXCLUDED.geom`,
        [r.state_code, r.state, r.latitude, r.longitude]
    );
    await client.query(
        `INSERT INTO indicators (state_code, reporting_year, population_millions, electricity_access_pct,
       grid_reliability_pct, clean_cooking_pct, mini_grid_sites, solar_facility_projects,
       avg_tariff_ngn_kwh, data_status, upload_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (state_code, reporting_year) DO UPDATE SET
       population_millions = EXCLUDED.population_millions,
       electricity_access_pct = EXCLUDED.electricity_access_pct,
       grid_reliability_pct = EXCLUDED.grid_reliability_pct,
       clean_cooking_pct = EXCLUDED.clean_cooking_pct,
       mini_grid_sites = EXCLUDED.mini_grid_sites,
       solar_facility_projects = EXCLUDED.solar_facility_projects,
       avg_tariff_ngn_kwh = EXCLUDED.avg_tariff_ngn_kwh,
       data_status = EXCLUDED.data_status,
       upload_id = EXCLUDED.upload_id`,
        [r.state_code, r.reporting_year, r.population_millions, r.electricity_access_pct,
        r.grid_reliability_pct, r.clean_cooking_pct, r.mini_grid_sites, r.solar_facility_projects,
        r.avg_tariff_ngn_kwh, r.data_status, uploadId]
    );
}

async function upsertProject(client, r, uploadId) {
    await client.query(
        `INSERT INTO projects (project_id, project_name, state_code, project_type, status, capacity_kw,
       beneficiaries_estimate, commissioning_year, geom, data_status, upload_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, ST_SetSRID(ST_MakePoint($10, $9), 4326), $11, $12)
     ON CONFLICT (project_id) DO UPDATE SET
       project_name = EXCLUDED.project_name, state_code = EXCLUDED.state_code,
       project_type = EXCLUDED.project_type, status = EXCLUDED.status,
       capacity_kw = EXCLUDED.capacity_kw, beneficiaries_estimate = EXCLUDED.beneficiaries_estimate,
       commissioning_year = EXCLUDED.commissioning_year, geom = EXCLUDED.geom,
       data_status = EXCLUDED.data_status, upload_id = EXCLUDED.upload_id`,
        [r.project_id, r.project_name, r.state_code, r.project_type, r.status, r.capacity_kw,
        r.beneficiaries_estimate, r.commissioning_year, r.latitude, r.longitude, r.data_status, uploadId]
    );
}

