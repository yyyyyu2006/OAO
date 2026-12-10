const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Dexie = require('dexie');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');
const { webcrypto } = require('node:crypto');

const identitySource = fs.readFileSync(path.join(__dirname, '../js/modules/image-workshop/identity.js'), 'utf8');
const generationSource = fs.readFileSync(path.join(__dirname, '../js/modules/image-workshop/generation.js'), 'utf8');
let serial = 0;

async function identityFixture() {
    const database = new Dexie(`uvu-identity-lock-${Date.now()}-${serial++}`, { indexedDB, IDBKeyRange });
    database.version(1).stores({
        workshopIdentityProfiles: '&id, subjectType, subjectId, updatedAt',
        workshopIdentityAssets: '&id, profileId, createdAt'
    });
    await database.open();
    const window = {
        dexieDB: database,
        db: { characters: [{ id: 'char-a', realName: '沈砚' }] },
        crypto: webcrypto
    };
    vm.runInNewContext(identitySource, { window, globalThis: window, Blob, Date, Math, Number, String, Array, Object, Set, Map, RegExp, Error, structuredClone });
    return { database, identity: window.UvUIdentityLock, window };
}

function generationFixture(fetchImpl, plan = []) {
    const window = {
        UvUIdentityLock: { requestPlan: async () => plan, prepareNovelReference: async blob => blob },
        parseImageResponse: async () => 'generated-image'
    };
    const sandbox = vm.createContext({
        window, console: { log() {}, info() {}, warn() {}, error() {} }, fetch: fetchImpl,
        FormData, Blob, btoa, atob, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, DataView,
        Date, Math, Number, String, Array, Object, Set, Map, RegExp, Error, JSON, Promise
    });
    window.window = window;
    vm.runInContext(generationSource, sandbox);
    // generation.js installs its production response parser. Keep these request
    // construction tests independent from binary image-response parsing.
    window.parseImageResponse = async () => 'generated-image';
    return window;
}

function toPlainObject(value) {
    return JSON.parse(JSON.stringify(value));
}

test('identity recognition requires explicit bindings and keeps User separate from characters', async t => {
    const fixture = await identityFixture();
    t.after(() => fixture.database.close());
    const settings = { boundCharacters: [{ charId: 'char-a', prompt: 'character prompt' }] };
    assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects('A portrait of {{沈砚}}', settings)), [{ kind: 'char', id: 'char-a' }]);
    assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects('A portrait of {{user}} and {{沈砚}}', settings)), [
        { kind: 'char', id: 'char-a' }, { kind: 'user', id: 'uvu-local-user' }
    ]);
    assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects('A portrait mentioning 沈砚', settings)), []);
    assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects('scene', settings, [{ kind: 'char', id: 'not-bound' }])), []);
});

test('disabled profiles do not read reference assets and profiles remain independently isolated', async t => {
    const fixture = await identityFixture();
    t.after(() => fixture.database.close());
    await fixture.identity.ensureProfile('char', 'char-a');
    await fixture.identity.ensureProfile('user', 'uvu-local-user');
    let assetReads = 0;
    const originalBulkGet = fixture.database.workshopIdentityAssets.bulkGet.bind(fixture.database.workshopIdentityAssets);
    fixture.database.workshopIdentityAssets.bulkGet = (...args) => { assetReads++; return originalBulkGet(...args); };
    const plan = await fixture.identity.requestPlan('{{沈砚}} and {{user}}', { boundCharacters: [{ charId: 'char-a' }] });
    assert.deepEqual(toPlainObject(plan), []);
    assert.equal(assetReads, 0);
    const user = await fixture.identity.updateProfile('user', 'uvu-local-user', { enabled: true, anchorTraits: 'silver hair' });
    assert.equal(user.preference.strength, 0.68);
    assert.equal((await fixture.identity.getProfile('char', 'char-a')).enabled, false);
});

