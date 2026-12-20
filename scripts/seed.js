// Loads data/NEIP_developer_test_dataset.xlsx
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';
import { parseUpload } from '../src/parse.js';
import { importTables } from '../src/importer.js';

(async () => {
    const file = fileURLToPath(new URL('../data/NEIP_developer_test_dataset.xlsx', import.meta.url));
    const tables = await parseUpload(readFileSync(file), basename(file));
    const result = await importTables(pool, tables, basename(file));
    if (!result.ok) {
        console.error('Seed failed validation:');
        result.errors.slice(0, 20).forEach((e) => console.error(` ${e.sheet} row ${e.row} ${e.field}: ${e.message}`));
        process.exitCode = 1;
    } else {
        result.imported.forEach((i) => console.log(`Imported ${i.rows} ${i.type} rows from "${i.sheet}"`));
        if (result.skipped.length) console.log(`Skipped non-data sheets: ${result.skipped.join(', ')}`);
    }
    await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
