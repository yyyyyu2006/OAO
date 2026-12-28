// --- 角色相册管理模块 (js/modules/gallery.js) ---

function parseGalleryLine(line) {
    const text = line.trim();
    if (text.startsWith('[')) {
        try {
            const pair = JSON.parse(text);
            if (Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')) return pair;
        } catch { /* Legacy names may begin with a bracket. */ }
    }
    const boundary = text.search(/[:：]\s*(?:https?:\/\/|data:image\/|blob:)/i);
    const split = boundary >= 0 ? boundary : text.search(/[:：]/);
    if (boundary < 0 && split >= 0 && /[:：]/.test(text.slice(split + 1))) return [];
    return split < 0 ? [] : [text.slice(0, split).trim(), text.slice(split + 1).trim()];
}

let galleryEditor = null;
function beginGalleryEditor(item = null) {
    galleryEditor = { target: captureChatSendTarget(), item, revision: 0 };
    const upload = document.getElementById('gallery-item-upload');
    if (upload) upload.value = '';
}

function setupGalleryManagement() {
    const galleryModal = document.getElementById('char-gallery-modal');
    const closeGalleryBtn = document.getElementById('close-gallery-modal-btn');
    
    // 顶部工具栏按钮
    const addGalleryBtn = document.getElementById('add-gallery-item-btn');
    const batchAddBtn = document.getElementById('batch-add-gallery-btn');
    const exportGalleryBtn = document.getElementById('export-gallery-btn');
    const savePresetBtn = document.getElementById('save-gallery-preset-btn');
    const loadPresetBtn = document.getElementById('load-gallery-preset-btn');
    
    // 单个添加/编辑模态框
    const itemModal = document.getElementById('gallery-item-modal');
    const itemForm = document.getElementById('gallery-item-form');
    const cancelItemBtn = document.getElementById('cancel-gallery-item-btn');
    
    // 批量添加模态框
    const batchModal = document.getElementById('batch-gallery-modal');
    const batchTextarea = document.getElementById('batch-gallery-textarea');
    const confirmBatchBtn = document.getElementById('confirm-batch-gallery-btn');
    const cancelBatchBtn = document.getElementById('cancel-batch-gallery-btn');
    const importGalleryFileBtn = document.getElementById('import-gallery-file-btn');
    const batchGalleryFileInput = document.getElementById('batch-gallery-file-input');

    // 预设相关模态框
    const presetsModal = document.getElementById('gallery-presets-modal');
    const closePresetsBtn = document.getElementById('close-gallery-presets-modal');
    const savePresetModal = document.getElementById('save-gallery-preset-modal');
    const confirmSavePresetBtn = document.getElementById('confirm-save-gallery-preset-btn');
    const cancelSavePresetBtn = document.getElementById('cancel-save-gallery-preset-btn');
    const presetNameInput = document.getElementById('gallery-preset-name-input');

    // 暴露给全局的打开函数
    window.openGalleryManager = () => {
        if (typeof currentChatType !== 'undefined' && currentChatType !== 'private') {
            return showToast('仅支持私聊角色');
        }
        
        const char = db.characters.find(c => c.id === currentChatId);
        if (!char) return;
        
        renderGalleryList(char);
        galleryModal.classList.add('visible');
    };

    if (closeGalleryBtn) closeGalleryBtn.addEventListener('click', () => galleryModal.classList.remove('visible'));

    // 单个添加
    if (addGalleryBtn) addGalleryBtn.addEventListener('click', () => {
        beginGalleryEditor();
        document.getElementById('gallery-item-id').value = '';
        document.getElementById('gallery-item-modal-title').textContent = '添加图片';
        document.getElementById('gallery-item-name').value = '';
        document.getElementById('gallery-item-url').value = '';
        const preview = document.getElementById('gallery-item-preview');
        preview.innerHTML = '预览';
        preview.style.backgroundImage = 'none';
        itemModal.classList.add('visible');
    });

    if (cancelItemBtn) cancelItemBtn.addEventListener('click', () => {
        galleryEditor = null;
        itemModal.classList.remove('visible');
    });

    // 图片上传预览
    const uploadInput = document.getElementById('gallery-item-upload');
    if (uploadInput) {
        uploadInput.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            const editor = galleryEditor;
            if (file && editor) {
                const revision = ++editor.revision;
                const current = () => galleryEditor === editor && editor.revision === revision &&
                    itemModal.classList.contains('visible') && isChatTargetVisible(editor.target);
                try {
                    const compressedUrl = await compressImage(file, { quality: 0.8, maxWidth: 1024, maxHeight: 1024 });
                    if (!current()) return;
                    document.getElementById('gallery-item-url').value = compressedUrl;
                    const preview = document.getElementById('gallery-item-preview');
                    preview.style.backgroundImage = `url(${compressedUrl})`;
                    preview.textContent = '';
                } catch (err) {
                    if (!current()) return;
                    showToast('图片处理失败');
                    console.error(err);
                }
            }
        });
    }

    const urlInput = document.getElementById('gallery-item-url');
    if (urlInput) {
        urlInput.addEventListener('input', (e) => {
            if (galleryEditor) galleryEditor.revision++;
            const url = e.target.value;
            const preview = document.getElementById('gallery-item-preview');
            if (url) {
                preview.style.backgroundImage = `url(${url})`;
                preview.textContent = '';
            } else {
                preview.style.backgroundImage = 'none';
                preview.textContent = '预览';
            }
        });
    }

    if (itemForm) {
        itemForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const editor = galleryEditor;
            if (!editor || !isChatTargetVisible(editor.target)) return showToast('请在当前存档重新打开相册');
            const char = editor.target.chat;
            const id = document.getElementById('gallery-item-id').value;
            const name = document.getElementById('gallery-item-name').value.trim();
            const url = document.getElementById('gallery-item-url').value.trim();
            
            if (!name || !url) return showToast('请填写完整信息');
            
            // 检查重名 (编辑模式下排除自己)
            const gallery = [...(char.gallery || [])];
            if ((editor.item?.id || '') !== id || (editor.item && !gallery.includes(editor.item))) {
                return showToast('图片已变化，请重新打开相册');
            }
            const exists = gallery.some(p => p.name === name && p.id !== id);
            if (exists) return showToast('图片名称已存在，请更换');

            if (editor.item) {
                gallery[gallery.indexOf(editor.item)] = { ...editor.item, name, url };
            } else {
                gallery.push({
                    id: `pic_${Date.now()}`,
                    name,
                    url
                });
            }
            
            if (!await saveLocalSettingsFields([{ target: char, values: { gallery } }])) return;
            if (galleryEditor !== editor || !isChatTargetVisible(editor.target)) return;
            galleryEditor = null;
            renderGalleryList(char);
            itemModal.classList.remove('visible');
            showToast('保存成功');
        });
    }

    // 批量添加
    if (batchAddBtn) batchAddBtn.addEventListener('click', () => {
        batchTextarea.value = '';
        batchModal.classList.add('visible');
    });

    if (cancelBatchBtn) cancelBatchBtn.addEventListener('click', () => batchModal.classList.remove('visible'));

    // 导出相册
    if (exportGalleryBtn) {
        exportGalleryBtn.addEventListener('click', () => {
            const char = db.characters.find(c => c.id === currentChatId);
            if (!char || !char.gallery || char.gallery.length === 0) {
                return showToast('相册为空，无法导出');
            }

            let content = '';
            char.gallery.forEach(item => {
                const line = `${item.name}:${item.url}`;
                const [name, url] = parseGalleryLine(line);
                content += (name === item.name && url === item.url && !/[\r\n]/.test(line)
                    ? line : JSON.stringify([item.name, item.url])) + '\n';
            });

            const blob = new Blob([content], { type: 'text/plain' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${char.realName}_相册导出.txt`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showToast('相册已导出');
        });
    }

    // 从文件导入
    if (importGalleryFileBtn && batchGalleryFileInput) {
        importGalleryFileBtn.addEventListener('click', () => {
            batchGalleryFileInput.click();
        });

        batchGalleryFileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (event) => {
                const content = event.target.result;
                batchTextarea.value = content; // 将内容填充到文本框，方便用户确认或编辑
                e.target.value = ''; // 重置 input，允许重复选择同一文件
            };
            reader.readAsText(file);
        });
    }

    if (confirmBatchBtn) confirmBatchBtn.addEventListener('click', async () => {
        const text = batchTextarea.value.trim();
        if (!text) return;
        
        const char = db.characters.find(c => c.id === currentChatId);
        if (!char) return;
        const gallery = [...(char.gallery || [])];

        const lines = text.split('\n');
        let count = 0;
        
        for (const [index, line] of lines.entries()) {
            if (!line.trim()) continue;
            const [name, url] = parseGalleryLine(line);
            if (!name || !url) {
                showToast(`第 ${index + 1} 行无法区分名称与图片地址，请检查后重试`);
                return;
            }
            if (!gallery.some(p => p.name === name)) {
                gallery.push({ id: `pic_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`, name, url });
                count++;
            }
        }

        if (!await saveLocalSettingsFields([{ target: char, values: { gallery } }])) return;
        if (currentChatId !== char.id) return;
        renderGalleryList(char);
        batchModal.classList.remove('visible');
        showToast(`成功导入 ${count} 张图片`);
    });

    // --- 预设管理逻辑 ---

    // 保存预设
    if (savePresetBtn) savePresetBtn.addEventListener('click', () => {
        const char = db.characters.find(c => c.id === currentChatId);
        if (!char || !char.gallery || char.gallery.length === 0) {
            return showToast('相册为空，无法保存预设');
        }
        presetNameInput.value = '';
        savePresetModal.classList.add('visible');
    });

    if (cancelSavePresetBtn) cancelSavePresetBtn.addEventListener('click', () => savePresetModal.classList.remove('visible'));

    if (confirmSavePresetBtn) confirmSavePresetBtn.addEventListener('click', async () => {
        const name = presetNameInput.value.trim();
        if (!name) return showToast('请输入预设名称');
        
        const char = db.characters.find(c => c.id === currentChatId);
        if (!char) return;

        const galleryPresets = [...(db.galleryPresets || []), {
            id: `preset_${Date.now()}`,
            name: name,
            items: JSON.parse(JSON.stringify(char.gallery)) // 深拷贝
        }];
        if (!await saveLocalSettingsFields([{ target: db, values: { galleryPresets } }])) return;
        savePresetModal.classList.remove('visible');
        showToast('预设保存成功');
    });

    // 加载预设
    if (loadPresetBtn) loadPresetBtn.addEventListener('click', () => {
        renderGalleryPresets();
        presetsModal.classList.add('visible');
    });

    if (closePresetsBtn) closePresetsBtn.addEventListener('click', () => presetsModal.classList.remove('visible'));
}

function renderGalleryList(char) {
    const container = document.getElementById('gallery-list-container');
    if (!container) return;
    container.innerHTML = '';
    
    if (!char.gallery || char.gallery.length === 0) {
        container.innerHTML = '<p class="placeholder-text oao-gallery-empty">相册空空如也~</p>';
        return;
    }

    char.gallery.forEach(item => {
        const el = document.createElement('div');
        el.className = 'gallery-list-item';
        el.innerHTML = `
            <div class="oao-gallery-thumb"></div>
            <div class="oao-gallery-info">
                <div class="oao-gallery-name"></div>
                <div class="oao-gallery-source"></div>
            </div>
            <button type="button" class="btn btn-danger btn-small delete-btn">删除</button>
        `;

        el.firstElementChild.style.backgroundImage = `url(${JSON.stringify(String(item.url || ''))})`;
        el.children[1].children[0].textContent = item.name;
        el.children[1].children[1].textContent = item.url;

        el.querySelector('.delete-btn').addEventListener('click', async (e) => {
            e.stopPropagation();
            if (confirm(`确定删除图片“${item.name}”吗？`)) {
                const gallery = (char.gallery || []).filter(p => p.id !== item.id);
                if (!await saveLocalSettingsFields([{ target: char, values: { gallery } }])) return;
                if (currentChatId === char.id) renderGalleryList(char);
            }
        });

        // 点击编辑
        el.addEventListener('click', () => {
            if (db.characters.find(c => c.id === currentChatId) !== char || !char.gallery?.includes(item)) return;
            beginGalleryEditor(item);
            document.getElementById('gallery-item-id').value = item.id;
            document.getElementById('gallery-item-modal-title').textContent = '编辑图片';
            document.getElementById('gallery-item-name').value = item.name;
            document.getElementById('gallery-item-url').value = item.url;
            const preview = document.getElementById('gallery-item-preview');
            preview.style.backgroundImage = `url(${item.url})`;
            preview.textContent = '';
            document.getElementById('gallery-item-modal').classList.add('visible');
        });

        container.appendChild(el);
    });
}

function renderGalleryPresets() {
    const container = document.getElementById('gallery-presets-list');
    if (!container) return;
    container.innerHTML = '';

    if (!db.galleryPresets || db.galleryPresets.length === 0) {
        container.innerHTML = '<p class="placeholder-text oao-gallery-empty">暂无预设</p>';
        return;
    }

    db.galleryPresets.forEach(preset => {
        const el = document.createElement('div');
        el.className = 'preset-item oao-preset-row';
        el.innerHTML = `
            <div class="oao-preset-name">
                <div class="oao-gallery-name"></div>
                <small class="oao-gallery-source">${preset.items.length} 张图片</small>
            </div>
            <div class="oao-preset-actions">
                <button type="button" class="btn btn-primary btn-small load-btn">加载</button>
                <button type="button" class="btn btn-danger btn-small delete-btn">删除</button>
            </div>
        `;

        el.firstElementChild.firstElementChild.textContent = preset.name;

        el.querySelector('.load-btn').addEventListener('click', async () => {
            if (confirm(`确定加载预设“${preset.name}”吗？`)) {
                const char = db.characters.find(c => c.id === currentChatId);
                if (!char) return;
                const gallery = [...(char.gallery || [])];
                
                let count = 0;
                preset.items.forEach(item => {
                    // 去重：检查名称是否已存在
                    if (!gallery.some(p => p.name === item.name)) {
                        gallery.push({
                            ...item,
                            id: `pic_${Date.now()}_${Math.random().toString(36).substr(2, 5)}` // 重新生成ID
                        });
                        count++;
                    }
                });
                
                if (!await saveLocalSettingsFields([{ target: char, values: { gallery } }])) return;
                if (currentChatId !== char.id) return;
                renderGalleryList(char);
                document.getElementById('gallery-presets-modal').classList.remove('visible');
                showToast(`成功导入 ${count} 张图片`);
            }
        });

        el.querySelector('.delete-btn').addEventListener('click', async () => {
            if (confirm(`确定删除预设“${preset.name}”吗？`)) {
                const galleryPresets = db.galleryPresets.filter(p => p.id !== preset.id);
                if (!await saveLocalSettingsFields([{ target: db, values: { galleryPresets } }])) return;
                renderGalleryPresets();
            }
        });

        container.appendChild(el);
    });
}
