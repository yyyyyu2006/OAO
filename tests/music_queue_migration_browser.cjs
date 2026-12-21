'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        const ids = await page.evaluate(async () => {
            const savedTrack = { provider: 'netease', id: 'queue-import', title: 'Imported track', artists: ['Fixture'] };
            await UvUMusic.mutateLibrary(library => { library.queue = [savedTrack]; });
            const packages = await UvUMusicLibraryTools.exportAudioPackages();
            await UvUMusic.mutateLibrary(library => { library.queue = []; });

            const bytes = new Uint8Array(44 + 16000 * 2);
            const header = new DataView(bytes.buffer);
            for (const [offset, label] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
                bytes.set(new TextEncoder().encode(label), offset);
            }
            header.setUint32(4, bytes.length - 8, true);
            header.setUint32(16, 16, true);
            header.setUint16(20, 1, true);
            header.setUint16(22, 1, true);
            header.setUint32(24, 8000, true);
            header.setUint32(28, 16000, true);
            header.setUint16(32, 2, true);
            header.setUint16(34, 16, true);
            header.setUint32(40, bytes.length - 44, true);
            const current = await UvUMusic.importLocal(new File([bytes], 'queue-fixture.wav', { type: 'audio/wav' }));
            const discarded = { ...savedTrack, id: 'queue-remove', title: 'Removed track' };
            await UvUMusic.player.play(current, [current, discarded]);
            const preview = await UvUMusicLibraryTools.previewAudioImport(packages.files.map(file => file.blob));
            await UvUMusicLibraryTools.importAudioPackages(preview.token);
            const live = UvUMusic.player.snapshot();
            UvUMusic.player.remove(1);
            return { current: current.id, playing: live.track?.id, imported: live.queue.map(track => track.id) };
        });
        assert.equal(ids.playing, ids.current);
        assert.deepEqual(ids.imported, [ids.current, 'queue-remove', 'queue-import']);
        await page.waitForFunction(async () => (await dexieDB.globalSettings.get('musicLibrary'))?.value.queue
            .some(track => track.id === 'queue-import') && !(await dexieDB.globalSettings.get('musicLibrary')).value.queue
            .some(track => track.id === 'queue-remove'));
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.UvUMusic?.player.snapshot().queue.length === 2);
        assert.deepEqual(await page.evaluate(() => UvUMusic.player.snapshot().queue.map(track => track.id)),
            [ids.current, 'queue-import']);
        assert.deepEqual(errors, []);
        console.log('PASS F-61 F-63: migration updates the active queue, and the next edit survives reload');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
