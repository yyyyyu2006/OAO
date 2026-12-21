'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page();
        const relay = 'https://relay.example.test';
        const calls = [];
        await context.route(relay + '/**', route => {
            const url = new URL(route.request().url());
            calls.push(url.pathname);
            if (url.pathname === '/v1/client/inbox') {
                return route.fulfill({ json: { characters: [{ characterKey: 'relay-audit', latestSeq: 8 }] } });
            }
            if (url.pathname === '/v1/client/events') {
                assert.equal(url.searchParams.get('characterKey'), 'relay-audit');
                return route.fulfill({ status: 503, json: { error: 'fixture unavailable' } });
            }
            return route.abort();
        });
        const before = await page.evaluate(async baseUrl => {
            const chat = {
                id: 'relay-audit', realName: 'Relay audit', history: [], activeArchiveId: 'default',
                memoryJournals: [{ id: 'review', content: 'pending', source: 'sillytavern',
                    externalSceneId: 'review', bridgeReview: { archiveId: 'default', channel: 'tt', status: 'pending' } }]
            };
            db.characters = [chat];
            db.uvuStoryBridgeSettings = {
                channel: 'tt', ttSettings: { bridgeEnabled: true, transportVersion: 1, transport: 'https', baseUrl,
                    cursorByCharacter: { [chat.id]: 7 },
                    pendingScenes: { 'relay-audit:staged': { characterKey: chat.id, partCount: 2, parts: { 1: 'staged' } } } }
            };
            await UvUStoryBridge.changeChannel('tt');
            switchScreen('uvu-story-bridge-screen');
            localStorage.setItem('uvu-story-bridge.v1.tt', JSON.stringify({ token: 'synthetic-fixture', baseUrl }));
            window.relayAuditSnapshot = () => {
                const { cursorByCharacter, pendingScenes } = db.uvuStoryBridgeSettings.ttSettings;
                return { cursorByCharacter, pendingScenes, journals: chat.memoryJournals };
            };
            return window.relayAuditSnapshot();
        }, relay);
        await page.getByRole('button', { name: '剧情审核', exact: true }).click();
        const sync = page.locator('#uvu-bridge-sync');
        await sync.click({ timeout: 5000 });
        await page.waitForFunction(() => !document.getElementById('uvu-bridge-sync').disabled);
        const status = page.locator('#uvu-bridge-status');
        assert.equal(await status.isVisible(), true);
        assert.equal(await status.getAttribute('data-error'), 'true');
        assert.match(await status.textContent(), /relay-audit.*HTTP 503/);
        assert.doesNotMatch(await status.textContent(), /收件箱已检查/);
        assert.deepEqual(calls, ['/v1/client/inbox', '/v1/client/events']);
        assert.deepEqual(await page.evaluate(() => window.relayAuditSnapshot()), before);
        assert.deepEqual(errors, []);
        console.log('PASS F-227: successful inbox plus per-character HTTP 503 preserves the cursor, staged scene and pending review');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