test('strength updates are clamped to the product cap', async t => {
    const fixture = await identityFixture();
    t.after(() => fixture.database.close());
    const profile = await fixture.identity.updateProfile('user', 'uvu-local-user', { preference: { strength: 1.2 } });
    assert.equal(profile.preference.strength, 0.88);
});

test('disabled lock keeps the legacy GPT generations request format', async () => {
    const requests = [];
    const window = generationFixture(async (url, options) => {
        requests.push({ url, options });
        return { ok: true, status: 200, headers: { get: () => 'application/json' } };
    });
    await window.executeImageGeneration({ provider: 'gpt', gptApiUrl: 'https://images.example/v1', gptApiKey: 'test-key',
        gptModel: 'dall-e-3', gptTestPrompt: 'portrait' });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://images.example/v1/images/generations');
    assert.equal(requests[0].options.headers['Content-Type'], 'application/json');
    assert.equal(JSON.parse(requests[0].options.body).response_format, 'b64_json');
});

test('GPT edits use multipart references and retry once through generations only when edits is unavailable', async () => {
    const requests = [];
    const plan = [{ subject: { kind: 'char', id: 'char-a' }, profile: { primaryAssetId: 'asset-a' },
        assets: [{ id: 'asset-a', blob: new Blob(['ref'], { type: 'image/webp' }) }], strength: 0.68, anchorTraits: 'black hair' }];
    const window = generationFixture(async (url, options) => {
        requests.push({ url, options });
        return requests.length === 1
            ? { ok: false, status: 404, text: async () => 'route not found' }
            : { ok: true, status: 200, headers: { get: () => 'application/json' } };
    }, plan);
    await window.executeImageGeneration({ provider: 'gpt', gptApiUrl: 'https://images.example/v1/images/generations?tenant=one',
        gptApiKey: 'test-key', gptModel: 'gpt-image-2', gptTestPrompt: 'portrait' });
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, 'https://images.example/v1/images/edits?tenant=one');
    assert.equal(requests[0].options.headers['Content-Type'], undefined);
    assert.equal(requests[0].options.body.getAll('image[]').length, 1);
    assert.equal(requests[1].url, 'https://images.example/v1/images/generations?tenant=one');
    assert.match(JSON.parse(requests[1].options.body).prompt, /black hair/);
});

test('NovelAI V4.5 uses one selected reference and removes conflicting Vibe fields', async () => {
    let request;
    const plan = [{ subject: { kind: 'char', id: 'char-a' }, profile: { primaryAssetId: 'asset-a' },
        assets: [{ id: 'asset-a', blob: new Blob(['reference'], { type: 'image/webp' }) }], strength: 0.68, anchorTraits: 'black hair' }];
    const window = generationFixture(async (url, options) => {
        request = { url, options };
        return { ok: true, status: 200, headers: { get: () => 'application/json' } };
    }, plan);
    await window.executeImageGeneration({ provider: 'novelai', novelaiApiUrl: 'https://novel.example/ai/generate-image',
        novelaiApiKey: 'test-key', novelaiModel: 'nai-diffusion-4-5-full', positivePrompt: 'scene', characterPrompt: '',
        negativePrompt: '', aspectRatio: '1:1', identityLock: { novelaiConflictPolicy: 'identity-first' },
        vibe: { enabled: true, activeImageId: 'vibe-a' }, vibeLibrary: [{ id: 'vibe-a', encoding: 'dmliZQ==' }] });
    const payload = JSON.parse(request.options.body);
    assert.equal(payload.parameters.director_reference_images.length, 1);
    assert.equal(payload.parameters.director_reference_strength_values[0], 0.68);
    assert.equal(payload.parameters.director_reference_secondary_strength_values[0], 0.50);
    assert.equal(payload.parameters.reference_image_multiple, undefined);
    assert.match(payload.input, /black hair/);
});

