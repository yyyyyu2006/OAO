import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import webPush from 'web-push';

const minute = 60_000;
const deliveryWindow = 5 * minute;
const idFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);

function validSubscription(subscription) {
    let endpoint;
    try { endpoint = new URL(subscription?.endpoint); } catch { return false; }
    const hostname = endpoint.hostname;
    const knownHost = pushHosts.has(hostname) || /^(?:[a-z0-9-]+\.)+(?:notify\.windows\.com|push\.apple\.com)$/.test(hostname);
    return knownHost && endpoint.protocol === 'https:' && !endpoint.port && !endpoint.username && !endpoint.password &&
        !endpoint.hash && endpoint.pathname.length > 1 && endpoint.href.length <= 2048 &&
        /^[\w-]{87}$/.test(subscription.keys?.p256dh) && /^[\w-]{22}$/.test(subscription.keys?.auth);
}

export function createFocusPush({ database, origin, publicKey, send, now = Date.now }) {
    const db = new DatabaseSync(database);
    db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS timers (
            id TEXT PRIMARY KEY, ends_at INTEGER NOT NULL, endpoint TEXT, subscription TEXT,
            next_attempt INTEGER NOT NULL, expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS timers_due ON timers(next_attempt);
        CREATE INDEX IF NOT EXISTS timers_endpoint ON timers(endpoint);
        CREATE INDEX IF NOT EXISTS timers_expiry ON timers(expires_at);
    `);
    const read = db.prepare('SELECT ends_at, endpoint, expires_at FROM timers WHERE id = ?');
    const add = db.prepare('INSERT INTO timers VALUES (?, ?, ?, ?, ?, ?)');
    const clear = db.prepare('UPDATE timers SET subscription = NULL WHERE id = ?');
    const purge = db.prepare('DELETE FROM timers WHERE expires_at <= ?');
    const due = db.prepare('SELECT id, ends_at, subscription, expires_at FROM timers WHERE next_attempt <= ? AND subscription IS NOT NULL LIMIT 12');
    const byDevice = db.prepare('SELECT COUNT(*) AS count FROM timers WHERE endpoint = ? AND subscription IS NOT NULL');
    const size = db.prepare('SELECT COUNT(*) AS count FROM timers');
    const delay = db.prepare('UPDATE timers SET next_attempt = ? WHERE id = ?');
    const active = new Map();
    const recentCancels = new Map(), writeBudgets = new Map();
    const cancelWindow = 15_000;
    const maxWriteSources = 4096;
    function canWrite(req, current) {
        const peer = req.socket.remoteAddress || '';
        const bucket = writeBudgets.get(peer);
        if (bucket && bucket.until > current) {
            if (bucket.count >= 30) return false;
            bucket.count++;
            return true;
        }
        if (writeBudgets.size >= maxWriteSources) {
            for (const [key, budget] of writeBudgets) {
                if (budget.until <= current) writeBudgets.delete(key);
            }
            if (writeBudgets.size >= maxWriteSources) return false;
        }
        writeBudgets.set(peer, { until: current + minute, count: 1 });
        return true;
    }
    function pruneCancels(current) {
        for (const [id, expiry] of recentCancels) {
            if (expiry > current) break;
            recentCancels.delete(id);
        }
    }

    const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (req, res) => {
        const finish = (status, body) => {
            res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' });
            res.end(body ? JSON.stringify(body) : undefined);
        };
        const path = req.url?.split('?')[0];
        if (req.method === 'GET' && path === '/health') return finish(200, { ready: true });
        if (req.headers.origin !== origin) return finish(403);
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
            return finish(204);
        }
        if (req.method === 'GET' && path === '/v1/focus/key') return finish(200, { publicKey });
        const id = path?.match(/^\/v1\/focus\/timers\/([^/]+)$/)?.[1];
        if (!id || !idFormat.test(id)) return finish(404);
        if (!['PUT', 'DELETE'].includes(req.method)) return finish(405);
        const startedAt = now();
        const registered = req.method === 'DELETE' && read.get(id);
        if (!registered && !canWrite(req, startedAt)) {
            res.setHeader('Retry-After', '60');
            return finish(429);
        }
        if (req.method === 'DELETE') {
            if (registered) clear.run(id);
            else {
                pruneCancels(startedAt);
                // A cancel can arrive before an in-flight registration.
                recentCancels.delete(id);
                recentCancels.set(id, startedAt + cancelWindow);
                if (recentCancels.size > 2048) recentCancels.delete(recentCancels.keys().next().value);
            }
            active.get(id)?.abort();
            return finish(204);
        }
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return finish(415);
        let body;
        try {
            let bytes = 0;
            const chunks = [];
            for await (const chunk of req) {
                bytes += chunk.length;
                if (bytes > 4096) return finish(413);
                chunks.push(chunk);
            }
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch { return finish(400); }
        const { endsAt, subscription } = body || {};
        const current = now();
        if (!Number.isSafeInteger(endsAt) || endsAt <= current || endsAt > current + 46 * minute ||
            !validSubscription(subscription)) return finish(400);
        if (recentCancels.get(id) > current) return finish(204);
        purge.run(current);
        const existing = read.get(id);
        if (existing) return finish(existing.endpoint === subscription.endpoint && existing.ends_at === endsAt ? 204 : 409);
        if (byDevice.get(subscription.endpoint).count >= 3 || size.get().count >= 10000) return finish(429);
        add.run(id, endsAt, subscription.endpoint, JSON.stringify({
            endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }
        }), endsAt, endsAt + deliveryWindow);
        return finish(204);
    });

    async function tick() {
        const current = now();
        purge.run(current);
        pruneCancels(current);
        await Promise.all(due.all(current).map(async row => {
            if (active.has(row.id)) return;
            const controller = new AbortController();
            active.set(row.id, controller);
            try {
                await send(JSON.parse(row.subscription), {
                    type: 'uvu-focus-done', id: row.id, endsAt: row.ends_at
                }, row.expires_at - current, controller.signal);
                clear.run(row.id);
            } catch (error) {
                if (controller.signal.aborted || [400, 401, 403, 404, 410].includes(error.statusCode)) clear.run(row.id);
                else delay.run(now() + 15000, row.id);
            } finally { active.delete(row.id); }
        }));
    }

    return { server, tick, close() { db.close(); } };
}

function start() {
    const { FOCUS_ORIGIN, FOCUS_DB, VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PORT = '8080' } = process.env;
    if (!FOCUS_ORIGIN || !FOCUS_DB || !VAPID_SUBJECT || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
        throw new Error('Configure FOCUS_ORIGIN, FOCUS_DB and the VAPID environment variables.');
    }
    webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    const service = createFocusPush({
        database: FOCUS_DB, origin: FOCUS_ORIGIN, publicKey: VAPID_PUBLIC_KEY,
        async send(subscription, payload, remaining, signal) {
            signal.throwIfAborted();
            await webPush.sendNotification(subscription, JSON.stringify(payload), {
                TTL: Math.max(1, Math.ceil(remaining / 1000)), urgency: 'high', timeout: 8000
            });
        }
    });
    setInterval(() => service.tick().catch(() => console.error('Focus queue tick failed.')), 2000).unref();
    service.server.listen(Number(PORT), '0.0.0.0');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
