import express from 'express';
import multer from 'multer';
import { pool } from '../db.js';
import { requireAdmin } from '../auth.js';
import { parseUpload } from '../parse.js';
import { importTables } from '../importer.js';

const adminRoutes = express.Router();
adminRoutes.use(requireAdmin);

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter(_req, file, cb) {
        const ok = /\.(xlsx|csv)$/i.test(file.originalname);
        cb(ok ? null : Object.assign(new Error('Only .xlsx and .csv files are supported.'), { status: 400 }), ok);
    },
});

adminRoutes.post('/upload', upload.single('file'), async (req, res, next) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Attach a file in the "file" field.' });
        const tables = await parseUpload(req.file.buffer, req.file.originalname);
        const result = await importTables(pool, tables, req.file.originalname);
        res.status(result.ok ? 200 : 422).json(result);
    } catch (e) {
        if (/zip|corrupt|central directory|end of data/i.test(e.message || '')) {
            e.status = 400;
            e.message = 'The file could not be read. Check that it is a valid .xlsx or .csv file.';
        }
        next(e);
    }
});

adminRoutes.get('/uploads', async (_req, res, next) => {
    try {
        const { rows } = await pool.query(
            `SELECT id, filename, dataset_type, rows_imported, uploaded_at
       FROM dataset_uploads ORDER BY uploaded_at DESC LIMIT 25`);
        res.json(rows);
    } catch (e) { next(e); }
});

export default adminRoutes;
