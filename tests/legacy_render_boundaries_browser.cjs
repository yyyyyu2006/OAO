const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, root } = require('./helpers/full_app_browser.cjs');

const fontPath = path.join(root, 'assets/fonts/Geist-Variable.woff2');
const remoteFont = 'https://fonts.example.test/Geist.woff2?name=O%27Brien';
const legacyFont = 'data:application/x-woff;base64,' + fs.readFileSync(fontPath).toString('base64');

async function groupPickers(page) {
    const result = await page.evaluate(async () => {
        const name = '温苡 "A" & <B C>';
        const avatar = '/assets/icons/otome.png';
        const memberId = 'member "A"&B';
        db.characters = [
            { id: 'already-in-group', remarkName: 'Existing', avatar },
            { id: 'character "B"&C', remarkName: name, avatar }
        ];
        const group = {
            id: 'group-fixture',
            members: [{ id: memberId, originalCharId: 'already-in-group', groupNickname: name, avatar }]
        };
        db.groups = [group];
        currentChatId = group.id;
        currentChatType = 'group';
        renderMemberSelectionList();
        renderGroupMembersInSettings(group);
        renderGroupRecipientSelectionList('选择收件人');
        renderInviteSelectionList();
        await Promise.all(Array.from(document.querySelectorAll(
            '#member-selection-list img, #group-members-list-container img, #group-recipient-selection-list img, #invite-member-selection-list img'
        ), img => img.decode()));
        const selected = [
            ['#member-selection-list li:last-child', db.characters[1].id],
            ['#group-recipient-selection-list li', memberId],
            ['#invite-member-selection-list li', db.characters[1].id]
        ].every(([selector, id]) => {
            const row = document.querySelector(selector);
            const label = row.querySelector('label');
            const input = row.querySelector('input');
            label.click();
            return input.checked && input.value === id && label.textContent === name &&
                row.querySelector('img').alt === name && row.querySelector('img').getAttribute('src') === avatar;
        });
        currentGroupAction = { type: 'transfer' };
        document.getElementById('confirm-group-recipient-btn').click();
        const settings = document.querySelector('#group-members-list-container .group-member');
        return {
            selected,
            recipient: currentGroupAction.recipients,
            transferOpened: document.getElementById('send-transfer-modal').classList.contains('visible'),
            settingsMatch: settings.dataset.id === memberId && settings.querySelector('span').textContent === name &&
                settings.querySelector('img').alt === name,
            inviteCount: document.querySelectorAll('#invite-member-selection-list input').length
        };
    });
    assert.deepEqual(result, {
        selected: true, recipient: ['member "A"&B'], transferOpened: true, settingsMatch: true, inviteCount: 1
    });
}

async function apiPresets(page) {
    const model = 'models/Pro & "Preview"';
    const result = await page.evaluate(async model => {
        db.apiPresets = [
            { id: 'normal', name: 'Normal', data: { model: 'normal-model' } },
            { id: 'exact', name: 'Exact', data: {
                model, provider: 'gemini', apiKey: 'fixture', apiUrl: 'https://api.example.test',
                temperatureEnabled: true, temperature: 0.6
            } },
            { id: 'missing', name: 'Missing', data: {} },
            { id: 'empty', name: 'Empty', data: { model: '' } }
        ];
        const select = document.getElementById('api-model');
        await applyApiPreset('Normal');
        const normal = select.value;
        await applyApiPreset('Exact');
        const options = Array.from(select.options, option => [option.value, option.textContent]);
        await applyApiPreset('Missing');
        const missing = select.value;
        document.getElementById('api-form').dispatchEvent(new Event('submit', { cancelable: true }));
        await runDataPersistence(async () => {});
        const { value } = await dexieDB.globalSettings.get('apiSettings');
        await applyApiPreset('Empty');
        return {
            normal, options, missing, empty: select.value,
            saved: [value.model, value.provider, value.temperatureEnabled, value.temperature]
        };
    }, model);
    assert.deepEqual(result, {
        normal: 'normal-model', options: [[model, model]], missing: model, empty: '',
        saved: [model, 'gemini', true, 0.6]
    });
}

