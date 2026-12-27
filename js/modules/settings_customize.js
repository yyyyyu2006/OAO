// --- 个性化与外观设置逻辑 ---

function setupWallpaperApp() {
    const e = document.getElementById('wallpaper-upload'), t = document.getElementById('wallpaper-preview');
    if (t) {
        t.style.backgroundImage = `url(${db.wallpaper})`;
        t.textContent = '';
    }
    if (e) {
        let wallpaperSelection = 0;
        e.addEventListener('change', async (event) => {
            const file = event.target.files[0];
            if (!file) return;
            const selection = ++wallpaperSelection;
            const settings = db;
            let wallpaper;
            try {
                wallpaper = await compressImage(file, {quality: 0.85, maxWidth: 1080, maxHeight: 1920});
            } catch (error) {
                if (selection === wallpaperSelection) showToast('壁纸压缩失败');
                return;
            }
            if (selection !== wallpaperSelection || settings !== db) return;
            if (!await saveLocalSettingsFields([{ target: settings, values: { wallpaper } }])) return;
            if (settings !== db || settings.wallpaper !== wallpaper) return;
            applyWallpaper(wallpaper);
            if (t) t.style.backgroundImage = `url(${wallpaper})`;
            showToast('壁纸已更新');
        });
    }
}

function setupCustomizeApp() {
    const customizeForm = document.getElementById('customize-form');
    
    document.body.addEventListener('click', async (e) => {
        const target = e.target;

        const header = target.closest('.collapsible-header');
        if (header) {
            const section = header.closest('.collapsible-section');
            if (section) {
                section.classList.toggle('open');
                return; 
            }
        }

        if (target.matches('.reset-icon-btn')) {
            const iconId = target.dataset.id;
            if (db.customIcons) {
                delete db.customIcons[iconId];
            }
            await saveData();
            renderCustomizeForm();
            setupHomeScreen();
            showToast('图标已重置');
        }

        if (target.matches('#apply-global-css-now-btn')) {
            const textarea = document.getElementById('global-beautification-css');
            const newCss = textarea.value;
            db.globalCss = newCss;
            applyGlobalCss(newCss);
            await saveData();
            showToast('全局样式已应用');
        }
        
        if (target.matches('#global-css-apply-btn')) {
            const select = document.getElementById('global-css-preset-select');
            const presetName = select.value;
            if (!presetName) return showToast('请选择一个预设');
            const preset = db.globalCssPresets.find(p => p.name === presetName);
            if (preset) {
                const textarea = document.getElementById('global-beautification-css');
                textarea.value = preset.css;
                db.globalCss = preset.css;
                applyGlobalCss(preset.css);
                saveData();
                showToast('全局CSS预设已应用');
            }
        }
        
        if (target.matches('#global-css-save-btn')) {
            const textarea = document.getElementById('global-beautification-css');
            const css = textarea.value.trim();
            if (!css) return showToast('CSS内容为空，无法保存');
            const name = prompt('请输入此预设的名称（同名将覆盖）:');
            if (!name) return;
            if (!db.globalCssPresets) db.globalCssPresets = [];
            const existingIndex = db.globalCssPresets.findIndex(p => p.name === name);
            if (existingIndex > -1) {
                db.globalCssPresets[existingIndex].css = css;
            } else {
                db.globalCssPresets.push({ name, css });
            }
            saveData();
            populateGlobalCssPresetSelect();
            showToast('全局CSS预设已保存');
        }
        
        if (target.matches('#global-css-manage-btn')) {
            openGlobalCssManageModal();
        }
        
        if (target.matches('#apply-font-btn')) {
            const fontUrl = document.getElementById('customize-font-url').value.trim();
            if (fontUrl.startsWith('[本地字体] ')) {
                const presetName = fontUrl.replace('[本地字体] ', '');
                applyFontPreset(presetName);
            } else {
                if (fontUrl && !isGlobalFontInput(fontUrl)) return showToast('请输入有效的字体地址');
                db.fontUrl = fontUrl;
                await saveData();
                applyGlobalFont(fontUrl, false);
                showToast('新字体已应用！');
            }
        }
        
        if (target.matches('#restore-font-btn')) {
            document.getElementById('customize-font-url').value = '';
            db.fontUrl = '';
            await saveData();
            applyGlobalFont('', false);
            showToast('已恢复默认字体！');
        }

        if (target.matches('#font-apply-preset-btn')) {
            const select = document.getElementById('font-preset-select');
            const presetName = select.value;
            if (!presetName) return showToast('请选择一个预设');
            applyFontPreset(presetName);
        }
        
        if (target.matches('#font-save-preset-btn')) {
            saveCurrentFontAsPreset();
        }
        
        if (target.matches('#font-manage-presets-btn')) {
            openFontManageModal();
        }

        if (target.matches('#sound-apply-preset-btn')) {
            const select = document.getElementById('sound-preset-select');
            const presetName = select.value;
            if (!presetName) return showToast('请选择一个预设');
            applySoundPreset(presetName);
        }
        
        if (target.matches('#sound-save-preset-btn')) {
            saveCurrentSoundAsPreset();
        }
        
        if (target.matches('#sound-manage-presets-btn')) {
            openSoundManageModal();
        }

        if (target.matches('#test-send-sound-btn')) {
            const url = document.getElementById('global-send-sound-url').value;
            if (url) {
                try {
                    const audio = new Audio(url);
                    audio.play().catch(e => showToast('播放失败: ' + e.message));
                } catch (e) {
                    showToast('无效的音频地址');
                }
            } else {
                showToast('未设置提示音');
            }
        }
        if (target.matches('#reset-send-sound-btn')) {
            document.getElementById('global-send-sound-url').value = '';
            db.globalSendSound = '';
            saveData();
            showToast('已重置');
        }
        if (target.matches('#test-receive-sound-btn')) {
            const url = document.getElementById('global-receive-sound-url').value;
            if (url) {
                try {
                    const audio = new Audio(url);
                    audio.play().catch(e => showToast('播放失败: ' + e.message));
                } catch (e) {
                    showToast('无效的音频地址');
                }
            } else {
                showToast('未设置提示音');
            }
        }
        if (target.matches('#reset-receive-sound-btn')) {
            document.getElementById('global-receive-sound-url').value = '';
            db.globalReceiveSound = '';
            saveData();
            showToast('已重置');
        }
    });

    document.body.addEventListener('input', async (e) => {
        const target = e.target;

        if (target.dataset.iconId) { 
            const iconId = target.dataset.iconId;
            const newUrl = target.value.trim();
            const previewImg = document.getElementById(`icon-preview-${iconId}`);
            if (newUrl) {
                if (!db.customIcons) db.customIcons = {};
                db.customIcons[iconId] = newUrl;
                if(previewImg) previewImg.src = newUrl;
            }
            await saveData();
            setupHomeScreen();
        } 
        else if (target.dataset.widgetPart) {
            const part = target.dataset.widgetPart;
            const prop = target.dataset.widgetProp;
            const newValue = target.value.trim();

            if (prop) { 
                db.homeWidgetSettings[part][prop] = newValue;
            } else { 
                db.homeWidgetSettings[part] = newValue;
            }
            await saveData();
            setupHomeScreen();
        }
    });

    document.body.addEventListener('change', async (e) => {
        if (e.target.id === 'local-font-upload') {
            const file = e.target.files[0];
            if (!file) return;
            
            const validTypes = ['font/ttf', 'font/woff', 'font/woff2', 'font/otf'];
            const validExtensions = ['.ttf', '.woff', '.woff2', '.otf'];
            const fileExt = file.name.substring(file.name.lastIndexOf('.')).toLowerCase();
            
            if (!validTypes.includes(file.type) && !validExtensions.includes(fileExt)) {
                showToast('不支持的字体格式，请上传 ttf, woff, woff2 或 otf 文件');
                e.target.value = '';
                return;
            }

            try {
                showToast('正在处理字体文件...');
                const presetId = 'font_' + Date.now();
                const fontFamily = 'CustomFont_' + Date.now();
                
                await dexieDB.customFonts.put({
                    id: presetId,
                    file: file,
                    timestamp: Date.now()
                });

                const presetName = file.name.substring(0, file.name.lastIndexOf('.'));
                const newPreset = {
                    id: presetId,
                    name: presetName,
                    isCustom: true,
                    fontFamily: fontFamily
                };

                const presets = _getFontPresets();
                presets.push(newPreset);
                _saveFontPresets(presets);
                
                await injectCustomFont(newPreset);
                populateFontPresetSelect();
                
                const select = document.getElementById('font-preset-select');
                if (select) {
                    select.value = presetName;
                    await applyFontPreset(presetName);
                }
                
                showToast('本地字体已上传并应用');
            } catch (error) {
                console.error('字体上传失败:', error);
                showToast('字体上传失败，请重试');
            } finally {
                e.target.value = '';
            }
        }

        if (e.target.matches('.icon-upload-input')) {
            const file = e.target.files[0];
            if (!file) return;
            const iconId = e.target.dataset.iconId;
            
            try {
                showToast('正在处理图片...');
                const compressedUrl = await compressImage(file, { quality: 0.8, maxWidth: 200, maxHeight: 200 });
                
                if (!db.customIcons) db.customIcons = {};
                db.customIcons[iconId] = compressedUrl;
                
                const previewImg = document.getElementById(`icon-preview-${iconId}`);
                const urlInput = document.querySelector(`input[data-icon-id="${iconId}"][type="url"]`);
                
                if (previewImg) previewImg.src = compressedUrl;
                if (urlInput) urlInput.value = compressedUrl;
                
                await saveData();
                setupHomeScreen();
                showToast('图标已更新');
            } catch (error) {
                console.error('图标上传失败', error);
                showToast('图片处理失败，请重试');
            } finally {
                e.target.value = null;
            }
        }

        if (e.target.id === 'global-send-sound-url') {
            db.globalSendSound = e.target.value.trim();
            saveData();
        }
        if (e.target.id === 'global-receive-sound-url') {
            db.globalReceiveSound = e.target.value.trim();
            saveData();
        }
        if (e.target.id === 'multi-msg-sound-switch') {
            db.multiMsgSoundEnabled = e.target.checked;
            saveData();
        }
        if (e.target.id === 'global-send-sound-upload' || e.target.id === 'global-receive-sound-upload') {
            const file = e.target.files[0];
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) {
                showToast('文件过大，请限制在 2MB 以内');
                e.target.value = null;
                return;
            }
            const reader = new FileReader();
            reader.onload = async (evt) => {
                const base64 = evt.target.result;
                if (e.target.id === 'global-send-sound-upload') {
                    db.globalSendSound = base64;
                    document.getElementById('global-send-sound-url').value = base64;
                } else {
                    db.globalReceiveSound = base64;
                    document.getElementById('global-receive-sound-url').value = base64;
                }
                await saveData();
                showToast('提示音已上传');
            };
            reader.readAsDataURL(file);
            e.target.value = null;
        }
    });
}

