'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
    const chat = { id: 'c', activeArchiveId: 'archive-a', history: [], sceneDraft: {
        version: 1, id: 'draft-1', sessionId: 'scene-1',
        raw: '{"version":1,"blocks":[{"kind":"dialogue","text":"完整对白"},{"kind":"narration","text":"完整旁白"},{"kind":"dialogue","text":"损坏'
    } };
    let saved = 0;
    const context = vm.createContext({
        crypto: require('node:crypto').webcrypto,
        db: { characters: [chat] },
        currentChatType: 'private', currentChatId: 'c',
        isChatTargetVisible: () => true,
        beginChatMutation: (target, type, messages, fields) => ({ target, type, fields, history: target.history }),
        saveChatMutation: async () => { saved++; return true; },
        prepareRelationshipMessage() {},
        renderMessages() {},
        renderChatList() {},
        showIncomingMessageNotifications() {}
    });
    for (const file of ['chat_scene.js', 'chat_scene_reply.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules', file), 'utf8'), context);
    }
    return { scene: context.UvUScene, chat, context, saved: () => saved };
}

test('offline scene recovery previews complete blocks and keeps malformed tail outside the projection', () => {
    const { scene } = setup();
    const raw = '{"version":1,"blocks":[' +
        '{"kind":"narration","text":"他看着窗外的雨。"},' +
        '{"kind":"dialogue","text":"等雨停了，我们再出发。"},' +
        '{"kind":"dialogue","text":"损坏且未闭合';
    const before = raw;
    const preview = scene.draftPreview(raw);
    assert.deepEqual(Array.from(preview.blocks, block => [block.kind, block.text]), [
        ['narration', '他看着窗外的雨。'],
        ['dialogue', '等雨停了，我们再出发。']
    ]);
    assert.match(preview.residual, /损坏且未闭合/);
    assert.equal(preview.complete, false);
    assert.equal(raw, before);
});

test('offline scene recovery refuses unknown versions and does not parse executable text', () => {
    const { scene } = setup();
    const preview = scene.draftPreview('{"version":2,"blocks":[{"kind":"dialogue","text":"不支持"}]}');
    assert.equal(preview.blocks.length, 0);
    assert.match(preview.residual, /version/);
    assert.equal(scene.draftPreview('{"version":2,"payload":{"version":1,"blocks":[{"kind":"dialogue","text":"嵌套内容"}').blocks.length, 0);
    assert.equal(scene.draftPreview('{"version":1,"blocks":[{"kind":"dialogue","text":"第一段"}{"kind":"dialogue","text":"缺少逗号"}').blocks.length, 1);
});

test('recovery accepts blocks-first truncation and retained thinking-prefill text', () => {
    const { scene } = setup();
    const prefix = '{"blocks":[{"kind":"dialogue","text":"保留这句话。"}';
    const truncated = prefix + ',{"kind":"narration","text":"未完成';
    for (const raw of [truncated, '模型思考内容</thinking>\n```json\n' + truncated]) {
        const preview = scene.draftPreview(raw);
        assert.deepEqual(Array.from(preview.blocks, block => block.text), ['保留这句话。']);
        assert.equal(preview.residual, '{"kind":"narration","text":"未完成');
    }
    assert.equal(scene.draftPreview(prefix + '],"version":2').blocks.length, 0);
    const complete = scene.draftPreview('模型思考内容</thinking>\n' + prefix + '],"version":1}');
    assert.equal(complete.complete, true);
    assert.equal(complete.residual, '');
});

test('restoring an offline scene commits only validated blocks and retains its unrecovered tail', async () => {
    const { scene, chat, saved } = setup();
    const target = { chat, type: 'private', chatId: chat.id, archiveId: chat.activeArchiveId, history: chat.history };
    const restored = await scene.restoreDraft(target, chat.sceneDraft);
    assert.equal(restored, true);
    assert.equal(saved(), 1);
    assert.equal(chat.history.length, 1);
    assert.deepEqual(Array.from(chat.history[0].scene.blocks, block => block.text), ['完整对白', '完整旁白']);
    assert.match(chat.sceneDraft.raw, /损坏/);
    await assert.rejects(scene.restoreDraft(target, chat.sceneDraft), /没有可安全写入/);
    assert.equal(saved(), 1);
});

test('stale offline scene targets keep the retained raw draft untouched', async () => {
    const { scene, chat, context } = setup();
    const raw = chat.sceneDraft.raw;
    const target = { chat, type: 'private', chatId: chat.id, archiveId: chat.activeArchiveId, history: chat.history };
    context.isChatTargetVisible = () => false;
    await assert.rejects(scene.restoreDraft(target, chat.sceneDraft), /已变化/);
    assert.equal(chat.sceneDraft.raw, raw);
    assert.equal(chat.history.length, 0);
});

test('a stale recovery preview cannot commit a newer draft', async () => {
    const { scene, chat, saved } = setup();
    const target = { chat, type: 'private' };
    const previous = chat.sceneDraft;
    chat.sceneDraft = { ...previous, id: 'new-draft' };
    await assert.rejects(scene.restoreDraft(target, previous), /草稿已变化/);
    assert.equal(saved(), 0);
    assert.equal(chat.sceneDraft.id, 'new-draft');
});
