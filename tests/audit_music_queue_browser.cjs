'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const calls = [];
    let duplicatePage = true, failedPlaylist = false;
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page();
        page.setDefaultTimeout(10000);
        await page.evaluate(() => document.addEventListener('click', () => {
            if (typeof globalRescueClickCount !== 'undefined') globalRescueClickCount = 0;
            if (typeof globalRescueLastClickTime !== 'undefined') globalRescueLastClickTime = 0;
        }, true));
        const song = (id, provider, title = id) => ({ id, provider, title, artists: ['测试'] });
        await context.route('**/v1/**', route => {
            const url = new URL(route.request().url());
            const [, host, version, action, provider, id] = url.pathname.split('/');
            const page = Number(url.searchParams.get('page'));
            const send = (json, status = 200) => route.fulfill({ status, json });
            if (host === 'bad') return send({ error: { code: 'origin_denied' } }, 403);
            if (action === 'health') return send({ ok: true, ready: true });
            if (action === 'session') return send({ token: 'fixture' });
            if (action === 'accounts') return send({ accounts: [] });
            if (action === 'playlist') {
                if (page === 2 && !failedPlaylist) {
                    failedPlaylist = true;
                    return send({ error: { code: 'provider_unavailable' } }, 502);
                }
                const number = page === 2 && duplicatePage ? 1 : page;
                return send({ tracks: [song(id + '-' + number, provider)], hasMore: page === 1, total: 2, revision: 'a'.repeat(64) });
            }
            if (action === 'search') {
                const sources = url.searchParams.get('providers').split(',');
                const failed = page === 2 && sources.length === 2;
                calls.push({ host, page, sources });
                return send({
                    tracks: sources.filter(source => !failed || source !== 'qq').map(source => song(host + source + page, source, host + ' ' + source + ' ' + page)),
                    hasMore: host === 'old' && page === 1,
                    errors: failed ? [{ provider: 'qq', message: '临时失败' }] : []
                });
            }
            return send({ availability: 'unavailable' });
        });
        await page.evaluate(async origin => {
            await UvUMusic.saveSettings({ endpoint: origin + '/old' });
            UvUMusicUI.open();
        }, app.origin);
        await page.locator('[data-um-tab="search"]').click();
        await page.getByRole('searchbox', { name: '搜索音乐' }).fill('夹具');
        await page.getByRole('button', { name: '播放 old qq 1', exact: true }).waitFor();
        const more = page.getByRole('button', { name: '加载更多', exact: true });
        await more.click();
        await page.getByText(/QQ 音乐：临时失败/).waitFor();
        await more.click();
        await page.getByRole('button', { name: '播放 old qq 2', exact: true }).waitFor();
        assert.deepEqual(calls.filter(row => row.page === 2).map(row => row.sources), [['netease', 'qq'], ['qq']]);

        await page.evaluate(() => UvUMusicUI.accounts());
        const gateway = page.locator('.um-gateway-settings input');
        const connect = page.getByRole('button', { name: '保存并连接', exact: true });
        await gateway.fill(app.origin + '/bad');
        await connect.click();
        await page.getByText(/网关未允许当前页面/).waitFor();
        assert.equal(await page.evaluate(() => UvUMusic.settings().endpoint), app.origin + '/old');
        await gateway.fill(app.origin + '/new');
        await connect.click();
        await page.waitForFunction(() => UvUMusic.settings().endpoint.endsWith('/new'));
        await page.waitForFunction(() => document.querySelector('.um-gateway-settings[open]')?.querySelector('input')?.value.endsWith('/new'));
        assert.equal(await gateway.isVisible(), true);
        await page.evaluate(() => { UvUMusicUI.close(); UvUMusicUI.open(); });
        await page.getByRole('button', { name: '播放 new qq 1', exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: /^播放 old / }).count(), 0);
        console.log('PASS F-81 F-83 F-85 F-89 search retry and gateway switching');

        await page.locator('[data-um-tab="library"]').click();
        await page.getByRole('button', { name: '播放列表', exact: true }).click();
        await page.getByRole('button', { name: '导入歌单', exact: true }).click();
        const dialog = page.locator('.uvu-music-sheet:visible').last();
        await dialog.locator('form input').fill('https://music.163.com/playlist?id=1');
        await dialog.getByRole('button', { name: '预览歌单', exact: true }).click();
        await dialog.getByRole('button', { name: '仅保存已读取歌曲', exact: true }).waitFor();
        const name = dialog.getByRole('textbox', { name: '歌单名称' });
        await name.fill('手填歌单名');
        await dialog.getByRole('button', { name: '继续读取失败页', exact: true }).click();
        await dialog.getByText(/第2页重复或为空/).waitFor();
        assert.equal(await dialog.getByRole('button', { name: '仅保存已读取歌曲', exact: true }).isEnabled(), true);
        duplicatePage = false;
        await dialog.getByRole('button', { name: '继续读取失败页', exact: true }).click();
        await dialog.getByRole('button', { name: '保存歌单', exact: true }).waitFor();
        assert.equal(await name.inputValue(), '手填歌单名');
        await page.evaluate(() => UvUMusicUI.close());
        console.log('PASS F-87 F-88 custom name and partial save');

        await page.evaluate(async () => {
            await UvUMusic.mutateLibrary(library => {
                library.playlists.push({ id: 'long-audit', name: '长歌单',
                    tracks: Array.from({ length: 505 }, (_, index) => ({
                        provider: 'netease', id: String(index + 1), title: '测试歌曲 ' + (index + 1)
                    })) });
            });
        });
        await page.locator('[data-um-tab="library"]').click();
        await page.getByRole('button', { name: '播放列表', exact: true }).click();
        await page.getByRole('button', { name: '长歌单', exact: true }).click();
        await page.getByRole('button', { name: '播放前 500 首', exact: true }).click();
        await page.waitForFunction(() => UvUMusic.player.snapshot().queue.length === 500);
        await page.getByRole('button', { name: '播放第 501–505 首', exact: true }).click();
        await page.waitForFunction(() => UvUMusic.player.snapshot().queue.length === 5);
        assert.deepEqual(await page.evaluate(() => UvUMusic.player.snapshot().queue.map(track => track.id)), ['501', '502', '503', '504', '505']);
        assert.deepEqual(errors, []);
        console.log('PASS F-91 long playlist plays later batches');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
