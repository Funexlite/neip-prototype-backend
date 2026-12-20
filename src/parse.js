// Turns an uploaded .xlsx or .csv buffer into normalised tables.
import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';
import { normaliseHeader } from './validate.js';

function cellValue(v) {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object') {
        if ('result' in v) return v.result; // formula cell
        if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
        if ('text' in v) return v.text; // hyperlink
    }
    return v;
}

function toTable(name, headerCells, dataRows) {
    const headers = headerCells.map(normaliseHeader);
    const rows = [];
    for (const { rowNumber, cells } of dataRows) {
        if (cells.every((c) => c === null || c === undefined || String(c).trim() === '')) continue;
        const values = {};
        headers.forEach((h, i) => {
            if (h) values[h] = cells[i];
        });
        rows.push({ rowNumber, values });
    }
    return { name, headers, rows };
}

async function parseXlsx(buffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const tables = [];
    wb.eachSheet((ws) => {
        const cols = ws.columnCount;
        if (!cols || ws.rowCount < 1) return;
        const headerCells = [];
        for (let c = 1; c <= cols; c++) headerCells.push(cellValue(ws.getRow(1).getCell(c).value));
        const dataRows = [];
        for (let r = 2; r <= ws.rowCount; r++) {
            const cells = [];
            for (let c = 1; c <= cols; c++) cells.push(cellValue(ws.getRow(r).getCell(c).value));
            dataRows.push({ rowNumber: r, cells });
        }
        tables.push(toTable(ws.name, headerCells, dataRows));
    });
    return tables;
}

function parseCsvBuffer(buffer, filename) {
    const records = parseCsv(buffer.toString('utf8'), {
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
    });
    if (!records.length) return [];
    const [header, ...rest] = records;
    const dataRows = rest.map((cells, i) => ({ rowNumber: i + 2, cells }));
    return [toTable(filename, header, dataRows)];
}

async function parseUpload(buffer, filename) {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.xlsx')) return parseXlsx(buffer);
    if (lower.endsWith('.csv')) return parseCsvBuffer(buffer, filename);
    throw Object.assign(new Error('Only .xlsx and .csv files are supported.'), { status: 400 });
}

export { parseUpload };