test('negative mentions, same-name characters and explicit no-person choices suppress reference lookup', async t => {
    const fixture = await identityFixture();
    t.after(() => fixture.database.close());
    const settings = { boundCharacters: [{ charId: 'char-a' }] };
    for (const prompt of ['不要出现 {{沈砚}}', 'landscape without {{沈砚}}', '示例：{{沈砚}}']) {
        assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects(prompt, settings)), []);
    }
    assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects('{{沈砚}}', settings, [])), []);
    fixture.window.db.characters.push({ id: 'char-b', realName: '沈砚' });
    settings.boundCharacters.push({ charId: 'char-b' });
    assert.deepEqual(toPlainObject(fixture.identity.resolveSubjects('{{沈砚}}', settings)), []);
});

function reference(kind, id, strength = 0.68) {
    return { subject: { kind, id }, profile: { primaryAssetId: id, revision: 2 }, strength,
        assets: [{ id, blob: new Blob([id], { type: 'image/png' }) }], anchorTraits: id + ' hair' };
}
const successResponse = () => ({ ok: true, status: 200, headers: { get: () => 'application/json' } });

test('GPT sends distinct ordered references and never retries an ambiguous or rejected edit', async () => {
    const plans = [reference('char', 'char-a'), reference('user', 'user-a')];
    const settings = { provider: 'gpt', gptApiUrl: 'https://images.example/v1', gptApiKey: 'test',
        gptModel: 'gpt-image-2', gptTestPrompt: 'two people' };
    for (const status of [400, 401, 403, 415, 429, 503]) {
        let count = 0;
        const window = generationFixture(async () => {
            count++;
            return { ok: false, status, text: async () => 'generic error' };
        }, plans);
        await assert.rejects(window.executeImageGeneration(settings), new RegExp(String(status)));
        assert.equal(count, 1);
    }
    const window = generationFixture(async (_, options) => {
        assert.deepEqual(await Promise.all(options.body.getAll('image[]').map(file => file.text())), ['char-a', 'user-a']);
        assert.match(options.body.get('prompt'), /参考图 1[^.]+Char/);
        assert.match(options.body.get('prompt'), /参考图 2[^.]+User/);
        assert.equal(options.body.has('input_fidelity'), false);
        return successResponse();
    }, plans);
    const { payload } = await window.executeImageGeneration(settings);
    assert.deepEqual(toPlainObject(payload.identitySummary.referenceOrder), ['char-a', 'user-a']);
});

test('NovelAI dual priority, Vibe preference and retry strength are scoped to each request', async () => {
    const settings = { provider: 'novelai', novelaiApiUrl: 'https://novel.example/ai/generate-image',
        novelaiApiKey: 'test', novelaiModel: 'nai-diffusion-4-5-full', positivePrompt: 'scene',
        identityLock: { dualStrategy: 'priority_user' },
        vibe: { enabled: true, activeImageId: 'vibe-a', refStrength: 0.7 }, vibeLibrary: [{ id: 'vibe-a', encoding: 'dmliZQ==' }] };
    const requests = [];
    const window = generationFixture(async (_, options) => {
        requests.push(JSON.parse(options.body));
        return successResponse();
    }, [reference('char', 'char-a'), reference('user', 'user-a', 0.8)]);
    const { payload } = await window.executeImageGeneration(settings, null, { regenerateAttempt: 1 });
    assert.equal(requests[0].parameters.director_reference_images[0], btoa('user-a'));
    assert.ok(Math.abs(requests[0].parameters.director_reference_strength_values[0] - 0.7) < 1e-6);
    assert.equal(payload.parameters.director_reference_images, undefined);
    assert.equal(payload.identitySummary.route, 'novelai-reference');
    await window.executeImageGeneration(settings);
    assert.equal(requests[1].parameters.director_reference_strength_values[0], 0.8);
    await window.executeImageGeneration({ ...settings, identityLock: { novelaiConflictPolicy: 'vibe-first' } });
    assert.equal(requests[2].parameters.director_reference_images, undefined);
    assert.equal(requests[2].parameters.reference_strength_multiple[0], 0.7);
    assert.match(requests[2].input, /char-a hair/);
    assert.match(requests[2].input, /user-a hair/);
});
