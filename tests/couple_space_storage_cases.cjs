const test = require('node:test');
const assert = require('node:assert/strict');
require('fake-indexeddb/auto');
global.Dexie = require('dexie');
global.crypto = require('node:crypto').webcrypto;
require('../js/modules/couple_space_storage.js');

test('couple space storage isolates identities, ledger actions and backups', async () => {
    const store = global.UvUCoupleSpaceStorage;
    const db = await store.open();
    try {
        const startDate = store.localDay();
        const first = await store.createSpace({ characterId: 'char-a', archiveId: 'archive-1', userName: '我', characterName: '角色甲', startDate });
        const second = await store.createSpace({ characterId: 'char-a', archiveId: 'archive-2', userName: '我', characterName: '角色甲', startDate });
        const third = await store.createSpace({ characterId: 'char-b', archiveId: 'archive-1', userName: '我', characterName: '角色乙', startDate });
        assert.notEqual(first.id, second.id);
        assert.equal((await store.getSpace('char-a', 'archive-1')).id, first.id);
        const shareOff = await store.addEvent(first.id, { content: '默认不分享', shareWithCharacter: true });
        assert.equal(shareOff.shareWithCharacter, false);
        assert.equal((await store.list('requests', first.id)).length, 0);
        const roleSpace = await store.updateSpace(first, { settings: { ...first.settings, roleParticipationEnabled: true, allowCharacterDiary: true, allowCharacterLetters: true } });
        const sharedEvent = await store.addEvent(first.id, { content: '分享给角色', shareWithCharacter: true });
        assert.equal(sharedEvent.shareWithCharacter, true);
        const sharedComment = await store.addComment(sharedEvent.id, '公开评论');
        assert.ok(sharedComment.roleRequestId, 'a user comment on a shared public entry should queue a role event');
        assert.equal((await store.list('requests', first.id)).some(item => item.id === sharedComment.roleRequestId && item.sourceId === sharedEvent.id), true);
        const privateNotShared = await store.addEvent(first.id, { content: '私人记录', visibility: 'private', shareWithCharacter: true });
        assert.equal(privateNotShared.shareWithCharacter, false);
        const privateComment = await store.addComment(privateNotShared.id, '不可共享的评论');
        assert.equal(privateComment.roleRequestId, '');
        const roleRequest = (await store.list('requests', first.id))[0];
        assert.equal(roleRequest.sourceId, sharedEvent.id);
        await store.updateRequest(roleRequest.id, { status: 'draft', draft: { action: 'diary', title: 'TA 的时光', content: '我读到了这条分享。' } });
        const publishedRoleDiary = await store.publishRoleDraft(roleRequest.id);
        assert.equal(publishedRoleDiary.actor, 'character');
        assert.equal(publishedRoleDiary.sourceRequestId, roleRequest.id);
        const staleRequest = (await store.list('requests', first.id)).find(item => item.sourceId === privateNotShared.id);
        assert.equal(staleRequest, undefined);
        const cancellable = await store.addEvent(first.id, { content: '撤回分享', shareWithCharacter: true });
        const cancellableRequest = (await store.list('requests', first.id)).find(item => item.sourceId === cancellable.id);
        await store.deleteEvent(cancellable.id);
        assert.equal((await store.list('requests', first.id)).find(item => item.id === cancellableRequest.id).status, 'cancelled');

        const action = { kind: 'checkin', label: '今日打卡', resources: { water: 15, sun: 8, growth: 10 } };
        const applied = await store.performAction(first.id, `${first.id}:checkin:${startDate}`, action);
        const replay = await store.performAction(first.id, `${first.id}:checkin:${startDate}`, action);
        assert.equal(applied.duplicate, false);
        assert.equal(replay.duplicate, true);
        assert.deepEqual(replay.rows.filter(row => row.resource !== 'growth').map(row => [row.resource, row.amount]).sort(), [['sun', 8], ['water', 15]]);
        assert.equal((await store.list('ledger', second.id)).length, 0);

        await assert.rejects(store.performAction(first.id, `${first.id}:water-tree:${startDate}`, { kind: 'water-tree', label: '浇水', resources: { water: -100, growth: 12 } }), /资源不足/);
        const afterFailure = await store.list('ledger', first.id);
        assert.equal(afterFailure.some(row => row.opId.endsWith('water-tree:' + startDate)), false);

        const diary = await store.addEvent(first.id, { content: '公开记录' });
        const privateDiary = await store.addEvent(first.id, { content: '悄悄话', visibility: 'private' });
        await store.addComment(diary.id, '评论');
        const letter = await store.addLetter(first.id, { title: '未来信', content: '稍后再读', openAt: new Date(Date.now() + 86400000).toISOString() });
        assert.equal(letter.status, 'sealed');
        assert.equal((await store.list('events', first.id)).find(item => item.id === diary.id).comments.length, 1);
        const anniversary = await store.addAnniversary(first.id, { title: '相识日', date: startDate, yearly: true });
        const editedAnniversary = await store.updateAnniversary(anniversary.id, { title: '初见日', date: startDate, yearly: false });
        assert.equal(editedAnniversary.title, '初见日');
        assert.equal(editedAnniversary.yearly, false);
        await store.deleteAnniversary(anniversary.id);
        assert.equal(await db.anniversaries.get(anniversary.id), undefined);

        const backup = await store.exportSpace(first.id);
        assert.equal(backup.events.length, (await store.list('events', first.id)).length);
        assert.equal(backup.letters.length, 1);
        await assert.rejects(store.importSpace({ ...backup, format: 'other' }, 'char-a', 'archive-3'), /有效的情侣空间备份/);
        await assert.rejects(store.importSpace({ ...backup, ledger: [{ id: 'bad', resource: 'water', amount: '15', opId: 'bad', localDate: startDate }] }, 'char-a', 'archive-3'), /资源流水无效/);
        const imported = await store.importSpace(backup, 'char-a', 'archive-3');
        assert.notEqual(imported.id, first.id);
        assert.equal(imported.settings.roleParticipationEnabled, false);
        assert.equal((await store.list('requests', imported.id)).every(item => item.status !== 'pending' && item.status !== 'processing'), true);
        assert.equal((await store.list('ledger', imported.id)).length, 3);
        assert.equal((await store.list('events', imported.id)).length, backup.events.length);

        await store.archiveSpace(first.id);
        assert.equal((await store.getSpace('char-a', 'archive-1')).status, 'archived');
        await assert.rejects(store.addEvent(first.id, { content: '归档不应被修改' }), /只读归档/);
        const restored = await store.restoreSpace(first.id);
        assert.equal(restored.status, 'active');
        await store.archiveSpace(first.id);
        const reactivated = await store.createSpace({ characterId: 'char-a', archiveId: 'archive-1', userName: '我', characterName: '角色甲', startDate });
        assert.equal((await store.getSpace('char-a', 'archive-1')).id, reactivated.id);
        assert.equal((await store.getSpace('char-a', 'archive-2')).id, second.id);
        assert.equal((await store.getSpace('char-b', 'archive-1')).id, third.id);
        assert.equal((await db.events.get(privateDiary.id)).visibility, 'private');
        const secondActive = await store.updateSpace(second, { settings: { ...second.settings, roleParticipationEnabled: true } });
        const queued = await store.addEvent(second.id, { content: '关闭参与前排队的记录', shareWithCharacter: true });
        const queuedRequest = (await store.list('requests', second.id)).find(item => item.sourceId === queued.id);
        await store.updateSpace(secondActive, { settings: { ...secondActive.settings, roleParticipationEnabled: false } });
        assert.equal((await db.requests.get(queuedRequest.id)).status, 'cancelled');
        await store.archiveSpace(imported.id);
        await store.deleteArchive(imported.id);
        assert.equal(await db.spaces.get(imported.id), undefined);
        assert.equal((await store.list('events', imported.id)).length, 0);
    } finally {
        db.close();
        await new global.Dexie('uvu-couple-space-v1').delete();
    }
});
