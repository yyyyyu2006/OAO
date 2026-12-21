function documentNode(tag, text, className = '') {
    const node = document.createElement(tag); node.className = className;
    if (text !== undefined) node.textContent = text; return node;
}
function downloadSharedDocument(file, format) {
    validateSharedDocument(file);
    let blob, name = file.name;
    if (format === 'original' && file.originalData) {
        const bytes = Uint8Array.from(atob(file.originalData.split(',')[1]), c => c.charCodeAt(0));
        blob = new Blob([bytes], { type: 'application/octet-stream' });
        name = file.originalName || file.name;
    } else if (format === 'docx') { blob = globalCssCreateDocx(file.text); name = name.replace(/\.[^.]+$/, '') + '.docx'; }
    else { blob = new Blob([file.text], { type: 'text/plain;charset=utf-8' }); name = /\.(txt|md|csv|tsv)$/i.test(name) ? name : name.replace(/\.[^.]+$/, '') + '.txt'; }
    downloadGlobalCssDocument(blob, name);
}
function sharedDocumentOriginal(file, signal) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader(), abort = () => reader.abort();
        const finish = (error, result) => { signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(result); };
        reader.onload = () => finish(null, 'data:application/octet-stream;base64,' + String(reader.result).split(',')[1]);
        reader.onerror = () => finish(new Error('原件读取失败，请重试'));
        reader.onabort = () => finish(Object.assign(new Error('已取消读取'), { name: 'AbortError' }));
        signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) return finish(Object.assign(new Error('已取消读取'), { name: 'AbortError' }));
        reader.readAsDataURL(file);
    });
}
function openSharedDocumentDialog(message, chat) {
    const target = chat ? captureChatSendTarget(chat.id, 'private') : currentChatType === 'private' ? captureChatSendTarget() : null;
    if (!isChatSendTargetValid(target)) { showToast('请先打开要分享文件的私聊'); return; }
    const controller = new AbortController();
    const dialog = createMessageForwardDialog(message ? '查看文件' : '分享文件', 'shared-document-dialog', () => controller.abort());
    dialog.panel.classList.add('shared-document-dialog');
    dialog.panel.dataset.documentSender = message?.role === 'user' ? 'user' : message ? 'character' : '';
    const body = documentNode('div', undefined, 'shared-document-body'); dialog.panel.appendChild(body);
    const context = documentNode('div', undefined, 'shared-document-context');
    const contextAvatar = documentNode('img'); contextAvatar.src = target.chat.avatar || ''; contextAvatar.alt = '';
    context.append(contextAvatar, documentNode('strong', target.chat.remarkName || target.chat.realName || '当前角色'), documentNode('small', '当前对话'));
    body.append(context);
    let file = message?.document, reading = false, previewPage = 0, findOffset = 0, pickedFile = null, savedEncoding = '';
    const previewSize = 12000;
    const input = documentNode('input'); input.type = 'file'; input.accept = '.txt,.md,.markdown,.docx,.pdf,.csv,.tsv,.xlsx,.xls'; input.setAttribute('aria-label', '选择分享文件'); input.hidden = true;
    const upload = documentNode('button', undefined, 'shared-document-upload'); upload.type = 'button'; upload.dataset.icon = 'upload'; upload.hidden = Boolean(message);
    const uploadText = documentNode('span', undefined, 'shared-document-upload-label');
    const choose = documentNode('strong', '选择文件'); uploadText.append(choose, documentNode('small', '文档、PDF 或表格 · 最大 5 MB')); upload.append(uploadText);
    upload.onclick = () => input.click();
    const editor = documentNode('section', undefined, 'shared-document-editor');
    const name = documentNode('input', undefined, 'shared-document-name'); name.setAttribute('aria-label', '文件名'); name.placeholder = '文件名'; name.maxLength = 120;
    const previewHeading = documentNode('div', undefined, 'shared-document-preview-heading'); previewHeading.append(documentNode('strong', '正文预览'));
    const edit = documentNode('button', '编辑副本'); edit.type = 'button'; edit.dataset.icon = 'pencil'; edit.hidden = !message; previewHeading.append(edit);
    const text = documentNode('textarea'); text.setAttribute('aria-label', '文件正文'); text.rows = 8; text.maxLength = SHARED_DOCUMENT_LIMIT; text.readOnly = Boolean(message);
    const editorKey = id => 'uvu:expanded-editor-scroll:shared-document:' + encodeURIComponent(JSON.stringify([target.chatId, target.archiveId || '', id]));
    text.scrollKey = editorKey(message?.id || globalThis.crypto?.randomUUID?.() || generateUUID());
    const fileHeader = documentNode('div', undefined, 'shared-document-file-header');
    const fileIcon = documentNode('span', undefined, 'shared-document-file-icon');
    fileIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 15h6M9 18h4"/></svg>';
    const fileIdentity = documentNode('div', undefined, 'shared-document-file-identity');
    const fileMeta = documentNode('small', '', 'shared-document-file-meta');
    fileIdentity.append(name, fileMeta); fileHeader.append(fileIcon, fileIdentity);
    editor.append(fileHeader, previewHeading, text);
    const pages = documentNode('div', undefined, 'shared-document-pages'); pages.dataset.documentPages = '';
    const previousPage = documentNode('button', '上一段'), nextPage = documentNode('button', '下一段'), pageLabel = documentNode('span');
    const search = documentNode('input'); search.type = 'search'; search.placeholder = '查找正文'; search.setAttribute('aria-label', '查找文件正文');
    const find = documentNode('button', '查找'), copy = documentNode('button', '复制全文');
    for (const button of [previousPage, nextPage, find, copy]) button.type = 'button';
    pages.append(previousPage, pageLabel, nextPage, search, find, copy); editor.append(pages);
    copy.onclick = async () => { try { await navigator.clipboard.writeText(file.text); status.textContent = '已复制全文'; } catch (_) { status.textContent = '复制不可用，请从文件选项导出完整文本'; } };
    const encoding = documentNode('select'); encoding.setAttribute('aria-label', '文件文字编码'); encoding.hidden = true;
    for (const [value, label] of [['', '自动编码'], ['utf-8', 'UTF-8'], ['gb18030', 'GB18030'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE']]) {
        const option = documentNode('option', label); option.value = value; encoding.append(option);
    }
    editor.append(encoding);
    const completeText = () => text.readOnly ? file?.text || '' : text.value;
    function paintPage() {
        const count = Math.max(1, Math.ceil((file?.text.length || 0) / previewSize));
        previewPage = Math.max(0, Math.min(previewPage, count - 1));
        pages.hidden = !text.readOnly || count <= 1;
        if (text.readOnly) text.value = (file?.text || '').slice(previewPage * previewSize, (previewPage + 1) * previewSize);
        pageLabel.textContent = (previewPage + 1) + ' / ' + count;
        previousPage.disabled = previewPage === 0; nextPage.disabled = previewPage >= count - 1;
    }
    previousPage.onclick = () => { previewPage--; paintPage(); }; nextPage.onclick = () => { previewPage++; paintPage(); };
    search.oninput = () => { findOffset = 0; };
    find.onclick = () => {
        const query = search.value; if (!query || !file) return;
        let index = file.text.indexOf(query, findOffset); if (index < 0) index = file.text.indexOf(query);
        if (index < 0) { status.textContent = '未找到'; return; }
        findOffset = index + query.length; previewPage = Math.floor(index / previewSize); paintPage();
        const local = index - previewPage * previewSize; text.focus(); text.setSelectionRange(local, Math.min(text.value.length, local + query.length));
    };
    const sourceMessage = file?.parentId && target.history.find(item => item.id === file.parentId && item.type === 'document');
    if (sourceMessage?.document && typeof globalCssLineDiff === 'function') {
        const comparison = documentNode('details', undefined, 'shared-document-comparison'); comparison.dataset.documentDiff = '';
        const diff = globalCssLineDiff(sourceMessage.document.text, file.text), details = documentNode('pre');
        comparison.append(documentNode('summary', '查看修改 · +' + diff.added + ' / −' + diff.removed));
        details.textContent = diff.lines.map(line => (line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  ') + line.text).join('\n') || '正文相同';
        comparison.append(details);
        if (diff.grouped || diff.truncated) comparison.append(documentNode('small', (diff.grouped ? '大段替换，未逐行匹配。' : '') + (diff.truncated ? '仅预览前 300 行；原件与副本均保留。' : '')));
        editor.append(comparison);
    }
    const status = documentNode('p', '', 'shared-document-help shared-document-status'); status.setAttribute('aria-live', 'polite');
    const downloads = documentNode('details', undefined, 'shared-document-downloads'); downloads.append(documentNode('summary', '下载与导出'));
    const extraction = documentNode('details', undefined, 'shared-document-extraction');
    extraction.dataset.documentExtraction = '';
    extraction.append(documentNode('summary', '提取范围'));
    downloads.append(extraction);
    const exportActions = documentNode('div', undefined, 'shared-document-export-actions');
    const original = documentNode('button', '下载原件'), txt = documentNode('button', '导出文本'), docx = documentNode('button', '导出 DOCX');
    for (const button of [original, txt, docx]) {
        button.type = 'button';
        button.dataset.icon = 'download';
        button.replaceChildren(documentNode('span', button.textContent));
        exportActions.append(button);
    }
    downloads.append(exportActions);
    const tutorial = documentNode('details', undefined, 'shared-document-tutorial'); tutorial.append(documentNode('summary', '使用说明'));
    tutorial.append(documentNode('p', '选择文件，核对正文后发送。在聊天中告诉角色需要阅读或修改的内容，修改版会作为新文件返回。', 'shared-document-help'),
        documentNode('p', '长正文分段预览，查找可定位全文；编辑副本会恢复全文。文字乱码可切换编码重新预览。“文件选项 → 提取范围”列出表格范围；空白或图片页会提示部分提取。导出原件保留原字节，导出文本保存完整正文。', 'shared-document-help'),
        documentNode('p', '支持 TXT、Markdown、DOCX、PDF、CSV、TSV、XLSX 和 XLS，每份最多 5 MB、100000 字符。文件在本机解析，发送后才随聊天请求交给模型。PDF 需包含可提取文字；图片、复杂排版、公式和宏不参与编辑。每轮最多提供最近 8 份文件、共 32000 字符，超长会标明截取。原件始终保留。', 'shared-document-help'));
    body.append(input, upload, editor, status, downloads, tutorial);
    tutorial.hidden = true; tutorial.id = 'shared-document-instructions';
    const help = documentNode('button', undefined, 'shared-document-info'); help.type = 'button';
    help.setAttribute('aria-label', '使用说明'); help.setAttribute('aria-controls', tutorial.id); help.setAttribute('aria-expanded', 'false');
    help.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .5c0 1.5-2.5 2-2.5 3.5M12 16.5v.5"/></svg>';
    help.onclick = () => { tutorial.hidden = !tutorial.hidden; tutorial.open = !tutorial.hidden; help.setAttribute('aria-expanded', String(!tutorial.hidden)); if (!tutorial.hidden) tutorial.scrollIntoView({ block: 'nearest' }); };
    const header = dialog.panel.querySelector('.message-forward-header');
    const back = header.querySelector('.message-forward-close'); back.setAttribute('aria-label', '取消');
    back.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>';
    header.append(help);
    const tools = documentNode('div', undefined, 'shared-document-tools');
    const expand = documentNode('button', '展开'); expand.type = 'button'; expand.setAttribute('aria-expanded', 'false');
    expand.onclick = () => {
        if (typeof openExpandedEditor === 'function' && !text.readOnly) { openExpandedEditor(text); return; }
        const expanded = editor.classList.toggle('is-expanded'); expand.textContent = expanded ? '收起' : '展开';
        expand.setAttribute('aria-expanded', String(expanded)); text.style.maxHeight = expanded ? '60dvh' : ''; text.style.height = expanded ? '50dvh' : '';
    };
    downloads.querySelector('summary').textContent = '文件选项'; downloads.classList.add('shared-document-file-options'); tools.append(expand); editor.append(tools); editor.after(downloads);
    const actions = documentNode('footer', undefined, 'shared-document-actions');
    const cancel = documentNode('button', '取消'); cancel.type = 'button'; cancel.dataset.action = 'cancel'; cancel.onclick = () => dialog.dismiss();
    const send = documentNode('button', message ? '发送修改副本' : '发送文件'); send.type = 'button'; send.dataset.icon = 'send'; send.dataset.action = 'send'; actions.append(cancel, send); dialog.panel.append(actions);
    let refreshPresentation = () => {};
    function refresh(resetContent = true) {
        if (resetContent) { name.value = file?.name || ''; text.value = file?.text || ''; previewPage = findOffset = 0; paintPage(); }
        editor.hidden = downloads.hidden = actions.hidden = !file;
        choose.textContent = file ? '更换' : '选择文件';
        upload.setAttribute('aria-label', file ? '更换文件' : '上传文件');
        const extension = (file?.name.split('.').pop() || 'TEXT').toUpperCase();
        const size = file?.bytes;
        fileMeta.textContent = file ? extension + (Number.isFinite(size) ? ' · ' + (size < 1024 ? size + ' B' : size < 1048576 ? Math.ceil(size / 1024) + ' KB' : (size / 1048576).toFixed(1) + ' MB') : '') : '';
        upload.classList.toggle('is-loaded', Boolean(file));
        // The chooser remains a separate upload area; file identity belongs to its own row.
        if (upload.parentElement !== body && !upload.closest('.mono-file-heading')) body.insertBefore(upload, editor);
        status.textContent = file ? `${completeText().length} 字符${file.parentId ? ' · 修改副本' : ''}${file.warnings?.length ? ' · ' + file.warnings.join('；') : ''}` : '';
        original.hidden = !file?.originalData;
        extraction.hidden = !file?.extractionReport?.length;
        extraction.querySelectorAll('p').forEach(node => node.remove());
        for (const line of file?.extractionReport || []) extraction.append(documentNode('p', line, 'shared-document-help'));
        [original, txt, docx, send].forEach(button => button.disabled = !file || reading);
        upload.disabled = input.disabled = encoding.disabled = reading;
        refreshPresentation();
    }
    edit.onclick = () => { if (text.readOnly) text.value = file.text; text.readOnly = false; pages.hidden = true; text.focus({ preventScroll: true }); status.textContent = '正在编辑副本'; };
    text.addEventListener('input', () => { if (!reading) refresh(false); });
    const readPickedFile = async (picked, requestedEncoding) => {
        if (!picked || reading) return;
        reading = true; refresh(false); status.textContent = '正在读取…';
        try {
            const parsed = await parseSharedDocument(picked, { signal: controller.signal, ...(requestedEncoding ? { encoding: requestedEncoding } : {}) });
            const originalData = await sharedDocumentOriginal(picked, controller.signal);
            if (controller.signal.aborted) return;
            if (!isChatSendTargetValid(target)) throw new Error('角色或存档已变化，请重新打开');
            file = validateSharedDocument({ ...parsed, originalData, originalName: parsed.name });
            pickedFile = picked;
            encoding.value = savedEncoding = requestedEncoding;
            encoding.hidden = !/\.(txt|md|markdown|csv|tsv)$/i.test(picked.name);
            text.scrollKey = editorKey(globalThis.crypto?.randomUUID?.() || generateUUID());
            refresh();
        } catch (error) {
            if (!controller.signal.aborted) {
                encoding.value = savedEncoding;
                refresh(false);
                status.textContent = error.message;
            }
        }
        finally { reading = false; if (!controller.signal.aborted) { upload.disabled = input.disabled = encoding.disabled = false; [original, txt, docx, send].forEach(button => button.disabled = !file); refreshPresentation(); } }
    };
    input.onchange = () => {
        if (reading) return;
        const picked = input.files?.[0];
        input.value = '';
        return readPickedFile(picked, '');
    };
    encoding.onchange = () => readPickedFile(pickedFile, encoding.value);
    const draft = () => {
        const content = completeText();
        const changed = content !== file.text || sharedDocumentName(name.value) !== file.name;
        const metadata = message ? { parentId: message.id } : changed ? { originalData: file.originalData, originalName: file.originalName || file.name, bytes: file.bytes, hasEdits: true, warnings: [...(file.warnings || []), '文字已编辑；仍保留可下载原件，角色阅读当前文字'] } : file;
        return makeSharedDocument(name.value, content, { ...metadata, ...(file.extractionComplete === false ? { extractionComplete: false, warnings: metadata.warnings || file.warnings || ['原文件包含未提取内容'] } : {}) });
    };
    const action = callback => { try { callback(); } catch (error) { status.textContent = error.message; } };
    original.onclick = () => action(() => downloadSharedDocument(file, 'original'));
    txt.onclick = () => action(() => downloadSharedDocument(draft(), 'text'));
    docx.onclick = () => action(() => downloadSharedDocument(draft(), 'docx'));
    send.onclick = async () => {
        if (reading || !file) return;
        reading = true; refresh(false); dialog.setBusy(true);
        try {
            if (message && !target?.history.includes(message)) throw new Error('原消息已删除或存档已切换');
            if (await sendSharedDocument(target, draft())) { dialog.setBusy(false); dialog.dismiss(); showToast('文件已发送'); }
            else status.textContent = '文件未发送或未保存，请检查后重试';
        } catch (error) { status.textContent = error.message; }
        finally { reading = false; dialog.setBusy(false); upload.disabled = input.disabled = encoding.disabled = false; [send, txt, docx, original].forEach(button => button.disabled = !file); refreshPresentation(); }
    };
    refresh();
    window.UvUGeminiPanels?.documents({panel:dialog.panel,body,context,upload,uploadText,choose,editor,fileHeader,name,fileMeta,previewHeading,edit,text,pages,encoding,downloads,tutorial,help,actions,send,paintPage,
        bindRefresh:callback=>{refreshPresentation=callback;},removeFile:()=>{if(reading)return false;file=null;pickedFile=null;encoding.value=savedEncoding='';input.value='';refresh();return true;}});
}
function createSharedDocumentElement(message, chat, type, isContinuous) {
    const sent = message.role === 'user';
    const wrapper = documentNode('div', undefined, 'message-wrapper ' + (sent ? 'sent' : 'received'));
    wrapper.dataset.id = message.id; wrapper.dataset.senderId = sent ? 'user_me' : chat.id;
    if (message.isContextDisabled) wrapper.classList.add('context-disabled');
    const row = documentNode('div', undefined, 'message-bubble-row'), avatar = documentNode('img', undefined, 'message-avatar');
    avatar.src = (sent ? chat.myAvatar : chat.avatar) || ''; avatar.alt = '';
    if (chat.avatarMode === 'hidden' || (chat.avatarMode === 'kkt' && sent)) { avatar.classList.add('avatar-hidden'); wrapper.classList.add('no-avatar-layout'); }
    else if (isContinuous && ['merge', 'kkt'].includes(chat.avatarMode)) { avatar.classList.add('avatar-invisible'); wrapper.classList.add('avatar-invisible-layout'); }
    const card = documentNode('div', undefined, 'message-bubble shared-document-card'); card.tabIndex = 0; card.setAttribute('role', 'button'); card.setAttribute('aria-label', '查看文件 ' + message.document.name);
    const header = documentNode('div', undefined, 'shared-document-card-header'); header.append(documentNode('span', '文件分享'), documentNode('span', message.document.parentId || message.document.hasEdits ? '修改副本' : '原文件', 'shared-document-badge'));
    const content = documentNode('div', undefined, 'shared-document-card-content');
    const icon = documentNode('div', undefined, 'shared-document-icon'); icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 15h6M9 18h4"/></svg>';
    content.append(icon, documentNode('strong', message.document.name), documentNode('small', message.document.text.length + ' 字符 · ' + (message.document.name.split('.').pop() || 'TEXT').toUpperCase()), documentNode('span', '查看文件', 'shared-document-open'));
    const preview = documentNode('p', message.document.text.slice(0, 240), 'shared-document-card-preview');
    card.append(header, content, preview, documentNode('div', message.document.parentId ? '查看修改副本 ↗' : '查看文件 ↗', 'shared-document-card-footer'));
    const open = () => { if (!isInMultiSelectMode && !isDebugMode) openSharedDocumentDialog(message, chat); };
    card.onclick = open; card.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } };
    if (message.quote && typeof createQuotedMessageElement === 'function') card.prepend(createQuotedMessageElement(message.quote, chat));
    const info = documentNode('div', undefined, 'message-info'); info.appendChild(avatar);
    const time = documentNode('span', new Date(message.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }), 'message-time');
    if (chat.timestampStyle === 'avatar') info.appendChild(time); else card.appendChild(time);
    row.append(info, card);
    wrapper.appendChild(row); return wrapper;
}
function setupSharedDocuments() {
    const button = document.getElementById('share-document-btn');
    if (!button || button.dataset.bound) return; button.dataset.bound = 'true';
    button.onclick = () => openSharedDocumentDialog();
    // Keep the character's notebook beside files in the existing chat action grid.
    if (!document.getElementById('character-memos-btn')) {
        const memo = document.createElement('div'); memo.id = 'character-memos-btn';
        memo.className = 'expansion-item'; memo.setAttribute('role', 'button'); memo.tabIndex = 0;
        const icon = document.createElement('div'); icon.className = 'expansion-item-icon';
        icon.innerHTML = window.UvULucide?.['book-open'] || '';
        const caption = document.createElement('span'); caption.className = 'expansion-item-name'; caption.textContent = '备忘录';
        memo.append(icon, caption); button.after(memo);
        memo.onclick = () => { if (typeof openCharacterMemos === 'function') openCharacterMemos(); };
        memo.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); memo.click(); } };
    }
}
