import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFocusPush } from './server.mjs';

test('an offline timer survives a restart, retries transient delivery and honors cancellation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'uvu-focus-'));
    const origin = 'https://example.test';
    let now = 1_800_000_000_000, service, url;
    const sent = [];
    const open = async () => {
        service = createFocusPush({ database: join(dir, 'timers.db'), origin, publicKey: 'test', now: () => now,
            async send(subscription, payload) {
                assert.equal(subscription.endpoint, 'https://fcm.googleapis.com/fcm/send/test');
                sent.push(payload);
                if (sent.length === 1) throw Object.assign(new Error('Busy'), { statusCode: 503 });
            } });
        await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve));
        url = 'http://127.0.0.1:' + service.server.address().port;
    };
    const stop = async () => {
        await new Promise(resolve => service.server.close(resolve));
        service.close();
        service = null;
    };
    const id = randomUUID(), cancelled = randomUUID();
    const endsAt = now + 15 * 60_000;
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/test',
        keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } };
    const put = async (id, data, requestOrigin = origin) => (await fetch(url + '/v1/focus/timers/' + id, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: requestOrigin }, body: JSON.stringify(data)
    })).status;
    try {
        await open();
        assert.equal(await put(id, { endsAt, subscription }, 'https://other.test'), 403);
        assert.equal(await put(id, { endsAt, subscription: { ...subscription, endpoint: 'https://127.0.0.1/test' } }), 400);
        assert.equal(await put(id, { endsAt, subscription }), 204);
        assert.equal(await put(id, { endsAt, subscription }), 204);
        const earlyCancel = randomUUID();
        const cancel = async id => (await fetch(url + '/v1/focus/timers/' + id, {
            method: 'DELETE', headers: { Origin: origin }
        })).status;
        assert.equal(await cancel(earlyCancel), 204);
        assert.equal(await put(earlyCancel, { endsAt, subscription }), 204);
        const inspect = new DatabaseSync(join(dir, 'timers.db'), { readOnly: true });
        try { assert.equal(inspect.prepare('SELECT COUNT(*) AS count FROM timers').get().count, 1); }
        finally { inspect.close(); }
        assert.equal(await put(cancelled, { endsAt, subscription }), 204);
        assert.equal((await fetch(url + '/v1/focus/timers/' + cancelled, { method: 'DELETE', headers: { Origin: origin } })).status, 204);
        assert.equal(await put(cancelled, { endsAt, subscription }), 204);
        await service.tick();
        assert.deepEqual(sent, []);
        for (let n = 0; n < 23; n++) assert.equal(await cancel(randomUUID()), 204);
        assert.equal(await cancel(randomUUID()), 429);
        assert.equal(await cancel(cancelled), 204);
        const check = new DatabaseSync(join(dir, 'timers.db'), { readOnly: true });
        try { assert.equal(check.prepare('SELECT COUNT(*) AS count FROM timers').get().count, 2); }
        finally { check.close(); }
        await stop();
        await open();
        now = endsAt;
        await service.tick();
        await service.tick();
        assert.equal(sent.length, 1);
        now += 15000;
        await Promise.all([service.tick(), service.tick()]);
        assert.equal(sent.length, 2);
        assert.deepEqual(sent[1], { type: 'uvu-focus-done', id, endsAt });
        now += 30000;
        await service.tick();
        assert.equal(sent.length, 2);
    } finally {
        if (service) await stop();
        rmSync(dir, { recursive: true, force: true });
    }
});