async function fonts(page, context) {
    await context.route(remoteFont, route => route.fulfill({
        path: fontPath,
        contentType: 'font/woff2',
        headers: { 'Access-Control-Allow-Origin': '*' }
    }));
    const input = page.locator('#customize-font-url');
    const storedFont = value => page.waitForFunction(async value => {
        return (await dexieDB.globalSettings.get('fontUrl'))?.value === value;
    }, value);
    const applyInput = async value => {
        await input.evaluate((input, value) => {
            input.value = value;
            document.getElementById('apply-font-btn').click();
        }, value);
    };
    const reload = async () => {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        await page.evaluate(() => renderCustomizeForm());
    };
    const loadRemoteFace = async () => {
        assert.equal(await page.evaluate(async () => (await document.fonts.load('16px CustomGlobalFont')).length), 1);
    };

    await page.evaluate(async () => {
        db.fontUrl = 'Noto Sans SC';
        await saveData();
    });
    await reload();
    assert.equal(await input.inputValue(), 'Noto Sans SC');
    assert.match(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-family')), /^"Noto Sans SC",/);

    const punctuation = 'O\'Brien "Sans" \\ Regular';
    await page.evaluate(async value => {
        db.fontUrl = value;
        await saveData();
    }, punctuation);
    await reload();
    assert.equal(await input.inputValue(), punctuation);
    assert.equal(await page.evaluate(() => document.getElementById('global-font-style').sheet.cssRules.length), 1);

    await page.locator('#local-font-upload').setInputFiles(fontPath);
    await page.waitForFunction(() => db.fontUrl?.startsWith('CustomFont_') &&
        [...document.fonts].some(face => face.family === db.fontUrl && face.status === 'loaded'));
    const uploadedFamily = await page.evaluate(() => db.fontUrl);
    await storedFont(uploadedFamily);
    await reload();
    assert.equal(await input.inputValue(), '[本地字体] Geist-Variable');
    assert.equal(await page.evaluate(family => [...document.fonts].some(face =>
        face.family === family && face.status === 'loaded'), uploadedFamily), true);
    await applyInput('[本地字体] Geist-Variable');
    await storedFont(uploadedFamily);

    await page.evaluate(async family => {
        db.fontPresets.find(preset => preset.fontFamily === db.fontUrl).fontFamily = family;
        db.fontUrl = family;
        await saveData();
    }, 'Noto Sans SC');
    await reload();
    assert.equal(await input.inputValue(), '[本地字体] Geist-Variable');
    assert.equal(await page.evaluate(() => [...document.fonts].some(face =>
        face.family === 'Noto Sans SC' && face.status === 'loaded')), true);

    await applyInput(remoteFont);
    await storedFont(remoteFont);
    await loadRemoteFace();
    await reload();
    assert.equal(await input.inputValue(), remoteFont);
    await loadRemoteFace();
    await page.evaluate(() => {
        window.prompt = () => 'Remote fixture';
        document.getElementById('font-save-preset-btn').click();
    });
    await page.waitForFunction(async url => {
        const saved = (await dexieDB.globalSettings.get('fontPresets'))?.value;
        return saved?.some(preset => preset.name === 'Remote fixture' && preset.url === url);
    }, remoteFont);

    await page.evaluate(async value => {
        db.fontUrl = value;
        await saveData();
    }, legacyFont);
    await reload();
    assert.equal(await input.inputValue(), legacyFont);
    await loadRemoteFace();

    await page.evaluate(async () => {
        db.fontUrl = 'https://';
        await saveData();
    });
    await reload();
    assert.equal(await input.inputValue(), 'https://');
    assert.match(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-family')), /^-apple-system,/);
    assert.equal(await page.evaluate(() => isGlobalFontInput('https://invalid host/example.woff2')), false);
    await applyInput('https://invalid host/example.woff2');
    assert.equal(await page.evaluate(() => db.fontUrl), 'https://');
    await page.locator('#restore-font-btn').evaluate(button => button.click());
    await storedFont('');
    await reload();
    assert.equal(await input.inputValue(), '');
    await page.evaluate(() => {
        document.getElementById('font-preset-select').value = 'Remote fixture';
        document.getElementById('font-apply-preset-btn').click();
    });
    await storedFont(remoteFont);
    assert.equal(await input.inputValue(), remoteFont);
    await loadRemoteFace();
}

async function legacyFontAndHomePreset(page, context) {
    const relative = 'assets/fonts/legacy-font';
    const origin = new URL(page.url()).origin;
    const imported = new URL('/assets/fonts/preset-font.woff2', origin).href;
    await context.route(new URL(relative, origin).href, route => route.fulfill({ path: fontPath, contentType: 'font/woff2' }));
    await context.route(imported, route => route.fulfill({ path: fontPath, contentType: 'font/woff2' }));
    await page.evaluate(async value => {
        db.fontUrl = value;
        await saveData();
    }, relative);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
    await page.evaluate(() => renderCustomizeForm());
    const modal = page.locator('#font-settings-modal');
    const entry = page.locator('#customize-form .kkt-item').filter({ hasText: '自定义字体' });
    const verifyFont = async value => {
        await entry.evaluate(element => element.click());
        await modal.waitFor({ state: 'visible' });
        assert.equal(await modal.locator('#customize-font-url').inputValue(), value);
        const font = await page.evaluate(async () => ({
            stored: (await dexieDB.globalSettings.get('fontUrl')).value,
            loaded: (await document.fonts.load('16px CustomGlobalFont')).length
        }));
        assert.deepEqual(font, { stored: value, loaded: 1 });
        await modal.locator('.icon-btn-simple').evaluate(button => button.click());
    };

    await verifyFont(relative);
    assert.deepEqual(await page.evaluate(value => [
        isGlobalFontInput(value), isGlobalFontInput('assets/fonts/unsaved-font')
    ], relative), [true, false]);

    await page.evaluate(async fontUrl => {
        const preset = await HomePresets.createPreset('Font review', false);
        preset.settings.appearance = { fontUrl, fontSizeScale: 1, globalCss: '' };
        await HomePresets.applyPreset(preset);
    }, imported);
    await verifyFont(imported);
    await page.evaluate(() => HomePresets.undoPreset());
    await verifyFont(relative);
}

(async () => {
    const app = await fullApp();
    try {
        for (const check of [groupPickers, apiPresets, fonts, legacyFontAndHomePreset]) {
            const { page, context, errors } = await app.page();
            try {
                await check(page, context);
                assert.deepEqual(errors, []);
                console.log('PASS ' + check.name);
            } finally {
                await context.close();
            }
        }
    } finally {
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
