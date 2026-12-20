import { createHash, timingSafeEqual } from 'node:crypto';

// Prototype-grade admin auth: a shared secret sent as "Authorization: Bearer <token>".
function requireAdmin(req, res, next) {
    const expected = process.env.ADMIN_TOKEN;
    if (!expected || expected.length < 16) {
        return res.status(503).json({ error: 'ADMIN_TOKEN is not configured on the server (min 16 characters).' });
    }
    const header = req.get('authorization') || '';
    const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
    const a = createHash('sha256').update(provided).digest();
    const b = createHash('sha256').update(expected).digest();
    if (!timingSafeEqual(a, b)) return res.status(401).json({ error: 'Invalid admin token.' });
    next();
}

export { requireAdmin };
