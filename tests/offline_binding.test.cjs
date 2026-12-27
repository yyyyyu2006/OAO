const { test } = require('node:test');
const assert = require('node:assert/strict');
const { offline } = require('./helpers/offline_fixture.cjs');

test('local template choice resolves the private archive without changing global or character settings', () => {
    const { app: { binding }, c, chat } = offline();
    const member = binding.create(chat);
    const before = JSON.stringify(c.db);
    assert.equal(binding.reason(member), '独立剧情');
    binding.link(member, chat, true);
    assert.equal(member.versionAtLink, 'global/uwu');
    assert.equal(binding.reason(member), '');
    assert.equal(JSON.stringify(c.db), before);
    chat.exclusivePromptVersion = 'tt';
    assert.equal(binding.reason(member), '');
    chat.exclusivePromptVersion = 'uwu';
    assert.match(binding.reason(member), /UwU/);
    binding.link(member, chat, true);
    assert.equal(binding.reason(member), '');
    binding.link(member, chat, false);
    assert.equal(chat.exclusivePromptVersion, 'uwu');
    assert.equal(c.db.cotSettings.promptVersion, 'uwu');
});

test('private archive identity, character rename and world book conflict stay scoped', () => {
    const { app: { binding }, c, chat } = offline();
    const member = binding.create(chat);
    c.db.worldBooks[0].content = '双方从未见过面';
    assert.throws(() => binding.link(member, chat, true), /线上限定/);
    binding.link(member, chat, true, true);
    chat.realName = '改名';
    assert.equal(binding.reason(member), '');
    assert.match(binding.reason(member, { ...chat, id: 'other' }), /存档/);
    assert.match(binding.reason(member, { ...chat, myPersona: '其他玩家' }), /玩家/);
    chat.archives = [{ id: 'a', data: { ...chat } }];
    chat.activeArchiveId = 'b';
    chat.myPersona = '初识';
    assert.match(binding.reason(member, chat), /存档/);
    assert.equal(binding.findChat(member).myPersona, '用户设定');
    chat.archives = [];
    assert.match(binding.reason(member), /存档/);
});
