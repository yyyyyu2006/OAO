(function (root) {
    'use strict';

    const PRESET_TAGS = ['正面照', '侧面照', '日常穿搭', '发型', '特定时期照片'];
    const APPEARANCE_TERMS = /外貌|外形|长相|长什么样|脸型|五官|颜值|漂亮|好看|长得|我.{0,6}适合|适合.{0,6}(我|自己)|像不像/i;
    const PERSONAL_REFERENCE = /我的|本人|我(?:这|那|想|剪|穿|适合|看起来|长得)|适合我|参考(?:相册|照)|上次那[套身]|我.{0,6}(?:发型|穿搭|外貌)/i;
    const OWN_FEATURE = /(?:我的|我(?:这|那)(?:个|种|身|套)?|本人(?:的)?)(?:这|那|新|旧|现在的|以前的|个|身|套|一|次|发过的){0,4}(?:外貌|外形|长相|脸(?:型)?|五官|颜值|正面照|侧面照|发型|头发|短发|长发|刘海|发色|穿搭|衣服|衣着|裙子|裤子|上衣|外套|鞋子|服装)/i;
    const OWN_APPEARANCE_ACTION = /我(?:想|要|刚|准备|现在|今天|打算)?(?:剪[个成短长发]|染发|烫发|扎头发|穿什么|怎么穿|该穿|长得|长什么样|(?:看起来)?(?:漂亮|好看|帅|美)(?:不|吗|么|吧|[？?。]|$))/i;
    const REFUSES_REFERENCE = [
        /(?:不要|不用|不必|不需要|无需|别)(?:再)?\s*(?:看|使用|用|发送|发|上传|传|附带|附|参考|调取|带上)\s*(?:一下|任何|我的|本人(?:的)?)?\s*(?:照片|参考图|参考照|(?:参考)?相册)/i,
        /(?:不要|不用|不必|不需要|无需|别)(?:再)?\s*把[^，。；？！,;?!\n]{0,18}(?:照片|参考图|参考照|相册)[^，。；？！,;?!\n]{0,12}(?:发|传|附|给|交给)/i,
        /(?:照片|参考图|参考照|(?:参考)?相册)(?:就|也|都)?\s*(?:别|不要|不用|无需|不必|不需要)\s*(?:发|传|附|看|参考|调取|使用|用)/i
    ];
    const OTHER_PERSON = /(?:她|他|别人|角色|那个人|(?:我|你)(?:的)?(?:朋友|同事|同学|室友|对象|女朋友|男朋友|闺蜜|姐姐|妹妹|哥哥|弟弟|妈妈|爸爸))\s*(?:的|这|那|想|上次|今天|昨天|现在|刚|适合|剪|穿|留|扎|染|烫|换|长得|发型|头发|短发|长发|刘海|发色|穿搭|外貌|衣服|衣着)|(?:适合|合适)\s*(?:她|他|别人|角色|那个人)/i;
    const OWN_FIT_QUESTION = /(?:适合|合适)我(?=\s*(?:[吗么呢吧不]|$))|(?:^|你觉得)\s*我(?:留|剪|换成|穿)?(?:短发|长发|刘海|这种发型|这套穿搭)\s*(?:适合|合适)吗\s*$/i;
    const EXPLICIT_REFERENCE = /参考(?:一下)?(?:我的)?(?:相册|参考照|本人照片)|上次那[套身]/i;
    const BEFORE_CUSTOM_LABEL = /(?:我的|本人(?:的)?|我穿(?:了|着)?(?:这[套身])?|上次那[套身]|参考(?:相册|照)(?:里的)?)\s*$/i;
    const DEFAULT_AVATAR = 'https://i.postimg.cc/GtbTnxhP/o-o-1.jpg';
    const HAIR_TERMS = /发型|头发|短发|长发|剪发|剪短|刘海|染发|烫发|卷发|扎发|发色/i;
    const CLOTHING_TERMS = /穿搭|穿衣|衣服|衣着|裙子|裤子|上衣|外套|鞋子|服装|配色|搭配|穿什么/i;
    const DEFAULT_IDENTITY = 'identity:default';
    const mainImagesApproved = () => root.UvUVisualMemoryContext?.modelApproved() === true;

    function settings() {
        return root.db?.apiSettings || {};
    }

    function enabled() {
        return settings().visualReferenceAlbumEnabled === true;
    }

    function ownerKey() {
        const id = root.db?.activePersonaId || root.db?.myPersonaPresets?.[0]?.id;
        return id ? `persona:${String(id)}` : DEFAULT_IDENTITY;
    }

    function chatOwnerKey(chat) {
        if (!chat?.myName) return null;
        const presets = root.db?.myPersonaPresets || [];
        if (!presets.length && !root.db?.activePersonaId && /^user$/i.test(chat.myName.trim()) &&
            !String(chat.myPersona || '').trim() && (!chat.myAvatar || chat.myAvatar === DEFAULT_AVATAR)) return DEFAULT_IDENTITY;
        if (!chat.myAvatar) return null;
        const matches = presets.filter(preset => {
            if (!preset.id || preset.avatar !== chat.myAvatar) return false;
            const binding = preset.bindings && Object.hasOwn(preset.bindings, chat.id) ? preset.bindings[chat.id] : null;
            const base = preset.persona || '', extra = binding?.extraPersona || '';
            const persona = binding?.override ? extra : [base, extra].filter(Boolean).join('\n');
            return persona === (chat.myPersona || '') &&
                ((!binding && Boolean(persona)) || (preset.name || 'User') === chat.myName);
        });
        return matches.length === 1 ? `persona:${matches[0].id}` : null;
    }

    function getTable() {
        const table = root.dexieDB?.visualReferenceAlbum;
        if (!table) throw new Error('用户参考相册数据表尚未初始化');
        return table;
    }

    function detectIntent(message) {
        const partsText = Array.isArray(message?.parts) ? message.parts.map(part => typeof part?.text === 'string' ? part.text : '').join('\n') : '';
        const text = typeof message === 'string' ? message : [message?.content, partsText].filter(value => typeof value === 'string').join('\n');
        const intent = [];
        if (HAIR_TERMS.test(text)) intent.push('hair');
        if (CLOTHING_TERMS.test(text)) intent.push('clothing');
        if (APPEARANCE_TERMS.test(text)) intent.push('appearance');
        return intent;
    }

    function tagScore(record, intents, clauses) {
        const tags = Array.isArray(record.tags) ? record.tags : [];
        let score = 0;
        if (intents.includes('hair')) {
            if (tags.includes('发型')) score = Math.max(score, 5);
            if (tags.includes('正面照')) score = Math.max(score, 3);
            if (tags.includes('侧面照')) score = Math.max(score, 2);
        }
        if (intents.includes('clothing')) {
            if (tags.includes('日常穿搭')) score = Math.max(score, 5);
            if (tags.includes('特定时期照片')) score = Math.max(score, 3);
        }
        if (intents.includes('appearance')) {
            if (tags.includes('正面照')) score = Math.max(score, 4);
            if (tags.includes('侧面照')) score = Math.max(score, 3);
            if (tags.includes('发型')) score = Math.max(score, 2);
        }
        for (const tag of tags) {
            if (PRESET_TAGS.includes(tag) || tag.length < 2) continue;
            const label = tag.toLowerCase();
            if (clauses.some(clause => {
                const index = clause.indexOf(label);
                return index >= 0 && BEFORE_CUSTOM_LABEL.test(clause.slice(0, index));
            })) score = Math.max(score, 6);
        }
        return score;
    }

    function selectBest(records, identity, message) {
        const text = typeof message === 'string' ? message : [message?.content, ...(Array.isArray(message?.parts) ? message.parts.map(part => part?.text || '') : [])].filter(value => typeof value === 'string').join('\n');
        if (root.UvUVisualMemoryContext?.refusesImages?.(text) || REFUSES_REFERENCE.some(pattern => pattern.test(text))) return null;
        const clauses = text.toLowerCase().split(/[，。；？！,;?!\n]/u).filter(clause => !OTHER_PERSON.test(clause));
        const intents = new Set();
        for (const clause of clauses) {
            const topics = detectIntent(clause);
            const ownFit = OWN_FIT_QUESTION.test(clause) && topics.some(topic => topic === 'hair' || topic === 'clothing');
            if (OWN_FEATURE.test(clause) || OWN_APPEARANCE_ACTION.test(clause) || EXPLICIT_REFERENCE.test(clause) || ownFit ||
                (/我(?:想|要|会|今天|准备|刚)?穿(?:了|着)?(?!过)/i.test(clause) && topics.includes('clothing'))) {
                topics.forEach(topic => intents.add(topic));
            }
        }
        return (Array.isArray(records) ? records : [])
            .filter(record => record?.ownerKey === identity && record.enabled === true)
            .map(record => ({ record, score: tagScore(record, [...intents], clauses) }))
            .filter(entry => entry.score > 0)
            .sort((left, right) => right.score - left.score || (right.record.createdAt || 0) - (left.record.createdAt || 0))[0]?.record || null;
    }

    function formatReference(record) {
        const tags = Array.isArray(record.tags) ? record.tags.join('、') : '';
        const details = [tags ? `标签：${tags}` : '', record.note ? `备注：${record.note}` : ''].filter(Boolean).join('\n');
        if (!details) return '';
        return [
            '<user_reference_context priority="low">',
            '以下是用户手动保存的外貌参考资料，仅用于本轮明确相关话题。以当前消息为准，不推断照片未提供的信息。',
            details,
            '</user_reference_context>'
        ].join('\n');
    }

    async function prepare(chat, latestUserMessage, { apiConfig } = {}) {
        if (!enabled() || !chat) return null;
        const queryText = typeof latestUserMessage === 'string' ? latestUserMessage :
            [latestUserMessage?.content, ...(Array.isArray(latestUserMessage?.parts)
                ? latestUserMessage.parts.map(part => part?.text || '') : [])].filter(value => typeof value === 'string').join('\n');
        if (!detectIntent(queryText).length && !PERSONAL_REFERENCE.test(queryText)) return null;
        const identity = chatOwnerKey(chat), archiveId = chat.activeArchiveId, history = chat.history;
        if (!identity) return null;
        const records = await getTable().where('ownerKey').equals(identity).toArray();
        const selected = selectBest(records, identity, queryText);
        if (!selected || chatOwnerKey(chat) !== identity || chat.activeArchiveId !== archiveId || chat.history !== history) return null;
        const supportsImages = root.UvUVisualMemoryContext?.modelApproved(apiConfig);
        return {
            record: selected,
            queryText,
            block: formatReference(selected),
            imageBlob: supportsImages ? (selected.thumbnail || selected.originalBlob || null) : null,
            ownerKey: identity, chat, archiveId, history
        };
    }

    function cloneRequestBody(requestBody) {
        if (typeof root.structuredClone === 'function') return root.structuredClone(requestBody);
        return JSON.parse(JSON.stringify(requestBody));
    }

    function appendText(requestBody, provider, block) {
        if (!block) return false;
        if (provider === 'gemini') {
            const part = requestBody?.system_instruction?.parts?.find(item => typeof item?.text === 'string');
            if (!part) return false;
            part.text += `\n\n${block}`;
            return true;
        }
        const system = requestBody?.messages?.find(message => message.role === 'system');
        if (!system) return false;
        system.content = typeof system.content === 'string' ? `${system.content}\n\n${block}` : [...(system.content || []), { type: 'text', text: `\n\n${block}` }];
        return true;
    }

    async function blobDataUrl(blob) {
        if (!(blob instanceof Blob)) return null;
        return root.UvUVisualMemoryStorage.blobToDataUrl(blob);
    }

    async function appendImage(requestBody, provider, blob, userIndex, availableChars) {
        if (!(blob instanceof Blob) || blob.size > Math.floor(availableChars * 0.75)) return false;
        const dataUrl = await blobDataUrl(blob);
        if (!root.UvUVisualMemoryContext?.selectRequestImages(requestBody, provider, [dataUrl], 1, availableChars).length) return false;
        if (provider === 'gemini') {
            const target = userIndex === undefined ? requestBody.contents?.findLast(message => message.role === 'user') : requestBody.contents?.[userIndex];
            if (target?.role !== 'user') return false;
            target.parts ||= [];
            target.parts.push({ text: '[用户手动保存的参考照片，仅用于本轮外貌或穿搭问题]' });
            target.parts.push({ inline_data: { mime_type: dataUrl.match(/^data:([^;]+);/)?.[1] || 'image/jpeg', data: dataUrl.split(',')[1] || '' } });
            return true;
        }
        const target = userIndex === undefined ? requestBody.messages?.findLast(message => message.role === 'user') : requestBody.messages?.[userIndex];
        if (target?.role !== 'user') return false;
        const content = Array.isArray(target.content) ? target.content : [{ type: 'text', text: String(target.content ?? '') }];
        content.push({ type: 'text', text: '[用户手动保存的参考照片，仅用于本轮外貌或穿搭问题]' });
        content.push({ type: 'image_url', image_url: { url: dataUrl } });
        target.content = content;
        return true;
    }

    async function apply(requestBody, provider, prepared, { userIndex, appendSystemText = true, apiConfig, allowImages = true, visualAttachments = 0, visualAttachmentChars = 0 } = {}) {
        if (!prepared?.block) return { requestBody, attached: false };
        const { chat, archiveId, history } = prepared;
        const isCurrent = () => enabled() && chatOwnerKey(chat) === prepared.ownerKey &&
            chat.activeArchiveId === archiveId && chat.history === history;
        if (!isCurrent()) return { requestBody, attached: false };
        const record = await getTable().get(prepared.record.refId);
        const current = record && selectBest([record], prepared.ownerKey, prepared.queryText);
        if (!current || !isCurrent()) return { requestBody, attached: false };
        const next = cloneRequestBody(requestBody), block = formatReference(current);
        if (appendSystemText && !appendText(next, provider, block)) return { requestBody, attached: false };
        const vision = root.UvUVisualMemoryContext;
        const imageBlob = allowImages && visualAttachments < 2 && vision?.modelApproved(apiConfig) ? (current.thumbnail || current.originalBlob || null) : null;
        const imageAttached = imageBlob ? await appendImage(next, provider, imageBlob, userIndex, vision.MAX_IMAGE_CHARS - visualAttachmentChars) : false;
        if (!isCurrent() || (imageAttached && !vision.modelApproved(apiConfig))) return { requestBody, attached: false };
        if (imageAttached) {
            const latest = await getTable().get(current.refId);
            if (!isCurrent() || !latest?.enabled || latest.ownerKey !== prepared.ownerKey ||
                !vision.modelApproved(apiConfig) || formatReference(latest) !== block) return { requestBody, attached: false };
        }
        return { requestBody: next, attached: imageAttached, block };
    }

    function dataUrlToBlob(value) {
        const match = String(value || '').match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i);
        if (!match) throw new Error('请选择有效的图片文件');
        const binary = atob(match[2]);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
        return new Blob([bytes], { type: match[1].toLowerCase() });
    }

    async function createThumbnail(file) {
        const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(file) : null;
        let image = bitmap;
        if (!image) {
            image = await new Promise((resolve, reject) => {
                const url = URL.createObjectURL(file);
                const element = new Image();
                element.onload = () => { URL.revokeObjectURL(url); resolve(element); };
                element.onerror = () => { URL.revokeObjectURL(url); reject(new Error('无法读取这张图片')); };
                element.src = url;
            });
        }
        const scale = Math.min(1, 512 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        bitmap?.close?.();
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        return dataUrlToBlob(dataUrl);
    }

    async function add(file, tags, note) {
        if (!(file instanceof Blob) || !/^image\//i.test(file.type)) throw new Error('请选择图片文件');
        const cleanTags = [...new Set((Array.isArray(tags) ? tags : []).map(tag => String(tag).trim()).filter(Boolean))].slice(0, 8);
        if (!cleanTags.length) throw new Error('请至少选择一个照片标签');
        const cleanNote = String(note || '').trim().slice(0, 240);
        const identity = ownerKey();
        const sha256 = await root.UvUVisualMemoryStorage.sha256(new Uint8Array(await file.arrayBuffer()));
        const table = getTable();
        const existing = await table.where('[ownerKey+sha256]').equals([identity, sha256]).first();
        const thumbnail = await createThumbnail(file);
        const record = {
            refId: existing?.refId || `visual-ref:${identity}:${sha256}`,
            ownerKey: identity, sha256, mime: file.type || 'image/jpeg', thumbnail,
            originalBlob: file, tags: cleanTags, note: cleanNote,
            enabled: existing?.enabled !== false, createdAt: existing?.createdAt || Date.now()
        };
        await table.put(record);
        return record;
    }

    async function list(identity = ownerKey()) {
        return getTable().where('ownerKey').equals(identity).toArray();
    }

    async function setEnabled(refId, value) {
        await getTable().update(refId, { enabled: value === true });
    }

    async function remove(refId) {
        await getTable().delete(refId);
    }

    function setupSettingsPanel() {
        const panel = document.getElementById('visual-reference-album-panel');
        if (!panel || panel.dataset.bound) return;
        panel.dataset.bound = 'true';
        const enabledSwitch = document.getElementById('visual-reference-album-enabled');
        const imageSwitch = document.getElementById('visual-reference-image-model-enabled');
        const form = document.getElementById('visual-reference-album-form');
        const saveButton = document.getElementById('visual-reference-save');
        const fileInput = document.getElementById('visual-reference-file');
        const listRoot = document.getElementById('visual-reference-list');
        const customTagsInput = document.getElementById('visual-reference-custom-tags');
        const noteInput = document.getElementById('visual-reference-note');
        const previewRoot = document.getElementById('visual-reference-preview');
        let previewUrl = '';
        let rowUrls = [], renderVersion = 0;
        enabledSwitch.checked = enabled();
        imageSwitch.checked = mainImagesApproved();

        const persist = async values => {
            const apiSettings = { ...(root.db.apiSettings || {}), ...values };
            const saved = await root.saveLocalSettingsFields([{ target: root.db, values: { apiSettings } }]);
            if (!saved) throw new Error('设置保存失败');
        };

        enabledSwitch.addEventListener('change', async () => {
            const next = enabledSwitch.checked;
            if (next && !confirm('仅在聊到外貌、发型或穿搭等话题时，才会将最相关的 1 张参考图随本轮请求发送给当前聊天模型。若未勾选“当前主模型支持图片输入”，本轮只会附上标签和备注。是否开启？')) {
                enabledSwitch.checked = false;
                return;
            }
            const previous = enabled();
            try { await persist({ visualReferenceAlbumEnabled: next }); }
            catch (error) { enabledSwitch.checked = previous; root.showToast?.(error.message); }
        });
        imageSwitch.addEventListener('change', async () => {
            const previous = mainImagesApproved();
            const identity = root.UvUVisualMemoryContext?.modelIdentity();
            if (imageSwitch.checked && !identity) {
                imageSwitch.checked = false;
                root.showToast?.('请先保存主 API 和模型，再允许附图。');
                return;
            }
            try {
                await persist({ visualReferenceImageModelEnabled: imageSwitch.checked,
                    visualImageModelApproval: imageSwitch.checked ? identity : '' });
            } catch (error) { imageSwitch.checked = previous; root.showToast?.(error.message); }
        });

        async function render() {
            const identity = ownerKey(), version = ++renderVersion;
            const records = await getTable().toArray();
            if (version !== renderVersion || identity !== ownerKey()) return;
            const liveOwner = root.UvUVisualMemoryStorage.referenceOwnerFilter(root.db?.myPersonaPresets);
            const current = records.filter(record => record.ownerKey === identity && liveOwner(record));
            const deleted = records.filter(record => !liveOwner(record));
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = '';
            rowUrls.forEach(url => URL.revokeObjectURL(url));
            rowUrls = [];
            listRoot.replaceChildren();
            if (identity === DEFAULT_IDENTITY) {
                const hint = document.createElement('p');
                hint.className = 'visual-reference-empty';
                hint.textContent = '默认相册只用于仍使用默认昵称、头像和空人设的聊天。若已修改这些设定，请先建立用户人设并在聊天中选用，再将参考照片加入该人设的相册。';
                listRoot.append(hint);
            }
            for (const record of current) {
                const row = document.createElement('div');
                row.className = 'visual-reference-row';
                const image = document.createElement('img');
                image.alt = '';
                if (record.thumbnail instanceof Blob) {
                    image.src = URL.createObjectURL(record.thumbnail);
                    rowUrls.push(image.src);
                }
                const info = document.createElement('div');
                info.className = 'visual-reference-row-info';
                const title = document.createElement('strong');
                title.textContent = record.tags.join(' · ');
                const note = document.createElement('span');
                note.textContent = record.note || '无备注';
                info.append(title, note);
                const enabledLabel = document.createElement('label');
                enabledLabel.className = 'visual-reference-enabled-row';
                const toggle = document.createElement('input');
                toggle.type = 'checkbox';
                toggle.checked = record.enabled === true;
                toggle.setAttribute('aria-label', `启用${record.tags.join('、')}`);
                toggle.addEventListener('change', async () => { await setEnabled(record.refId, toggle.checked); });
                enabledLabel.append(toggle, document.createTextNode('启用'));
                const removeButton = document.createElement('button');
                removeButton.type = 'button';
                removeButton.className = 'visual-reference-delete';
                removeButton.textContent = '删除';
                removeButton.addEventListener('click', async () => {
                    await remove(record.refId);
                    await render();
                });
                const editButton = document.createElement('button');
                editButton.type = 'button';
                editButton.className = 'visual-reference-edit';
                editButton.textContent = '编辑';
                editButton.addEventListener('click', () => {
                    const editor = document.createElement('form');
                    editor.className = 'visual-reference-editor';
                    const tagField = document.createElement('input');
                    tagField.type = 'text';
                    tagField.maxLength = 40;
                    tagField.value = record.tags.join('，');
                    tagField.setAttribute('aria-label', '编辑标签');
                    const noteField = document.createElement('textarea');
                    noteField.maxLength = 240;
                    noteField.value = record.note || '';
                    noteField.rows = 2;
                    noteField.setAttribute('aria-label', '编辑备注');
                    const saveButton = document.createElement('button');
                    saveButton.type = 'submit';
                    saveButton.textContent = '保存';
                    const cancelButton = document.createElement('button');
                    cancelButton.type = 'button';
                    cancelButton.textContent = '取消';
                    cancelButton.addEventListener('click', () => editor.remove());
                    editor.append(tagField, noteField, saveButton, cancelButton);
                    editor.addEventListener('submit', async event => {
                        event.preventDefault();
                        const tags = [...new Set(tagField.value.split(/[，,\n]/).map(value => value.trim()).filter(Boolean))];
                        if (!tags.length || tags.length > 8 || tags.some(tag => tag.length > 12)) return root.showToast?.('标签需为 1 到 8 个，每个不超过 12 个字');
                        await getTable().update(record.refId, { tags, note: noteField.value.trim().slice(0, 240) });
                        await render();
                    });
                    row.after(editor);
                    tagField.focus();
                });
                row.append(image, info, enabledLabel, editButton, removeButton);
                listRoot.append(row);
            }
            if (!listRoot.childElementCount) {
                const empty = document.createElement('p');
                empty.className = 'visual-reference-empty';
                empty.textContent = '当前人设还没有参考照片';
                listRoot.append(empty);
            }
            if (deleted.length) {
                const management = document.createElement('details');
                const heading = document.createElement('summary');
                heading.textContent = '已删除人设保留的照片（' + deleted.length + '）';
                const description = document.createElement('p');
                description.textContent = '这些照片仍在本机，可在此查看或删除。分类备份不会包含这些照片。';
                management.append(heading, description);
                for (const record of deleted) {
                    const row = document.createElement('div');
                    row.className = 'visual-reference-row';
                    const image = document.createElement('img');
                    image.alt = '';
                    if (record.thumbnail instanceof Blob) {
                        image.src = URL.createObjectURL(record.thumbnail);
                        rowUrls.push(image.src);
                    }
                    const label = document.createElement('span');
                    label.textContent = (record.tags || []).join(' · ') || '参考照片';
                    const removeButton = document.createElement('button');
                    removeButton.type = 'button';
                    removeButton.className = 'visual-reference-delete';
                    removeButton.textContent = '删除';
                    removeButton.addEventListener('click', async () => {
                        if (!confirm('删除这张保留在本机的参考照片？')) return;
                        try { await remove(record.refId); await render(); }
                        catch (error) { root.showToast?.(error.message); }
                    });
                    row.append(image, label, removeButton);
                    management.append(row);
                }
                listRoot.append(management);
            }
        }

        root.addEventListener?.('uvu:active-persona-changed', () => {
            enabledSwitch.checked = enabled();
            imageSwitch.checked = mainImagesApproved();
            render().catch(error => root.showToast?.(`参考相册读取失败：${error.message}`));
        });

        fileInput.addEventListener('change', () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            const file = fileInput.files?.[0];
            previewRoot.replaceChildren();
            if (!file) return;
            previewUrl = URL.createObjectURL(file);
            const image = document.createElement('img');
            image.src = previewUrl;
            image.alt = '待保存的参考照片预览';
            previewRoot.append(image);
        });

        saveButton.addEventListener('click', async () => {
            const file = fileInput.files?.[0];
            const tags = [...panel.querySelectorAll('[data-reference-tag]:checked')].map(input => input.value);
            const customTags = String(customTagsInput.value || '').split(/[，,\n]/).map(value => value.trim()).filter(Boolean);
            if (customTags.length > 3) return root.showToast?.('最多添加 3 个自定义标签');
            if (customTags.some(tag => tag.length > 12)) return root.showToast?.('自定义标签请控制在 12 个字以内');
            try {
                await add(file, [...tags, ...customTags], noteInput.value);
                fileInput.value = '';
                panel.querySelectorAll('[data-reference-tag]').forEach(input => { input.checked = false; });
                customTagsInput.value = '';
                noteInput.value = '';
                previewRoot.replaceChildren();
                if (previewUrl) URL.revokeObjectURL(previewUrl);
                previewUrl = '';
                await render();
                root.showToast?.('参考照片已保存到当前人设');
            } catch (error) { root.showToast?.(error.message || '参考照片保存失败'); }
        });

        render().catch(error => root.showToast?.(`参考相册读取失败：${error.message}`));
    }

    root.UvUVisualReferenceAlbum = Object.freeze({
        PRESET_TAGS, enabled, ownerKey, detectIntent, selectBest, formatReference, prepare, apply,
        add, list, setEnabled, remove, setupSettingsPanel
    });
})(globalThis);
