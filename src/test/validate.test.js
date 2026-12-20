import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUpload } from '../parse.js';
import {
    normaliseHeader, detectDatasetType, missingColumns,
    validateIndicators, validateProjects, INDICATOR_FIELDS, PROJECT_FIELDS,
} from '../validate.js';

// Tests read the supplied workbook through the same parser the admin upload uses.
const WORKBOOK = fileURLToPath(new URL('../../data/NEIP_developer_test_dataset.xlsx', import.meta.url));

let tablesPromise;
function loadTables() {
    tablesPromise ??= parseUpload(readFileSync(WORKBOOK), basename(WORKBOOK));
    return tablesPromise;
}
async function tableOfType(type) {
    const tables = await loadTables();
    return tables.find((t) => detectDatasetType(t.headers) === type);
}
const clone = (x) => JSON.parse(JSON.stringify(x));

test('header normalisation strips _synthetic and applies aliases', () => {
    assert.strictEqual(normaliseHeader('electricity_access_pct_synthetic'), 'electricity_access_pct');
    assert.strictEqual(normaliseHeader('grid_supply_reliability_pct_synthetic'), 'grid_reliability_pct');
    assert.strictEqual(normaliseHeader(' Clean Cooking Access Pct Synthetic '), 'clean_cooking_pct');
});

test('workbook sheets are classified; the dictionary and read-me sheets are not datasets', async () => {
    const tables = await loadTables();
    const types = tables.map((t) => detectDatasetType(t.headers));
    assert.strictEqual(types.filter((t) => t === 'indicators').length, 1);
    assert.strictEqual(types.filter((t) => t === 'projects').length, 1);
    assert.strictEqual(detectDatasetType(['field', 'description']), null);
});

test('supplied state indicators validate cleanly (37 rows)', async () => {
    const t = await tableOfType('indicators');
    assert.deepStrictEqual(missingColumns(t.headers, INDICATOR_FIELDS), []);
    const { clean, errors } = validateIndicators(t.rows);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(clean.length, 37);
});

test('supplied project records validate cleanly (60 rows)', async () => {
    const ind = validateIndicators((await tableOfType('indicators')).rows).clean;
    const lookup = new Map(ind.map((r) => [r.state.toLowerCase(), r.state_code]));
    const t = await tableOfType('projects');
    assert.deepStrictEqual(missingColumns(t.headers, PROJECT_FIELDS), []);
    const { clean, errors } = validateProjects(t.rows, lookup);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(clean.length, 60);
    assert.ok(clean.every((p) => p.state_code));
});

test('rejects out-of-range, non-numeric, negative, blank and duplicate values', async () => {
    const t = await tableOfType('indicators');
    const bad = clone(t.rows.slice(0, 4));
    bad[0].values.electricity_access_pct = 140;
    bad[0].values.latitude = 95;
    bad[1].values.mini_grid_sites = -2;
    bad[1].values.population_millions = 'lots';
    bad[2].values.data_status = '';
    bad.push({ rowNumber: 99, values: { ...bad[3].values } }); // duplicate of row 5 (valid)
    const { errors } = validateIndicators(bad);
    const has = (row, field) => errors.some((e) => e.row === row && e.field === field);
    assert.ok(has(2, 'electricity_access_pct'));
    assert.ok(has(2, 'latitude'));
    assert.ok(has(3, 'mini_grid_sites'));
    assert.ok(has(3, 'population_millions'));
    assert.ok(has(4, 'data_status'));
    assert.ok(has(99, 'state_code'));
});

test('projects with an unknown state are rejected', async () => {
    const t = await tableOfType('projects');
    const rows = [{ rowNumber: 2, values: { ...t.rows[0].values, state: 'Atlantis' } }];
    const { errors } = validateProjects(rows, new Map([['ebonyi', 'NG-11']]));
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].field, 'state');
});
