'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function patPatFixture() {
    const calls = [];
    const context = vm.createContext({
        console, URL, AbortController, setTimeout, clearTimeout,
        db: { apiSettings: {
            provider: 'newapi', url: 'https://primary.test', key: '', model: '',
            secondary: { enabled: true, provider: 'newapi', url: 'https://secondary.test/v1', key: 'secondary-key', model: 'secondary-model', routes: { patPat: true }, routePreferencesVersion: 1 }
        } },
        buildChatApiRequest: (config, messages) => { calls.push({ config: { ...config }, messages }); return { requestBody: {}, headers: {}, endpoint: config.url }; },
        extractAiResponseText: value => value,
        fetchAiResponse: async config => { calls.push({ fetch: config }); return '["的头发"]'; }
    });
    const utils = fs.readFileSync(path.join(__dirname, '../js/utils.js'), 'utf8');
    vm.runInContext(utils.slice(utils.indexOf('function resolveAuxiliaryApiConfig('), utils.indexOf('function resolveWorkshopLlmApiConfig(')), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/chat_pat_pat.js'), 'utf8'), context);
    return { api: context.UvUPatPat, calls };
}

function otomeFixture() {
    const calls = [];
    const context = vm.createContext({
        console, URL, AbortController, setTimeout, clearTimeout,
        db: { apiSettings: {
            provider: 'newapi', url: 'https://primary.test', key: '', model: '',
            secondary: { enabled: true, provider: 'newapi', url: 'https://secondary.test/v1', key: 'secondary-key', model: 'secondary-model', routes: { otome: true }, routePreferencesVersion: 1 }
        } },
        buildChatApiRequest: (config, messages) => { calls.push({ config: { ...config }, messages }); return { requestBody: {}, headers: {}, endpoint: config.url }; },
        fetchAiResponse: async () => 'generated text'
    });
    const utils = fs.readFileSync(path.join(__dirname, '../js/utils.js'), 'utf8');
    vm.runInContext(utils.slice(utils.indexOf('function resolveAuxiliaryApiConfig('), utils.indexOf('function resolveWorkshopLlmApiConfig(')), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/otome_ai.js'), 'utf8'), context);
    return { api: context.UvUOtomeAI, calls };
}

test('F-32 pat-pat uses a complete configured secondary API when the primary is incomplete', async () => {
    const { api, calls } = patPatFixture();
    const result = await api.requestSuffixCandidates({ realName: '角色', persona: '温柔', myName: '我' }, new AbortController().signal);
    assert.deepEqual(Array.from(result), ['的头发']);
    assert.equal(calls[0].config.url, 'https://secondary.test/v1');
    assert.equal(calls[0].config.model, 'secondary-model');
    assert.equal(calls[0].config.key, 'secondary-key');
});

test('F-32 otome generation uses a complete configured secondary API when the primary is incomplete', async () => {
    const { api, calls } = otomeFixture();
    const result = await api.generateText({ settings: { aiEnabled: true } }, '继续剧情');
    assert.equal(result, 'generated text');
    assert.equal(calls[0].config.url, 'https://secondary.test/v1');
    assert.equal(calls[0].config.model, 'secondary-model');
    assert.equal(calls[0].config.key, 'secondary-key');
});