function renderCustomizeForm() {
    const customizeForm = document.getElementById('customize-form');
    customizeForm.innerHTML = ''; 
    
    const container = document.createElement('div');
    container.className = 'kkt-settings-container';
    
    const iconOrder = [
        'chat-list-screen', 'api-settings-screen', 'wallpaper-screen',
        'world-book-screen', 'customize-screen', 'tutorial-screen',
        'day-mode-btn', 'night-mode-btn', 'forum-screen', 'music-screen', 'console-screen', 'pomodoro-screen', 'storage-analysis-screen', 'widget-market-screen', 'reader-bookshelf-screen', 'placeholder-app', 'uvu-music-screen', 'uvu-minesweeper-screen', 'uvu-otome-screen', 'oao-offline-screen'
    ];

    let iconsContentHTML = '';
    iconOrder.forEach(id => {
        if (!defaultIcons[id]) return;
        const { name, url } = defaultIcons[id];
        const currentIcon = (db.customIcons && db.customIcons[id]) || url;
        iconsContentHTML += `
        <div class="kkt-item">
            <div class="kkt-item-label">
                <img src="${currentIcon}" alt="${name}" class="kkt-small-avatar" id="icon-preview-${id}">
                <span>${name || '模式切换'}</span>
            </div>
            <div class="kkt-item-control">
                <input type="url" placeholder="URL" value="${(db.customIcons && db.customIcons[id]) || ''}" data-icon-id="${id}" aria-label="${name || '应用'}图标链接">
                <input type="file" id="upload-icon-${id}" data-icon-id="${id}" accept="image/*" class="oao-file-control icon-upload-input">
                <label for="upload-icon-${id}" class="btn btn-small btn-neutral" aria-label="上传${name || '应用'}图标"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg></label>
                <button type="button" class="reset-icon-btn btn btn-small" data-id="${id}" aria-label="还原${name || '应用'}图标"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v6h6m-5-1a9 9 0 1 1 1 9"/></svg></button>
            </div>
        </div>`;
    });

    const appearanceSection = `
    <div class="kkt-group-title">界面与外观</div>
    <div class="kkt-group">
        <!-- 字体大小 -->
        <div class="kkt-item oao-field-stack">
            <div class="oao-field-heading">
                <div class="kkt-item-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 4 4 20 4 20 7"></polyline><line x1="9" y1="20" x2="15" y2="20"></line><line x1="12" y1="4" x2="12" y2="20"></line></svg>
                </div>
                <div class="kkt-item-content">
                    <div class="kkt-item-title" id="font-size-label">全局字体大小</div>
                    <div class="kkt-item-subtitle" id="customize-size-info" hidden>范围 0.8 到 1.5 倍</div>
                </div>
                <span id="font-size-value" class="oao-value">${(db.fontSizeScale || 1.0).toFixed(1)}x</span>
            </div>
            <input type="range" id="font-size-slider" aria-labelledby="font-size-label" aria-describedby="customize-size-info" min="0.8" max="1.5" step="0.1" value="${db.fontSizeScale || 1.0}">
        </div>

        <!-- 字体设置 -->
        <div role="button" tabindex="0" data-oao-key class="kkt-item" aria-describedby="customize-font-info" onclick="document.getElementById('font-settings-modal').classList.add('visible')">
            <div class="kkt-item-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>
            </div>
            <div class="kkt-item-content">
                <div class="kkt-item-title">自定义字体</div>
                <div class="kkt-item-subtitle" id="customize-font-info" hidden>可上传本地字体或填写字体链接</div>
            </div>
            <span class="kkt-arrow" aria-hidden="true">›</span>
        </div>

        <!-- 全局CSS -->
        <div role="button" tabindex="0" data-oao-key class="kkt-item" aria-describedby="customize-css-info" onclick="document.getElementById('global-css-modal').classList.add('visible')">
            <div class="kkt-item-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path><path d="M2 2l7.586 7.586"></path><circle cx="11" cy="11" r="2"></circle></svg>
            </div>
            <div class="kkt-item-content">
                <div class="kkt-item-title">全局 CSS 美化</div>
                <div class="kkt-item-subtitle" id="customize-css-info" hidden>对整个应用生效</div>
            </div>
            <span class="kkt-arrow" aria-hidden="true">›</span>
        </div>
    </div>
    `;

    const soundSectionHTML = `
    <div class="kkt-group-title">声音与振动</div>
    <div class="kkt-group">
        <div role="button" tabindex="0" data-oao-key class="kkt-item" aria-describedby="customize-sound-info" onclick="document.getElementById('sound-settings-modal').classList.add('visible')">
            <div class="kkt-item-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
            </div>
            <div class="kkt-item-content">
                <div class="kkt-item-title">消息提示音</div>
                <div class="kkt-item-subtitle" id="customize-sound-info" hidden>设置发送与接收消息时的声音</div>
            </div>
            <span class="kkt-arrow" aria-hidden="true">›</span>
        </div>
    </div>
    `;

    const iconsSectionHTML = `
    <div class="kkt-group-title">个性化</div>
    <div class="kkt-group">
        <div role="button" tabindex="0" data-oao-key class="kkt-item" aria-describedby="customize-icon-info" onclick="document.getElementById('icon-settings-modal').classList.add('visible')">
            <div class="kkt-item-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>
            </div>
            <div class="kkt-item-content">
                <div class="kkt-item-title">自定义图标</div>
                <div class="kkt-item-subtitle" id="customize-icon-info" hidden>更换桌面的应用图标</div>
            </div>
            <span class="kkt-arrow" aria-hidden="true">›</span>
        </div>
    </div>
    `;

    container.innerHTML = appearanceSection + soundSectionHTML + iconsSectionHTML;
    customizeForm.appendChild(container);
    document.dispatchEvent(new Event('uvu-customize-rendered'));

    // 注入模态框 HTML 到 body (如果不存在)
    if (!document.getElementById('font-settings-modal')) {
        const modalsHTML = `
        <!-- 字体设置模态框 -->
        <div id="font-settings-modal" class="modal-overlay">
            <div class="modal-window" style="max-height: 80vh; overflow-y: auto;">
                <div class="oao-dialog-head">
                    <h3>自定义字体</h3>
                    <button type="button" class="icon-btn-simple" aria-label="关闭" onclick="document.getElementById('font-settings-modal').classList.remove('visible')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
                </div>
                <div class="form-group">
                    <input type="text" id="customize-font-url" aria-label="字体链接" placeholder="例如：https://example.com/font.woff2">
                </div>
                <div class="form-group">
                    <input type="file" id="local-font-upload" accept=".ttf,.woff,.woff2,.otf" class="oao-file-control">
                    <label for="local-font-upload" class="btn btn-secondary"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>上传本地字体</label>
                </div>
                <div class="oao-preset-tools">
                    <div class="oao-field-actions">
                        <label for="font-preset-select">预设库</label>
                        <select id="font-preset-select"><option value="">— 选择 —</option></select>
                    </div>
                    <div class="oao-actions oao-actions-three">
                        <button type="button" id="font-apply-preset-btn" class="btn btn-small btn-primary">应用</button>
                        <button type="button" id="font-save-preset-btn" class="btn btn-small">保存</button>
                        <button type="button" id="font-manage-presets-btn" class="btn btn-small">管理</button>
                    </div>
                </div>
                <div class="oao-actions">
                    <button type="button" id="restore-font-btn" class="btn btn-neutral btn-small">恢复默认</button>
                    <button type="button" id="apply-font-btn" class="btn btn-primary btn-small">直接应用</button>
                </div>
            </div>
        </div>

        <!-- 全局CSS模态框 -->
        <div id="global-css-modal" class="modal-overlay">
            <div class="modal-window" style="max-height: 80vh; overflow-y: auto;">
                <div class="oao-dialog-head">
                    <h3>全局 CSS 美化</h3>
                    <button type="button" class="icon-btn-simple" aria-label="关闭" onclick="document.getElementById('global-css-modal').classList.remove('visible')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
                </div>
                <div class="form-group global-css-editor-group">
                    <div class="oao-field-heading">
                        <label for="global-beautification-css">CSS 代码</label>
                        <button type="button" id="apply-global-css-now-btn" class="btn btn-primary btn-small">立即应用</button>
                    </div>
                    <textarea id="global-beautification-css" class="form-group" rows="8" spellcheck="false" placeholder="在此输入 CSS 代码。样式错乱时，在同一处空白快速点 5 下可打开救援面板。"></textarea>
                    <div class="global-css-document-tools">
                        <button type="button" id="global-css-document-import" class="btn btn-small" title="导入 DOCX 或 TXT">导入</button>
                        <button type="button" id="global-css-document-export" class="btn btn-small" aria-expanded="false">导出</button>
                        <div class="global-css-export-menu" id="global-css-export-menu" hidden>
                            <button type="button" id="global-css-document-export-txt" class="btn btn-small">导出 TXT</button>
                            <button type="button" id="global-css-document-export-docx" class="btn btn-small">导出 DOCX</button>
                        </div>
                        <input type="file" id="global-css-document-input" accept=".docx,.txt" hidden>
                    </div>
                </div>
                <div class="oao-preset-tools">
                    <div class="oao-field-actions">
                        <label for="global-css-preset-select">预设库</label>
                        <select id="global-css-preset-select"><option value="">— 选择 —</option></select>
                    </div>
                    <div class="oao-actions oao-actions-three">
                        <button type="button" id="global-css-apply-btn" class="btn btn-small btn-primary">应用</button>
                        <button type="button" id="global-css-save-btn" class="btn btn-small">保存</button>
                        <button type="button" id="global-css-manage-btn" class="btn btn-small">管理</button>
                    </div>
                </div>
            </div>
        </div>

        <!-- 提示音设置模态框 -->
        <div id="sound-settings-modal" class="modal-overlay">
            <div class="modal-window" style="max-height: 80vh; overflow-y: auto;">
                <div class="oao-dialog-head">
                    <h3>消息提示音</h3>
                    <button type="button" class="icon-btn-simple" aria-label="关闭" onclick="document.getElementById('sound-settings-modal').classList.remove('visible')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
                </div>
                <div class="form-group">
                    <label for="global-send-sound-url">开始生成提示音</label>
                    <div class="oao-field-actions">
                        <input type="url" id="global-send-sound-url" placeholder="音频URL" value="${db.globalSendSound || ''}">
                        <input type="file" id="global-send-sound-upload" accept="audio/*" class="oao-file-control">
                        <label for="global-send-sound-upload" class="btn btn-secondary btn-small" aria-label="上传开始生成提示音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg></label>
                        <button type="button" id="test-send-sound-btn" class="btn btn-primary btn-small" aria-label="试听开始生成提示音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4v16l13-8z"/></svg></button>
                        <button type="button" id="reset-send-sound-btn" class="btn btn-danger btn-small" aria-label="重置开始生成提示音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v6h6m-5-1a9 9 0 1 1 1 9"/></svg></button>
                    </div>
                </div>
                <div class="form-group">
                    <label for="global-receive-sound-url">收到回复提示音</label>
                    <div class="oao-field-actions">
                        <input type="url" id="global-receive-sound-url" placeholder="音频URL" value="${db.globalReceiveSound || ''}">
                        <input type="file" id="global-receive-sound-upload" accept="audio/*" class="oao-file-control">
                        <label for="global-receive-sound-upload" class="btn btn-secondary btn-small" aria-label="上传收到回复提示音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg></label>
                        <button type="button" id="test-receive-sound-btn" class="btn btn-primary btn-small" aria-label="试听收到回复提示音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4v16l13-8z"/></svg></button>
                        <button type="button" id="reset-receive-sound-btn" class="btn btn-danger btn-small" aria-label="重置收到回复提示音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v6h6m-5-1a9 9 0 1 1 1 9"/></svg></button>
                    </div>
                </div>
                
                <div class="kkt-item">
                    <label for="multi-msg-sound-switch">连续回复时逐条提示</label>
                    <label class="kkt-switch">
                        <input type="checkbox" id="multi-msg-sound-switch" ${db.multiMsgSoundEnabled ? 'checked' : ''}>
                        <span class="kkt-slider"></span>
                    </label>
                </div>


                <div class="oao-preset-tools">
                    <div class="oao-field-actions">
                        <label for="sound-preset-select">预设库</label>
                        <select id="sound-preset-select"><option value="">— 选择 —</option></select>
                    </div>
                    <div class="oao-actions oao-actions-three">
                        <button type="button" id="sound-apply-preset-btn" class="btn btn-small btn-primary">应用</button>
                        <button type="button" id="sound-save-preset-btn" class="btn btn-small">保存</button>
                        <button type="button" id="sound-manage-presets-btn" class="btn btn-small">管理</button>
                    </div>
                </div>
            </div>
        </div>

        <!-- 自定义图标模态框 -->
        <div id="icon-settings-modal" class="modal-overlay">
            <div class="modal-window" style="max-height: 80vh; overflow-y: auto;">
                <div class="oao-dialog-head">
                    <h3>自定义图标</h3>
                    <button type="button" class="icon-btn-simple" aria-label="关闭" onclick="document.getElementById('icon-settings-modal').classList.remove('visible')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
                </div>
                <div class="oao-icon-list">
                    ${iconsContentHTML}
                </div>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalsHTML);
    } else {
        // 更新模态框内容
        document.getElementById('icon-settings-modal').querySelector('.modal-window > div:last-child').innerHTML = iconsContentHTML;
        const globalCssTextarea = document.getElementById('global-beautification-css');
        if (globalCssTextarea) {
            globalCssTextarea.value = db.globalCss || '';
        }
    }

    const localFont = _getFontPresets().find(preset => preset?.isCustom && preset.fontFamily === db.fontUrl);
    document.getElementById('customize-font-url').value = localFont ? '[本地字体] ' + localFont.name : (db.fontUrl || '');
    populateGlobalCssPresetSelect();
    populateFontPresetSelect();
    populateSoundPresetSelect();

    const fontSizeSlider = document.getElementById('font-size-slider');
    const fontSizeValue = document.getElementById('font-size-value');
    if (fontSizeSlider) {
        fontSizeSlider.addEventListener('input', (e) => {
            const scale = parseFloat(e.target.value);
            fontSizeValue.textContent = `${scale.toFixed(1)}x`;
            applyFontSize(scale);
        });
        fontSizeSlider.addEventListener('change', async (e) => {
            const scale = parseFloat(e.target.value);
            db.fontSizeScale = scale;
            await saveData();
            showToast('字体大小已保存');
        });
    }

    const globalCssTextarea = document.getElementById('global-beautification-css');
    if (globalCssTextarea) {
        globalCssTextarea.value = db.globalCss || '';
    }
    if (window.GlobalCssIO) window.GlobalCssIO.setup();
}
