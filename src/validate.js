// Validation + normalisation for uploaded datasets

const HEADER_ALIASES = {
    grid_supply_reliability_pct: 'grid_reliability_pct',
    clean_cooking_access_pct: 'clean_cooking_pct',
    solar_public_facility_projects: 'solar_facility_projects',
    illustrative_average_tariff_ngn_kwh: 'avg_tariff_ngn_kwh',
};

function normaliseHeader(raw) {
    let h = String(raw ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    h = h.replace(/_synthetic$/, '');
    return HEADER_ALIASES[h] || h;
}

// field spec: kind = text | pct | float | int | lat | lng | year
const INDICATOR_FIELDS = {
    state: { kind: 'text', required: true },
    state_code: { kind: 'text', required: true },
    latitude: { kind: 'lat', required: true },
    longitude: { kind: 'lng', required: true },
    population_millions: { kind: 'float', required: true },
    electricity_access_pct: { kind: 'pct', required: true },
    grid_reliability_pct: { kind: 'pct', required: true },
    clean_cooking_pct: { kind: 'pct', required: true },
    mini_grid_sites: { kind: 'int', required: true },
    solar_facility_projects: { kind: 'int', required: true },
    avg_tariff_ngn_kwh: { kind: 'float', required: true },
    reporting_year: { kind: 'year', required: true },
    data_status: { kind: 'text', required: true },
};

const PROJECT_FIELDS = {
    project_id: { kind: 'text', required: true },
    project_name: { kind: 'text', required: true },
    state: { kind: 'text', required: true },
    project_type: { kind: 'text', required: true },
    status: { kind: 'text', required: true },
    capacity_kw: { kind: 'float', required: true },
    beneficiaries_estimate: { kind: 'int', required: true },
    latitude: { kind: 'lat', required: true },
    longitude: { kind: 'lng', required: true },
    commissioning_year: { kind: 'year', required: false },
    data_status: { kind: 'text', required: true },
};

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';

function coerce(kind, raw) {
    if (kind === 'text') return { value: String(raw).trim() };

    const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(n)) return { error: 'must be a number' };

    switch (kind) {
        case 'pct':
            return n < 0 || n > 100 ? { error: 'must be between 0 and 100' } : { value: n };
        case 'lat':
            return n < -90 || n > 90 ? { error: 'must be between -90 and 90' } : { value: n };
        case 'lng':
            return n < -180 || n > 180 ? { error: 'must be between -180 and 180' } : { value: n };
        case 'float':
            return n < 0 ? { error: 'must not be negative' } : { value: n };
        case 'int':
            if (!Number.isInteger(n)) return { error: 'must be a whole number' };
            return n < 0 ? { error: 'must not be negative' } : { value: n };
        case 'year':
            return !Number.isInteger(n) || n < 1990 || n > 2100
                ? { error: 'must be a year between 1990 and 2100' }
                : { value: n };
        default:
            return { error: `unknown field kind ${kind}` };
    }
}

function missingColumns(headers, fields) {
    const have = new Set(headers);
    return Object.keys(fields).filter((f) => fields[f].required && !have.has(f));
}

// Decide which dataset a table holds, from its normalised headers
function detectDatasetType(headers) {
    const have = new Set(headers);
    if (have.has('project_id')) return 'projects';
    if (have.has('state_code') && have.has('electricity_access_pct')) return 'indicators';
    return null;
}


 // rows: [{ rowNumber, values: { normalisedHeader: rawValue } }]
 // returns { clean: [...], errors: [{ row, field, message }] }
function validateRows(rows, fields, { extraCheck } = {}) {
    const clean = [];
    const errors = [];

    for (const { rowNumber, values } of rows) {
        const out = {};
        let rowOk = true;
        for (const [field, spec] of Object.entries(fields)) {
            const raw = values[field];
            if (isBlank(raw)) {
                if (spec.required) {
                    errors.push({ row: rowNumber, field, message: 'is required' });
                    rowOk = false;
                } else {
                    out[field] = null;
                }
                continue;
            }
            const res = coerce(spec.kind, raw);
            if (res.error) {
                errors.push({ row: rowNumber, field, message: `${res.error} (got "${raw}")` });
                rowOk = false;
            } else {
                out[field] = res.value;
            }
        }
        if (rowOk) {
            const extra = extraCheck ? extraCheck(out, rowNumber) : [];
            if (extra.length) {
                errors.push(...extra);
            } else {
                clean.push({ ...out, _row: rowNumber });
            }
        }
    }
    return { clean, errors };
}

function validateIndicators(rows) {
    const seen = new Map();
    return validateRows(rows, INDICATOR_FIELDS, {
        extraCheck(r, rowNumber) {
            const key = `${r.state_code}|${r.reporting_year}`;
            if (seen.has(key)) {
                return [
                    {
                        row: rowNumber,
                        field: 'state_code',
                        message: `duplicate of row ${seen.get(key)} (same state and reporting year)`,
                    },
                ];
            }
            seen.set(key, rowNumber);
            return [];
        },
    });
}

// stateLookup: Map(lowercased state name -> state_code)
function validateProjects(rows, stateLookup) {
    const seen = new Map();
    return validateRows(rows, PROJECT_FIELDS, {
        extraCheck(r, rowNumber) {
            const errs = [];
            const code = stateLookup.get(r.state.toLowerCase());
            if (!code) {
                errs.push({ row: rowNumber, field: 'state', message: `unknown state "${r.state}"` });
            }
            if (seen.has(r.project_id)) {
                errs.push({
                    row: rowNumber,
                    field: 'project_id',
                    message: `duplicate of row ${seen.get(r.project_id)}`,
                });
            } else {
                seen.set(r.project_id, rowNumber);
            }
            if (!errs.length) r.state_code = code;
            return errs;
        },
    });
}

export {
    normaliseHeader,
    detectDatasetType,
    missingColumns,
    validateIndicators,
    validateProjects,
    INDICATOR_FIELDS,
    PROJECT_FIELDS,
};
