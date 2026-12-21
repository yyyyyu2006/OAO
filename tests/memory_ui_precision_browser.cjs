const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 844 } });
        const output = path.join(os.tmpdir(), 'oao-memory-ui-precision');
        await page.evaluate(async () => {
            const chat = { id: 'memory-ui-fixture', realName: '测试角色', activeArchiveId: 'archive-a', history: [],
                worldBookIds: [], autoMemorySettings: { apiSource: 'memory' }, memoryJournals: [{ id: 'manual-a', title: '雨停后去旧书店取回之前寄存的那本摄影集',
                    content: '两人决定本周六下午一起去旧书店，并确认保留原来的预约。', source: 'manual', createdAt: Date.now() }] };
            db.characters = [chat]; await saveData(); openChatRoom(chat.id, 'private'); openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        const library = page.locator('.memory-library'), panel = library.locator('> .feature-dialog-card');
        const shape = async width => {
            await page.setViewportSize({ width, height: 844 });
            const result = await panel.evaluate(el => {
                const rect = el.getBoundingClientRect();
                const segment = el.querySelector('.memory-library-sources');
                const tabs = [...el.querySelectorAll('.draft-memory-nav > button')].map(button => ({
                    label: button.textContent.trim(), height: button.getBoundingClientRect().height, icon: !!button.querySelector('svg')
                }));
                const add = el.querySelector('.mono-page-footer > [data-action=add]').getBoundingClientRect();
                return { bounds: { left: rect.left, right: rect.right }, overflow: el.scrollWidth > el.clientWidth,
                    sourceWrap: getComputedStyle(segment).flexWrap, sourceCount: segment.children.length,
                    tabs, add: { width: add.width, height: add.height } };
            });
            assert.ok(result.bounds.left >= 0 && result.bounds.right <= width + 1, JSON.stringify(result));
            assert.equal(result.overflow, false, JSON.stringify(result));
            assert.equal(result.sourceWrap, 'nowrap'); assert.equal(result.sourceCount, 5);
            assert.ok(result.tabs.length === 3 && result.tabs.every(tab => tab.height === 36 && !tab.icon), JSON.stringify(result.tabs));
            assert.equal(result.add.width, 44); assert.equal(result.add.height, 44);
            return result;
        };
        for (const width of [360, 375]) {
            await shape(width);
            await page.screenshot({ path: path.join(output, `memory-${width}.png`) });
        }
        const tools = library.locator('.memory-library-tools');
        const toolSizes = await tools.evaluate(el => [...el.querySelectorAll('.memory-filter-trigger, [data-action=select]')].map(button => {
            const rect = button.getBoundingClientRect();
            const parentRect = el.getBoundingClientRect();
            return { height: rect.height, offsetTop: Math.round(rect.top - parentRect.top), iconWidth: button.querySelector('svg')?.getBoundingClientRect().width };
        }));
        assert.deepEqual(toolSizes, [{ height: 32, offsetTop: -2, iconWidth: 14 }, { height: 32, offsetTop: -2, iconWidth: 14 }]);
        await tools.locator('summary.memory-filter-trigger').click();
        await library.locator('.memory-library-filters select[aria-label="索引状态"]').selectOption('valid');
        assert.equal(await tools.locator('.memory-filter-count').textContent(), '1');
        await tools.getByRole('button', { name: '多选', exact: true }).click();
        assert.equal(await tools.getByRole('button', { name: '完成', exact: true }).getAttribute('aria-pressed'), 'true');
        await tools.getByRole('button', { name: '完成', exact: true }).click();
        await library.locator('.memory-library-filters select[aria-label="索引状态"]').selectOption('');
        await library.getByRole('button', { name: '检索', exact: true }).click();
        await library.getByText('查看完整诊断', { exact: true }).click();
        await library.getByRole('button', { name: '复制报告', exact: true }).click();
        await library.getByRole('button', { name: '设置', exact: true }).click();
        const settings = library.locator('.memory-library-tuning');
        await settings.locator(':scope > summary').click();
        await settings.getByRole('switch', { name: '启用每轮建库限额' }).uncheck();
        assert.equal(await settings.locator('.memory-field-pair').evaluate(el => getComputedStyle(el).opacity), '0.7');
        await settings.getByRole('button', { name: '保存设置', exact: true }).click();
        assert.equal(await page.evaluate(() => db.characters[0].autoMemorySettings.vectorIndexBudgetEnabled), false);
        const fields = await settings.locator('.memory-settings-save').evaluate(el => {
            const r = el.getBoundingClientRect();
            return { width: r.width, height: r.height, writingMode: getComputedStyle(el).writingMode, icon: !!el.querySelector('svg') };
        });
        assert.ok(fields.width > 250 && fields.height === 42 && fields.writingMode === 'horizontal-tb' && !fields.icon, JSON.stringify(fields));
        await library.locator('[data-action="close"]').click();
        await page.evaluate(() => openMemoryDecaySettings());
        const decay = page.locator('.memory-decay-overlay');
        const buttons = await decay.locator('.memory-decay-header-actions button').evaluateAll(rows => rows.map(el => ({
            label: el.getAttribute('aria-label'), width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height,
            circle: getComputedStyle(el).borderRadius, icon: el.querySelector('svg')?.getAttribute('viewBox'),
            stroke: getComputedStyle(el.querySelector('svg')).strokeWidth
        })));
        assert.deepEqual(buttons.map(item => [item.label, item.width, item.height]), [['关闭', 32, 32], ['使用说明', 32, 32]]);
        assert.ok(buttons.every(item => item.circle === '50%' && item.icon === '0 0 24 24' && item.stroke === '1.75px'), JSON.stringify(buttons));
        await decay.getByRole('button', { name: '使用说明' }).click();
        const close = page.locator('.memory-decay-help-dialog [data-action=close]');
        await close.waitFor({ state: 'visible' }); assert.equal(await close.locator('svg').count(), 1);
        await close.click(); await decay.getByRole('button', { name: '取消', exact: true }).click();
        assert.deepEqual(errors, []);
        console.log('PASS approved memory UI at 360/375px, filters, multi-select, diagnostics, settings and decay dialogs.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
