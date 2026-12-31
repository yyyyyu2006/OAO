(function () {
    'use strict';

    const screen = document.getElementById('uvu-otome-screen');
    const root = screen?.querySelector('.uvu-otome-root');
    if (!root) return;

    let projectId = 'demo-rain', projectGeneration = '';
    let loadRevision = 0;
    const scenes = {
        start: { name: '旁白', text: '雨停在傍晚，车站的钟慢慢走向六点。你在长椅旁发现一张被雨水打湿的车票。', next: 'meet' },
        meet: { name: '沈砚', text: '「是我的票。谢谢你，差一点就赶不上了。」他接过车票，抬眼看向你。', next: 'choice' },
        choice: { name: '旁白', text: '他停在原地，像是在等你的回答。', choices: [
            { id: 'book', text: '问他是否愿意一起去书店', next: 'book', effects: { variables: { affection_shenyan: 5 } } },
            { id: 'farewell', text: '微笑着向他道别', next: 'station' },
            { id: 'map', text: '先去附近走走', next: 'evening_map' }
        ] },
        evening_map: { name: '地图 · 旧车站周边', text: '傍晚还有一些时间。选择地点会消耗行动点并推进时段。', type: 'map' },
        book: { name: '沈砚', text: '「好啊。书店的灯还亮着，我们慢慢走。」', next: 'station_cg' },
        station_cg: { name: '回忆 · 车站初遇', text: '雨后的车站亮起一盏盏灯，这段相遇已收进图鉴。', type: 'cg', cgId: 'station-first-meeting', next: 'good' },
        station: { name: '旁白', text: '列车驶入车站。你们约定，下次有机会再见。', next: 'end' },
        good: { name: '结局 · 雨停以后', text: '你们沿着亮起灯的街道并肩走去。', ending: true },
        end: { name: '结局 · 下一站', text: '车窗外的雨痕渐渐消失，故事暂时停在这里。', ending: true }
    };

    const demoProject = {
        schema: 'uvuvn-1',
        metadata: { id: projectId, version: 1, title: '雨停以后', author: 'OωO', tags: ['日乙', '都市'], coverId: 'uvu-default', description: '一张被雨水打湿的车票，一次发生在傍晚的相遇。你的选择会让故事走向不同的结局。' },
        media: [
            { id: 'uvu-default', kind: 'image', src: 'assets/home/default-avatar.jpg' },
            { id: 'station-first-meeting', kind: 'cg', src: 'assets/home/default-avatar.jpg', title: '车站初遇' }
        ],
        characters: [{ id: 'shenyan', name: '沈砚', portraitId: 'uvu-default' }],
        entryNode: 'start',
        variables: {
            affection_shenyan: { type: 'number', initial: 0, min: 0, max: 100, label: '沈砚好感' },
            trust: { type: 'number', initial: 1, min: 0, max: 100, label: '信任' }
        },
        flags: [
            { id: 'visited_bookshop', label: '去过书店' },
            { id: 'found_truth', label: '发现旧站线索' }
        ],
        items: [{ id: 'truth', label: '旧站线索', description: '一段被遗忘的车站记录。', maxCount: 1 }],
        clock: { initialDay: 1, periods: ['上午', '下午', '傍晚'], initialActionPoints: 2, maxActionPoints: 2 },
        routeRules: [{ id: 'rain-he', priority: 100, when: { all: [
            { compare: { path: 'vars.affection_shenyan', op: '>=', value: 10 } },
            { hasItem: 'truth' }
        ] }, target: 'good' }],
        nodes: [
            { id: 'start', type: 'dialogue', text: scenes.start.text, speakerId: '旁白', next: 'meet' },
            { id: 'meet', type: 'dialogue', text: scenes.meet.text, speakerId: '沈砚', next: 'choice' },
            { id: 'choice', type: 'choice', text: scenes.choice.text, choices: scenes.choice.choices },
            { id: 'evening_map', type: 'map', text: scenes.evening_map.text, locations: [
                { id: 'bookshop', title: '街角书店', description: '灯还亮着，老板记得那张旧车票。', next: 'book', apCost: 1, once: true,
                    effects: { variables: { affection_shenyan: 1, trust: 1 }, flagsAdd: ['visited_bookshop'] } },
                { id: 'platform', title: '旧站月台', description: '你们沿着站台走了一圈。', next: 'station', apCost: 1, once: true,
                    effects: { variables: { trust: 2 } } },
                { id: 'archive', title: '站务档案室', description: '一页旧记录解释了车票背面的日期。', next: 'good', apCost: 1, once: true,
                    condition: { compare: { path: 'vars.trust', op: '>=', value: 1 } },
                    effects: { variables: { affection_shenyan: 10, trust: 3 }, flagsAdd: ['found_truth'], itemsAdd: [{ id: 'truth', count: 1 }] } }
            ] },
            { id: 'book', type: 'dialogue', text: scenes.book.text, speakerId: 'shenyan', portraitId: 'uvu-default', next: 'station_cg' },
            { id: 'station_cg', type: 'cg', text: scenes.station_cg.text, cgId: 'station-first-meeting', next: 'good' },
            { id: 'station', type: 'dialogue', text: scenes.station.text, speakerId: '旁白', next: 'end' },
            { id: 'good', type: 'ending', title: scenes.good.name, text: scenes.good.text, endingType: 'HE' },
            { id: 'end', type: 'ending', title: scenes.end.name, text: scenes.end.text, endingType: 'BE' }
        ]
    };

    let activeProject = demoProject;
    let state = null;
    let view = 'shelf';
    let autoTimer = null;
    let typingTimer = null;
    let typingState = { key: '', progress: 0, complete: false };
    let activeFilter = '全部';
    let playback = null;
    let playbackSettings = loadPlaybackSettings();
    let glassOpacity = 56;
    let improveLegibility = false;
    let workshopProject = null;
    let workshopStep = 0;
    let galleryTab = 'CG';
    let aiBusy = false;
    let proposalBusy = false;
    const audioPlayers = { bgm: null, sfx: null, voice: null };
    const audioMediaIds = { bgm: '', sfx: '', voice: '' };
    const unlockRecorded = new Set();
    const coverPath = 'assets/home/default-avatar.jpg';

    function slotId(slot) {
        if (slot === 'auto' || slot === 'quick') return slot;
        return `manual-${slot}`;
    }

    function newRunId() {
        return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    }

    function sceneFor(project, nodeId, runtimeNodes = state?.runtimeNodes) {
        const node = [...(project?.nodes || []), ...(runtimeNodes || [])].find(item => item.id === nodeId);
        if (!node) return null;
        const demonstration = project.metadata.id === 'demo-rain' ? scenes[nodeId] : null;
        const character = (project.characters || []).find(item => item.id === node.speakerId);
        return {
            ...demonstration,
            ...node,
            name: demonstration?.name || character?.name || node.speakerId || (node.type === 'ending' ? node.title : node.type === 'map' ? '地图' : '旁白'),
            ending: node.type === 'ending' || demonstration?.ending
        };
    }

    function currentNode() {
        return sceneFor(activeProject, state?.nodeId);
    }

    function mediaSource(project, mediaId, fallback = coverPath) {
        const item = (project?.media || []).find(entry => entry.id === mediaId);
        const source = item?.dataUrl || item?.src;
        if (typeof source === 'string' && (/^assets\/[a-zA-Z0-9_./-]+$/.test(source) || /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(source) || /^https:\/\//i.test(source))) return source;
        return fallback;
    }

    function audioSource(project, mediaId) {
        const item = (project?.media || []).find(entry => entry.id === mediaId);
        const source = item?.dataUrl || item?.src;
        if (typeof source === 'string' && (/^data:audio\/(?:mpeg|ogg|wav|webm|mp4|aac);base64,[a-zA-Z0-9+/=]+$/.test(source)
            || /^assets\/(?!.*\.\.\/)[a-zA-Z0-9_./-]+$/.test(source) || /^https:\/\//i.test(source))) return source;
        return '';
    }

    function stopAudio() {
        Object.keys(audioPlayers).forEach(kind => {
            audioPlayers[kind]?.pause();
            audioPlayers[kind] = null;
            audioMediaIds[kind] = '';
        });
    }

    function playAudio(kind, mediaId) {
        const source = audioSource(activeProject, mediaId);
        if (!source || playbackSettings.audioMuted) return false;
        if (kind === 'bgm' && audioPlayers.bgm && audioMediaIds.bgm === mediaId && !audioPlayers.bgm.paused) return true;
        audioPlayers[kind]?.pause();
        const player = new Audio(source);
        player.volume = playbackSettings[`${kind}Volume`];
        player.loop = kind === 'bgm';
        audioPlayers[kind] = player;
        audioMediaIds[kind] = mediaId;
        player.play().catch(() => showToast('音频无法播放，请检查文件格式或浏览器支持。'));
        return true;
    }

    function maybePlayNodeBgm() {
        const scene = currentNode();
        if (playbackSettings.autoBgm && scene?.bgmId) playAudio('bgm', scene.bgmId);
    }

    function applyAudioVolume() {
        Object.entries(audioPlayers).forEach(([kind, player]) => {
            if (player) player.volume = playbackSettings.audioMuted ? 0 : playbackSettings[`${kind}Volume`];
        });
    }

    function projectCover(project = activeProject) {
        return mediaSource(project, project?.metadata?.coverId, coverPath);
    }

    function currentArtwork() {
        const current = currentNode();
        const speaker = activeProject.characters?.find(character => character.id === current?.speakerId);
        const mediaId = current?.cgId || current?.backgroundId || current?.portraitId || speaker?.portraitId;
        return mediaSource(activeProject, mediaId, projectCover(activeProject));
    }

    function projectDefinition(record) {
        const { id, projectId: ignoredProjectId, updatedAt, installed, installGeneration, ...project } = record || {};
        return structuredClone(project);
    }

    function selectProject(project) {
        const generation = project.installGeneration || '';
        if (projectId !== project.metadata.id || projectGeneration !== generation || state?.preview) state = null;
        activeProject = projectDefinition(project);
        projectId = project.metadata.id;
        projectGeneration = generation;
        openView('detail');
    }

    function createDraft() {
        const id = `story-${Date.now().toString(36)}`;
        workshopProject = {
            schema: 'uvuvn-1',
            metadata: { id, version: 1, title: '未命名作品', author: '', description: '', tags: ['原创'] },
            entryNode: 'start',
            variables: {}, flags: [], items: [], routeRules: [], chapters: [{ id: 'chapter-1', title: '序章' }],
            clock: { initialDay: 1, periods: ['上午', '下午', '傍晚'], initialActionPoints: 2, maxActionPoints: 2 },
            nodes: [
                { id: 'start', type: 'dialogue', speakerId: '', text: '在这里写下故事的开场。', next: 'ending' },
                { id: 'ending', type: 'ending', endingId: 'ending-1', endingType: '普通结局', title: '序章结束', text: '在这里写下结尾。' }
            ],
            media: [], settings: { outline: '', aiEnabled: false, aiMode: 'offline', prompts: {} }
        };
        activeProject = workshopProject;
        projectId = id;
        workshopStep = 0;
        openView('workshop');
    }

    async function openDrafts() {
        const { panel, body, status } = openSheet('我的草稿', '返回书架');
        body.classList.add('uvu-otome-slot-list');
        status.textContent = '仅显示尚未发布的本地作品。';
        try {
            const projects = await window.UvUOtomeStorage.listProjects();
            if (!panel.open) return;
            const drafts = projects.filter(project => project.installed === false)
                .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            if (!drafts.length) {
                body.append(element('p', 'uvu-otome-empty', '还没有保存的草稿。'));
                return;
            }
            for (const project of drafts) {
                const item = button('', () => {
                    workshopProject = projectDefinition(project);
                    activeProject = workshopProject;
                    projectId = project.metadata.id;
                    workshopStep = 0;
                    panel.close();
                    openView('workshop');
                }, 'pencil', 'uvu-otome-draft-item');
                item.setAttribute('aria-label', `继续编辑草稿 ${project.metadata.title || '未命名作品'}`);
                item.append(element('strong', '', project.metadata.title || '未命名作品'),
                    element('small', '', `上次保存 ${new Date(project.updatedAt || Date.now()).toLocaleString()}`));
                body.append(item);
            }
        } catch (_) {
            status.textContent = '草稿列表读取失败，请检查本地存储。';
        }
    }

    async function importPackageFile(event) {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (file.size > window.UvUOtomeEngine.MAX_PACKAGE_BYTES) { showToast('剧本包超过 10 MiB，尚未导入。'); return; }
        try {
            const project = window.UvUOtomeEngine.parsePackage(await file.text());
            const saved = await window.UvUOtomeStorage.importProject(project);
            showToast(`已导入《${saved.metadata.title}》`);
            openView('shelf');
        } catch (error) { showToast(error.message || '剧本包导入失败。'); }
    }

    async function importCoverImage(event) {
        const input = event.currentTarget;
        const file = input.files?.[0];
        const characterId = input.dataset.characterId || '';
        input.value = '';
        if (!file) return;
        if (!file.type.startsWith('image/') || file.size > 12 * 1024 * 1024) { showToast('请选择 12 MiB 以内的图片文件。'); return; }
        try {
            const bitmap = await createImageBitmap(file);
            if (bitmap.width > 10000 || bitmap.height > 10000 || bitmap.width * bitmap.height > 40000000) {
                bitmap.close();
                throw new Error('图片尺寸过大，请先缩小图片。');
            }
            const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            const dataUrl = canvas.toDataURL('image/webp', 0.82);
            if (dataUrl.length > 2 * 1024 * 1024) throw new Error('压缩后图片仍超过 2 MiB，请换一张图片。');
            const mediaId = characterId ? `portrait-${characterId}` : 'creator-cover';
            workshopProject.media = (workshopProject.media || []).filter(item => item.id !== mediaId);
            workshopProject.media.push({ id: mediaId, kind: characterId ? 'portrait' : 'image', dataUrl, title: file.name.slice(0, 100) });
            if (characterId) {
                const character = workshopProject.characters.find(item => item.id === characterId);
                if (character) character.portraitId = mediaId;
                showToast('角色立绘已压缩加入草稿。');
            } else {
                workshopProject.metadata.coverId = mediaId;
                if (workshopProject.characters?.[0]) workshopProject.characters[0].portraitId = mediaId;
                showToast('封面与主角展示图已压缩加入草稿。');
            }
            render();
        } catch (error) { showToast(error.message || '图片读取失败。'); }
    }

    async function importWorkshopMedia(event) {
        const input = event.currentTarget;
        const file = input.files?.[0];
        const kind = input.dataset.mediaKind || '';
        input.value = '';
        if (!file) return;
        if ((workshopProject.media || []).length >= 200) { showToast('一部作品最多保存 200 个媒体资源。'); return; }

        try {
            let dataUrl;
            if (['background', 'cg', 'portrait'].includes(kind)) {
                if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
                    throw new Error('图片需为 PNG、JPG 或 WebP，且不超过 12 MiB。');
                }
                const bitmap = await createImageBitmap(file);
                if (bitmap.width > 10000 || bitmap.height > 10000 || bitmap.width * bitmap.height > 40000000) {
                    bitmap.close();
                    throw new Error('图片尺寸过大，请先缩小图片。');
                }
                const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                bitmap.close();
                dataUrl = canvas.toDataURL('image/webp', 0.82);
                if (dataUrl.length > 3 * 1024 * 1024) throw new Error('压缩后的单张图片不能超过 2 MiB。');
            } else {
                const audioTypes = ['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4', 'audio/aac'];
                if (!['bgm', 'sfx', 'voice'].includes(kind) || !audioTypes.includes(file.type) || file.size > 4 * 1024 * 1024) {
                    throw new Error('音频需为 MP3、OGG、WAV、WebM、MP4 或 AAC，且不超过 4 MiB。');
                }
                dataUrl = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ''));
                    reader.onerror = () => reject(new Error('音频读取失败。'));
                    reader.readAsDataURL(file);
                });
            }

            const baseId = `media-${Date.now().toString(36)}`;
            const title = file.name.replace(/[\u0000-\u001f]/g, '').slice(0, 100) || baseId;
            workshopProject.media ||= [];
            workshopProject.media.push({ id: baseId, kind, title, dataUrl });
            const validation = window.UvUOtomeEngine.validateProject(workshopProject);
            if (!validation.valid) {
                workshopProject.media.pop();
                throw new Error(validation.errors[0] || '资源超过作品包容量限制。');
            }
            showToast('资源已加入本地草稿。');
            render();
        } catch (error) { showToast(error.message || '媒体资源无法加入草稿。'); }
    }

    function removeWorkshopMedia(mediaId) {
        const referenced = workshopProject.metadata?.coverId === mediaId
            || (workshopProject.characters || []).some(character => character.portraitId === mediaId)
            || (workshopProject.nodes || []).some(node => [node.portraitId, node.backgroundId, node.cgId, node.bgmId, node.sfxId, node.voiceId].includes(mediaId));
        if (referenced) { showToast('这个资源仍被剧情或角色使用，请先解除引用。'); return; }
        workshopProject.media = (workshopProject.media || []).filter(item => item.id !== mediaId);
        render();
    }

    async function exportActiveProject() {
        try {
            const content = await window.UvUOtomeStorage.exportProject(projectId);
            const blob = new Blob([content], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = element('a', '');
            link.href = url;
            link.download = `${activeProject.metadata.title.replace(/[\\/:*?"<>|]/g, '_')}.json`;
            link.click();
            URL.revokeObjectURL(url);
            showToast('作品剧本包已导出，不含游玩存档。');
        } catch (error) { showToast(error.message || '导出失败。'); }
    }

    async function removeFromShelf() {
        if (projectId === 'demo-rain') return;
        try {
            await window.UvUOtomeStorage.setInstalled(projectId, false);
            showToast('已从书架移出，作品和存档仍保留在本机。');
            openView('shelf');
        } catch (error) { showToast(error.message || '移出书架失败。'); }
    }

    async function confirmDeleteProject() {
        if (projectId === 'demo-rain') return;
        const saves = await dexieDB.otomeSaves.where('projectId').equals(projectId).count();
        const { body, status } = openSheet('永久删除作品', '取消');
        body.append(element('p', '', `将删除《${activeProject.metadata.title}》、${saves} 个本地存档、图鉴记录和作品图片。此操作无法撤回。`));
        const remove = button('永久删除本作品', async () => {
            remove.disabled = true;
            try {
                await window.UvUOtomeStorage.removeProject(projectId);
                panel.close();
                showToast('作品与关联数据已删除。');
                openView('shelf');
            } catch (error) { status.textContent = error.message || '删除失败。'; remove.disabled = false; }
        }, 'trash-2', 'uvu-otome-danger-button');
        body.append(remove);
        const panel = root.querySelector('.uvu-otome-sheet');
    }

    function affectionValue() {
        if (state?.vars?.affection_shenyan !== undefined) return state.vars.affection_shenyan;
        return Object.values(state?.vars || {})[0] ?? 0;
    }

    function primaryStatLabel() {
        if (activeProject.variables?.affection_shenyan) return activeProject.variables.affection_shenyan.label || '好感';
        const [id, definition] = Object.entries(activeProject.variables || {})[0] || [];
        return definition?.label || id || '好感';
    }

    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    function button(label, action, iconName, className = '') {
        const node = element('button', `uvu-otome-button ${className}`.trim());
        node.type = 'button';
        node.setAttribute('aria-label', label);
        if (iconName && window.UvULucide?.[iconName]) {
            const template = document.createElement('template');
            template.innerHTML = window.UvULucide[iconName];
            const svg = template.content.firstElementChild;
            svg.setAttribute('aria-hidden', 'true');
            node.append(svg);
        }
        node.append(document.createTextNode(label));
        node.addEventListener('click', action);
        return node;
    }

    function header(title, back, action) {
        const bar = element('header', 'uvu-otome-header');
        const backButton = button('返回', back, 'chevron-left', 'uvu-otome-icon-button');
        const titleNode = element('h1', '', title);
        const actionButton = action || element('span', 'uvu-otome-header-spacer');
        bar.append(backButton, titleNode, actionButton);
        return bar;
    }

    function stopAuto() {
        window.clearTimeout(autoTimer);
        autoTimer = null;
    }

    function stopTyping() {
        window.clearTimeout(typingTimer);
        typingTimer = null;
    }

    function loadPlaybackSettings() {
        const fallback = { typingInterval: 22, autoDelay: 2200, instantText: false, audioMuted: false, autoBgm: false, bgmVolume: 0.45, sfxVolume: 0.7, voiceVolume: 0.8 };
        try {
            const saved = JSON.parse(localStorage.getItem('uvu-otome-playback-v1') || '{}');
            return {
                typingInterval: Number.isFinite(saved.typingInterval) ? Math.max(5, Math.min(100, saved.typingInterval)) : fallback.typingInterval,
                autoDelay: Number.isFinite(saved.autoDelay) ? Math.max(500, Math.min(10000, saved.autoDelay)) : fallback.autoDelay,
                instantText: saved.instantText === true,
                audioMuted: saved.audioMuted === true,
                autoBgm: saved.autoBgm === true,
                bgmVolume: Number.isFinite(saved.bgmVolume) ? Math.max(0, Math.min(1, saved.bgmVolume)) : fallback.bgmVolume,
                sfxVolume: Number.isFinite(saved.sfxVolume) ? Math.max(0, Math.min(1, saved.sfxVolume)) : fallback.sfxVolume,
                voiceVolume: Number.isFinite(saved.voiceVolume) ? Math.max(0, Math.min(1, saved.voiceVolume)) : fallback.voiceVolume
            };
        } catch (_) { return fallback; }
    }

    function persistPlaybackSettings() {
        try { localStorage.setItem('uvu-otome-playback-v1', JSON.stringify(playbackSettings)); } catch (_) {}
    }

    function isAnimatedLine(scene) {
        return ['dialogue', 'choice', 'cg'].includes(scene?.type) && !scene?.ending;
    }

    function lineKey(scene) {
        return `${state?.runId || ''}:${scene?.id || ''}`;
    }

    function isLineComplete(scene) {
        return !isAnimatedLine(scene) || state?.readNodeIds?.includes(scene.id)
            || (typingState.key === lineKey(scene) && typingState.complete);
    }

    function revealLine(scene) {
        if (!isAnimatedLine(scene)) return true;
        stopTyping();
        typingState = { key: lineKey(scene), progress: String(scene.text || '').length, complete: true };
        const output = root.querySelector('.uvu-otome-dialogue-text');
        if (output) output.textContent = scene.text || '';
        return false;
    }

    function renderLine(scene, output) {
        const content = String(scene.text || '');
        const key = lineKey(scene);
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (typingState.key !== key) typingState = { key, progress: 0, complete: false };
        if (playbackSettings.instantText || reducedMotion || state.readNodeIds.includes(scene.id)) {
            typingState.progress = content.length;
            typingState.complete = true;
            output.textContent = content;
            return;
        }
        output.textContent = content.slice(0, typingState.progress);
        if (typingState.complete || !content.length) {
            typingState.complete = true;
            return;
        }
        const glyphs = typeof Intl.Segmenter === 'function'
            ? Array.from(new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(content), part => part.segment)
            : Array.from(content);
        const step = Math.max(1, Math.ceil(glyphs.length / 180));
        let index = 0, offset = 0;
        while (offset < typingState.progress && index < glyphs.length) offset += glyphs[index++].length;
        const tick = () => {
            if (!output.isConnected || typingState.key !== key) return;
            let pause = 0;
            for (let i = 0; i < step && index < glyphs.length; i++) {
                const glyph = glyphs[index++];
                offset += glyph.length;
                if (/[。！？!?…]/u.test(glyph)) { pause = 95; break; }
                if (/[，、,；：]/u.test(glyph)) { pause = 45; break; }
            }
            typingState.progress = offset;
            output.textContent = content.slice(0, offset);
            if (offset >= content.length) { typingState.complete = true; stopTyping(); }
            else typingTimer = window.setTimeout(tick, playbackSettings.typingInterval + pause);
        };
        typingTimer = window.setTimeout(tick, playbackSettings.typingInterval);
    }

    function reset() {
        stopAuto();
        stopTyping();
        state = window.UvUOtomeEngine.createState(activeProject, newRunId());
        maybePlayNodeBgm();
    }

    function showToast(message) {
        const toast = root.querySelector('.uvu-otome-toast') || element('div', 'uvu-otome-toast');
        toast.textContent = message;
        if (!toast.isConnected) root.append(toast);
        toast.classList.add('is-visible');
        window.clearTimeout(toast.hideTimer);
        toast.hideTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 1800);
    }

    async function save(slot, status = null) {
        if (!state) return;
        if (state.preview) {
            showToast('试玩进度不会写入正式存档。');
            return false;
        }
        const validation = window.UvUOtomeEngine.validateState(state, activeProject);
        if (!validation.valid) {
            const message = `存档状态无效：${validation.errors[0]}`;
            if (status) status.textContent = message;
            else showToast(message);
            return false;
        }
        try {
            const id = slotId(slot);
            const scene = currentNode();
            const chapter = activeProject.chapters?.find(item => item.id === scene?.chapterId);
            const speaker = activeProject.characters?.find(item => item.id === scene?.speakerId);
            await window.UvUOtomeStorage.saveState(projectId, state.runId, id, state, {
                installGeneration: projectGeneration,
                chapterId: scene?.chapterId,
                locationId: scene?.location || state.clock.period,
                thumbnailRef: scene?.cgId || scene?.backgroundId || scene?.portraitId || speaker?.portraitId || activeProject.metadata.coverId,
                summary: {
                    chapter: chapter?.title || scene?.title || scene?.name || '',
                    node: scene?.id || state.nodeId,
                    day: state.clock.day,
                    period: state.clock.period,
                    variables: Object.fromEntries(Object.entries(state.vars).slice(0, 4))
                }
            });
            return true;
        } catch (error) {
            const message = error?.message?.startsWith('作品已删除') ? error.message : '保存失败，请检查设备存储空间。';
            if (status) status.textContent = message;
            else showToast(message);
            return false;
        }
    }

    async function load(slot, startIfEmpty = false, panel = null, selectedRunId) {
        const revision = ++loadRevision;
        const origin = root.firstElementChild;
        const forProject = projectId;
        const current = () => revision === loadRevision && projectId === forProject
            && root.firstElementChild === origin && screen.classList.contains('active') && (!panel || panel.open);
        try {
            let row;
            if (slot === 'auto' && !state && selectedRunId === undefined) row = await window.UvUOtomeStorage.latestAutoSave(forProject);
            else {
                const runId = selectedRunId ?? (state?.runId || (await window.UvUOtomeStorage.latestAutoSave(forProject))?.runId
                    || (await window.UvUOtomeStorage.latestSave(forProject))?.runId || '');
                if (!current()) return;
                row = await window.UvUOtomeStorage.readState(forProject, runId, slotId(slot));
                if (selectedRunId && row?.migratedFrom) row = null;
            }
            if (!current()) return;
            if (row && !row.state?.schemaVersion && row.projectId === forProject) {
                row = window.UvUOtomeEngine.migrateLegacySave(row, row.runId || newRunId());
            }
            if (!row && startIfEmpty) {
                reset();
                openView('play');
                return;
            }
            if (!row || !row.state || !sceneFor(activeProject, row.state.nodeId, row.state.runtimeNodes) || !Array.isArray(row.state.history) || !Array.isArray(row.state.readNodeIds)) {
                if (panel) panel.querySelector('.uvu-otome-sheet-status').textContent = '这个位置还没有可用存档。';
                else showToast('这个位置还没有可用存档。');
                return;
            }
            const validation = window.UvUOtomeEngine.validateState(row.state, activeProject);
            if (!validation.valid) {
                const message = `这个存档与当前作品不兼容：${validation.errors[0]}`;
                if (panel) panel.querySelector('.uvu-otome-sheet-status').textContent = message;
                else showToast(message);
                return;
            }
            stopAuto();
            playback = null;
            state = structuredClone(row.state);
            view = 'play';
            maybePlayNodeBgm();
            render();
        } catch (error) {
            if (!current()) return;
            if (panel) panel.querySelector('.uvu-otome-sheet-status').textContent = '读取存档失败。';
            else showToast('读取存档失败。');
        }
    }

    function advance(next, amount = 0, selectedChoice = null) {
        if (!sceneFor(activeProject, next)) return;
        if (!isLineComplete(currentNode())) {
            revealLine(currentNode());
            return;
        }
        const choice = selectedChoice || currentNode()?.choices?.find(item => item.next === next);
        const effects = selectedChoice?.effects || choice?.effects || (amount ? { variables: { affection_shenyan: amount } } : {});
        try {
            const previousNode = state.nodeId;
            const nextScene = sceneFor(activeProject, next);
            state = window.UvUOtomeEngine.commitAction(state, { nextNodeId: next, choiceId: choice?.id, text: nextScene?.text, effects }, activeProject);
            if (nextScene?.type === 'map') state.mapReturnNode = previousNode;
        } catch (error) {
            showToast(error.message || '剧情状态更新失败。');
            return;
        }
        persistUnlock(state.nodeId);
        void save('auto');
        maybePlayNodeBgm();
        render();
        const continuation = currentNode();
        if (continuation?.type === 'ai' && (state.runtimeNodes || []).some(node => node.id === continuation.id)) {
            void runRealtimeScene(continuation);
        }
    }

    function persistUnlock(nodeId) {
        if (state?.preview) return;
        const scene = sceneFor(activeProject, nodeId);
        if (!scene || (!scene.ending && scene.type !== 'cg')) return;
        const key = `${projectId}:${scene.type}:${scene.cgId || scene.endingId || nodeId}`;
        if (unlockRecorded.has(key)) return;
        unlockRecorded.add(key);
        const kind = scene.type === 'cg' ? 'cgs' : 'endings';
        window.UvUOtomeStorage.unlock(projectId, kind, scene.cgId || scene.endingId || nodeId, projectGeneration).catch(error => {
            unlockRecorded.delete(key);
            showToast(error?.message?.startsWith('作品已删除') ? error.message : '图鉴记录保存失败。');
        });
    }

    async function runRealtimeScene(node) {
        if (aiBusy) return;
        if (state?.preview) { showToast('工坊试玩不会调用模型。'); return; }
        if (!activeProject.settings?.aiEnabled || activeProject.settings.aiMode !== 'live') {
            showToast('请先在本作品工坊中开启实时 AI 演绎。');
            return;
        }
        if (!node.next || !sceneFor(activeProject, node.next)) { showToast('这个 AI 节点没有有效的返回剧情目标。'); return; }
        const turn = Number.isInteger(node.turn) ? node.turn : 1;
        const maxTurns = Number.isInteger(node.maxTurns) ? node.maxTurns : 3;
        const returnNodeId = node.returnNodeId || node.next;
        if (turn < 1 || turn > maxTurns || maxTurns > 20) { showToast('实时 AI 回合设置无效。'); return; }
        const requestState = state, requestProject = activeProject;
        aiBusy = true;
        render();
        try {
            const recent = state.history.slice(-8).map(item => ({ nodeId: item.nodeId, text: item.text }));
            const lastAction = state.history[state.history.length - 1];
            const choiceNode = lastAction?.choiceId
                ? sceneFor(activeProject, lastAction.fromNodeId, state.runtimeNodes)
                : null;
            const lastChoice = choiceNode?.choices?.find(choice => choice.id === lastAction.choiceId)?.text || '';
            const prompt = window.UvUOtomeAI.stagePrompt('realtime', activeProject, {
                goal: node.goal || '', currentNodeId: node.id, returnNodeId,
                turn, maxTurns, lastChoice,
                state: { vars: state.vars, flags: state.flags, inventory: state.inventory, clock: state.clock, routeId: state.routeId },
                recent
            });
            const output = await window.UvUOtomeAI.generateText(activeProject, prompt, { maxTokens: 1400 });
            if (view !== 'play' || state !== requestState || activeProject !== requestProject ||
                state.nodeId !== node.id || !screen.classList.contains('active')) return;
            const response = window.UvUOtomeAI.validateRealtimeResult(window.UvUOtomeAI.parseJson(output), activeProject);
            const suffix = Date.now().toString(36);
            const sceneId = `runtime-scene-${suffix}`;
            const choiceId = `runtime-choice-${suffix}`;
            const continueNodeId = turn < maxTurns ? `runtime-ai-${suffix}` : returnNodeId;
            const generated = [
                { id: sceneId, type: 'dialogue', speakerId: response.scene.speakerId, text: response.scene.text, next: choiceId },
                { id: choiceId, type: 'choice', text: '选择你的回应。', choices: response.scene.choices.map(choice => ({ ...choice, next: continueNodeId })) }
            ];
            if (turn < maxTurns) generated.push({
                id: continueNodeId, type: 'ai', goal: node.goal || '', text: '',
                turn: turn + 1, maxTurns, next: returnNodeId
            });
            state.runtimeNodes = [...(state.runtimeNodes || []), ...generated].slice(-200);
            try {
                state = window.UvUOtomeEngine.commitAction(state, {
                    nextNodeId: sceneId, text: response.scene.text, effects: response.effects
                }, activeProject);
            } catch (error) {
                state.runtimeNodes = (state.runtimeNodes || []).filter(item => !generated.some(entry => entry.id === item.id));
                throw error;
            }
            void save('auto');
            render();
        } catch (error) {
            showToast(error.message || 'AI 剧情生成失败，当前剧情状态没有改变。');
        } finally {
            aiBusy = false;
            if (currentNode()?.type === 'ai') render();
        }
    }

    function enterMap() {
        const mapNode = activeProject.nodes.find(node => node.type === 'map');
        if (!state || !mapNode || state.nodeId === mapNode.id) return;
        state.mapReturnNode = state.nodeId;
        try {
            state = window.UvUOtomeEngine.commitAction(state, { nextNodeId: mapNode.id, text: '打开地图' }, activeProject);
            void save('auto');
            render();
        } catch (error) { showToast(error.message || '地图暂时无法打开。'); }
    }

    async function visitMapLocation(locationId) {
        try {
            state = window.UvUOtomeEngine.visitLocation(state, state.nodeId, locationId, activeProject);
            persistUnlock(state.nodeId);
            await save('auto');
            maybePlayNodeBgm();
            render();
        } catch (error) { showToast(error.message || '地点访问失败。'); }
    }

    function leaveMap() {
        if (window.UvUOtomeEngine.canUndo(state)) state = window.UvUOtomeEngine.rollback(state);
        else if (state.mapReturnNode && sceneFor(activeProject, state.mapReturnNode)) state.nodeId = state.mapReturnNode;
        void save('auto');
        maybePlayNodeBgm();
        render();
    }

    function openView(next) {
        playback = null;
        if (next !== 'play') stopAudio();
        view = next;
        render();
    }

    function shelf() {
        const main = element('main', 'uvu-otome-content');
        const searchRow = element('div', 'uvu-otome-plaza-top');
        searchRow.append(button('返回手机', () => switchScreen('home-screen'), 'chevron-left', 'uvu-otome-icon-button'));
        const searchWrap = element('label', 'uvu-otome-search-wrap');
        const searchIcon = element('span', 'uvu-otome-search-icon');
        if (window.UvULucide?.search) {
            const template = document.createElement('template');
            template.innerHTML = window.UvULucide.search;
            searchIcon.append(template.content.firstElementChild);
        }
        const search = element('input', 'uvu-otome-search');
        search.type = 'search';
        search.placeholder = '搜索作品或作者';
        search.setAttribute('aria-label', '搜索作品或作者');
        searchWrap.append(searchIcon, search);
        const importInput = element('input', 'uvu-otome-file-input');
        importInput.type = 'file';
        importInput.accept = '.json,application/json';
        importInput.setAttribute('aria-label', '选择文游剧本包 JSON 文件');
        importInput.addEventListener('change', importPackageFile);
        const importButton = button('导入', () => importInput.click(), 'upload', 'uvu-otome-import-button');
        searchRow.append(searchWrap, importButton, importInput);

        const featured = button('', () => selectProject(demoProject), '', 'uvu-otome-featured');
        featured.setAttribute('aria-label', '打开推荐作品 雨停以后');
        const featuredCover = element('img', 'uvu-otome-featured-cover');
        featuredCover.src = projectCover(demoProject);
        featuredCover.alt = '';
        const featuredShade = element('span', 'uvu-otome-featured-shade');
        const featuredInfo = element('span', 'uvu-otome-featured-info');
        const featuredTags = element('span', 'uvu-otome-featured-tags');
        featuredTags.append(element('span', '', '内置示范'), element('span', '', '离线可玩'));
        const featuredTitle = element('span', 'uvu-otome-featured-title');
        featuredTitle.append(element('strong', '', '雨停以后'), element('small', '', '一场雨夜里的相遇 · 双结局'));
        featuredInfo.append(featuredTags, featuredTitle);
        featured.append(featuredCover, featuredShade, featuredInfo);

        const filters = element('div', 'uvu-otome-filters');
        ['全部', '日乙', '古风养成', '悬疑'].forEach((name) => {
            const chip = button(name, () => {
                activeFilter = name;
                filters.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === chip)));
                applyShelfFilter();
            }, '', 'uvu-otome-chip');
            chip.setAttribute('aria-pressed', String(name === activeFilter));
            filters.append(chip);
        });

        const library = element('div', 'uvu-otome-library-grid');
        const cards = [];
        const addProjectCard = project => {
            if (cards.some(item => item.dataset.projectId === project.metadata.id)) return;
            const card = button('', () => selectProject(project), '', 'uvu-otome-book');
            card.dataset.projectId = project.metadata.id;
            card.dataset.title = [project.metadata.title, project.metadata.author, ...(project.metadata.tags || [])].join(' ').toLocaleLowerCase();
            card.setAttribute('aria-label', `打开作品 ${project.metadata.title}`);
            const cover = element('img', 'uvu-otome-cover');
            cover.src = projectCover(project);
            cover.alt = '';
            const info = element('span', 'uvu-otome-book-info');
            info.append(element('strong', 'uvu-otome-book-title', project.metadata.title));
            const tags = element('span', 'uvu-otome-poster-tags');
            (project.metadata.tags || ['原创']).slice(0, 3).forEach(tag => tags.append(element('span', '', tag)));
            info.append(tags);
            const progress = element('span', 'uvu-otome-progress');
            const progressBar = element('span', '');
            progress.append(progressBar);
            const lastProgress = element('small', 'uvu-otome-book-last', '尚未开始');
            const endings = project.nodes.filter(node => node.type === 'ending').length;
            const posterStatus = element('span', 'uvu-otome-poster-status');
            posterStatus.append(element('small', '', `${endings} 个结局`), lastProgress);
            info.append(posterStatus, progress);
            card.append(cover, element('span', 'uvu-otome-poster-author', project.metadata.author || '本地作品'), info);
            library.append(card);
            cards.push(card);
            window.UvUOtomeStorage.latestAutoSave(project.metadata.id).then(row => {
                const saved = row?.state?.schemaVersion ? row.state : window.UvUOtomeEngine.migrateLegacySave(row, row?.runId || newRunId())?.state;
                const scene = sceneFor(project, saved?.nodeId);
                if (!scene || !saved) return;
                const percent = scene.ending ? 100 : Math.min(100, (saved.history.length + 1) / Math.max(1, project.nodes.length) * 100);
                progressBar.style.width = `${percent}%`;
                lastProgress.textContent = scene.ending ? scene.name : `继续 · ${scene.name}`;
            }).catch(() => {});
        };
        addProjectCard(demoProject);

        const quick = element('details', 'uvu-otome-quick-actions');
        const quickButtons = element('div', 'uvu-otome-quick-grid');
        quick.append(element('summary', '', '快捷操作'), quickButtons);
        quickButtons.append(
            button('新建剧本', createDraft, 'plus'),
            button('我的草稿', openDrafts, 'folder-open'),
            button('导入剧本包', () => importInput.click(), 'upload'),
            button('创作者工坊', () => openView('workshop'), 'pencil'),
            button('AI 剧情创作 · 大纲续写与分支回退', () => openView('workshop'), 'wand-sparkles', 'uvu-otome-button-secondary')
        );

        const nav = element('nav', 'uvu-otome-bottom-nav');
        nav.setAttribute('aria-label', '文游导航');
        const shelfTab = button('广场', () => {}, 'book-open');
        shelfTab.setAttribute('aria-current', 'page');
        nav.append(shelfTab, button('游玩', () => { selectProject(demoProject); load('auto', true); }, 'play'), button('画廊', () => openView('gallery'), 'images'), button('工坊', () => openView('workshop'), 'pencil'));

        const empty = element('p', 'uvu-otome-empty', '没有符合条件的作品');
        search.addEventListener('input', applyShelfFilter);
        main.append(searchRow, featured, filters, library, empty, quick);
        root.append(main, nav);
        window.UvUOtomeStorage.listProjects().then(projects => {
            projects.filter(project => project.installed !== false && project.metadata?.id !== 'demo-rain').forEach(addProjectCard);
            applyShelfFilter();
        }).catch(() => {});
        applyShelfFilter();

        function applyShelfFilter() {
            const term = search.value.trim().toLocaleLowerCase();
            let visibleCount = 0;
            for (const card of cards) {
                const matchesSearch = card.dataset.title.includes(term);
                const tags = card.querySelector('.uvu-otome-poster-tags')?.textContent || '';
                const matchesFilter = activeFilter === '全部' || tags.includes(activeFilter);
                card.hidden = !(matchesSearch && matchesFilter);
                if (!card.hidden) visibleCount += 1;
            }
            empty.hidden = visibleCount > 0;
        }
    }

    function detail() {
        const main = element('main', 'uvu-otome-content uvu-otome-detail uvu-otome-detail-stage');
        const cover = element('img', 'uvu-otome-detail-cover');
        cover.src = projectCover();
        cover.alt = '';
        const shade = element('div', 'uvu-otome-detail-shade');
        const top = element('header', 'uvu-otome-detail-top');
        top.append(
            button('返回书架', () => openView('shelf'), 'chevron-left', 'uvu-otome-glass-button'),
            element('span', 'uvu-otome-offline-tag', '离线可玩')
        );
        const bottom = element('section', 'uvu-otome-detail-bottom');
        const title = element('div', 'uvu-otome-detail-title');
        title.append(
            element('span', 'uvu-otome-offline-tag', `${activeProject.metadata.tags?.join(' / ') || '本地作品'} · 离线可玩`),
            element('h2', '', activeProject.metadata.title),
            element('p', 'uvu-otome-description', activeProject.metadata.description || '你的选择会改变故事的分支与结局。')
        );
        bottom.append(title);

        const lead = element('div', 'uvu-otome-character');
        const portrait = element('img', 'uvu-otome-character-avatar');
        const leadCharacter = activeProject.characters?.[0];
        portrait.src = mediaSource(activeProject, leadCharacter?.portraitId, projectCover());
        portrait.alt = '';
        const leadInfo = element('div', 'uvu-otome-lead-info');
        const record = element('small', 'uvu-otome-lead-record', '攻略对象 · 尚未开始');
        leadInfo.append(element('strong', '', leadCharacter?.name || '沈砚'), record);
        const endingCount = activeProject.nodes.filter(node => node.type === 'ending').length;
        lead.append(portrait, leadInfo, element('span', 'uvu-otome-offline-tag', `${endingCount} 个结局`));
        window.UvUOtomeStorage.latestAutoSave(projectId).then(row => {
            const snapshot = row?.state?.schemaVersion ? row.state : window.UvUOtomeEngine.migrateLegacySave(row, row?.runId || newRunId())?.state;
            const scene = sceneFor(activeProject, snapshot?.nodeId);
            if (scene) record.textContent = scene.ending ? scene.name : '旧车站 · 可从自动存档继续';
        }).catch(() => {});
        bottom.append(lead, button('开始新故事', () => { reset(); openView('play'); }, '', 'uvu-otome-button-primary'));

        const actions = element('div', 'uvu-otome-actions');
        actions.append(
            button('继续游戏', () => load('auto', true)),
            button('读取存档', () => slots('load')),
            button('CG 与结局', () => openView('gallery'), 'images')
        );
        const more = element('details', 'uvu-otome-quick-actions uvu-otome-detail-more');
        const moreButtons = element('div', 'uvu-otome-quick-grid');
        more.append(element('summary', '', '更多操作'), moreButtons);
        moreButtons.append(
            button('导出分享', () => exportActiveProject(), 'download'),
            button('编辑剧本', () => { workshopProject = projectDefinition(activeProject); openView('workshop'); }, 'pencil'),
            button('移出书架', () => removeFromShelf(), 'archive'),
            button('永久删除', () => confirmDeleteProject(), 'trash-2')
        );
        bottom.append(actions, more);
        main.append(cover, shade, top, bottom);
        root.append(main);
    }

    function gallery() {
        const main = element('main', 'uvu-otome-content uvu-otome-gallery');
        const title = header('CG 与结局', () => openView('detail'));
        const tabs = element('nav', 'uvu-otome-gallery-tabs');
        const grid = element('div', 'uvu-otome-gallery-grid');
        main.append(title, tabs, grid);
        root.append(main);
        ['CG', '结局'].forEach(label => {
            const tab = button(label, () => { galleryTab = label; render(); }, '', 'uvu-otome-chip');
            tab.setAttribute('aria-pressed', String(galleryTab === label));
            tabs.append(tab);
        });
        const expectedRoot = root.firstElementChild;
        window.UvUOtomeStorage.playerData(projectId).then(data => {
            if (root.firstElementChild !== expectedRoot) return;
            const entries = activeProject.nodes.filter(node => galleryTab === 'CG' ? node.type === 'cg' : node.type === 'ending');
            if (!entries.length) grid.append(element('p', 'uvu-otome-empty', '这部作品还没有图鉴项目。'));
            for (const entry of entries) {
                const id = galleryTab === 'CG' ? entry.cgId || entry.id : entry.endingId || entry.id;
                const unlocked = (galleryTab === 'CG' ? data.cgs : data.endings).includes(id);
                const card = button('', () => unlocked && showGalleryEntry(entry), '', `uvu-otome-gallery-card${unlocked ? '' : ' is-locked'}`);
                card.setAttribute('aria-label', unlocked ? `查看${galleryTab} ${entry.title || entry.id}` : `${entry.title || entry.id} 尚未解锁`);
                const image = element('img', 'uvu-otome-gallery-image');
                image.src = galleryTab === 'CG' ? mediaSource(activeProject, entry.cgId, projectCover()) : projectCover();
                image.alt = '';
                image.classList.toggle('is-locked', !unlocked);
                card.append(image, element('strong', '', unlocked ? entry.title || entry.id : '尚未解锁'), element('small', '', unlocked ? entry.endingType || galleryTab : '完成对应剧情后收集'));
                grid.append(card);
            }
        }).catch(() => grid.append(element('p', 'uvu-otome-empty', '图鉴暂时无法读取。')));
    }

    function showGalleryEntry(entry) {
        const { body } = openSheet(entry.title || entry.id, '返回图鉴');
        const image = element('img', 'uvu-otome-gallery-large');
        image.src = entry.cgId ? mediaSource(activeProject, entry.cgId, projectCover()) : projectCover();
        image.alt = entry.title || entry.id;
        body.append(image);
        if (entry.text) body.append(element('p', '', entry.text));
        if (entry.endingType) body.append(element('small', '', entry.endingType));
    }

    async function saveWorkshopProject(install = false) {
        if (!workshopProject) return;
        const projectToSave = projectDefinition(workshopProject);
        delete projectToSave._proposal;
        const result = window.UvUOtomeEngine.validateProject(projectToSave);
        if (!result.valid) { showToast(result.errors[0] || '作品还不能保存，请先修正结构问题。'); return; }
        try {
            const existing = await window.UvUOtomeStorage.getProject(projectToSave.metadata.id);
            await window.UvUOtomeStorage.saveProject(projectToSave, { installed: install || Boolean(existing?.installed) });
            if (install) await window.UvUOtomeStorage.setInstalled(projectToSave.metadata.id, true);
            activeProject = structuredClone(projectToSave);
            projectId = activeProject.metadata.id;
            showToast(install ? '作品已发布到本地书架。' : '作品草稿已保存。');
            if (install) openView('shelf');
            else render();
        } catch (error) { showToast(error.message || '草稿保存失败。'); }
    }

    function addWorkshopNode(type) {
        const id = `${type}-${Date.now().toString(36)}`;
        const ending = workshopProject.nodes.find(node => node.type === 'ending');
        const chapterId = workshopProject.chapters?.[0]?.id || '';
        const node = type === 'dialogue'
            ? { id, type, speakerId: '', text: '', next: ending?.id || '', chapterId }
            : type === 'choice'
                ? { id, type, text: '选择你的回应。', choices: [{ id: `${id}-a`, text: '选项一', next: ending?.id || '' }, { id: `${id}-b`, text: '选项二', next: ending?.id || '' }], chapterId }
                : type === 'map'
                    ? { id, type, text: '选择一个地点。', locations: [{ id: `${id}-place`, title: '新地点', description: '', next: ending?.id || '', apCost: 1 }], chapterId }
                    : type === 'cg'
                        ? { id, type, cgId: '', text: '', next: ending?.id || '', chapterId }
                        : type === 'ai'
                            ? { id, type, goal: '', text: '可选 AI 互动', maxTurns: 3, next: ending?.id || '', chapterId }
                            : type === 'route'
                                ? { id, type, text: '根据当前状态进入对应路线。', routes: [{ id: `${id}-route`, condition: null, next: ending?.id || '' }], chapterId }
                                : { id, type: 'ending', endingId: id, endingType: '普通结局', title: '新结局', text: '', chapterId };
        const endingIndex = workshopProject.nodes.findIndex(item => item.type === 'ending');
        if (type === 'ending' || endingIndex < 0) workshopProject.nodes.push(node);
        else workshopProject.nodes.splice(endingIndex, 0, node);
        render();
    }

    function updateNodeTargetSelect(select, value, node) {
        select.classList.add('uvu-otome-field');
        select.setAttribute('aria-label', '下一个节点');
        select.append(new Option('选择目标节点', ''));
        for (const target of workshopProject.nodes) select.append(new Option(`${target.id} · ${target.title || target.type}`, target.id));
        select.value = value || '';
        select.addEventListener('change', () => { node.next = select.value; });
    }

    function conditionEditor(label, target, key, condition) {
        const group = element('div', 'uvu-otome-editor-condition');
        group.append(element('strong', '', label));
        const type = element('select', 'uvu-otome-field');
        type.setAttribute('aria-label', `${label} 条件类型`);
        type.append(new Option('无条件', 'none'), new Option('数值比较', 'compare'), new Option('剧情标记', 'flag'), new Option('拥有物品', 'item'));
        const simpleTypes = { compare: 'compare', hasFlag: 'flag', hasItem: 'item' };
        const keys = Object.keys(condition || {});
        const existingType = keys.length === 1 && Object.hasOwn(simpleTypes, keys[0]) ? simpleTypes[keys[0]] : '';
        if (keys.length && !existingType) {
            type.append(new Option('保留原有条件', 'original'));
            type.value = 'original';
        } else type.value = existingType || 'none';
        group.append(type);
        const fields = element('div', 'uvu-otome-editor-condition-fields');
        group.append(fields);

        const renderFields = (initial = false) => {
            fields.replaceChildren();
            if (type.value === 'original') {
                target[key] = condition;
                fields.append(element('pre', '', JSON.stringify(condition, null, 2)));
                return;
            }
            if (!initial) target[key] = null;
            if (type.value === 'none') return;
            if (type.value === 'compare') {
                const path = element('select', 'uvu-otome-field');
                path.setAttribute('aria-label', `${label} 比较变量`);
                Object.entries(workshopProject.variables || {}).forEach(([id, definition]) => path.append(new Option(definition.label || id, `vars.${id}`)));
                path.append(new Option('日期', 'clock.day'), new Option('行动点', 'clock.actionPoints'));
                const operator = element('select', 'uvu-otome-field');
                operator.setAttribute('aria-label', `${label} 比较方式`);
                [['>=', '大于等于'], ['>', '大于'], ['<=', '小于等于'], ['<', '小于'], ['===', '等于'], ['!==', '不等于']].forEach(([value, text]) => operator.append(new Option(text, value)));
                const value = element('input', 'uvu-otome-field');
                value.type = 'number';
                value.setAttribute('aria-label', `${label} 比较值`);
                const prior = condition?.compare;
                path.value = prior?.path || path.options[0]?.value || '';
                operator.value = prior?.op || '>=';
                value.value = Number.isFinite(prior?.value) ? prior.value : 1;
                const update = () => {
                    target[key] = { compare: { path: path.value, op: operator.value, value: Number(value.value) } };
                };
                [path, operator, value].forEach(input => input.addEventListener('change', update));
                group.dataset.conditionReady = path.options.length ? 'true' : 'false';
                fields.append(path, operator, value);
                if (!initial) update();
                return;
            }
            const definitions = type.value === 'flag' ? workshopProject.flags || [] : workshopProject.items || [];
            const reference = element('select', 'uvu-otome-field');
            reference.setAttribute('aria-label', `${label} ${type.value === 'flag' ? '剧情标记' : '物品'}`);
            definitions.forEach(item => reference.append(new Option(item.label || item.name || item.id, item.id)));
            const field = type.value === 'flag' ? 'hasFlag' : 'hasItem';
            reference.value = condition?.[field] || reference.options[0]?.value || '';
            reference.disabled = definitions.length === 0;
            fields.append(reference);
            group.dataset.conditionReady = definitions.length ? 'true' : 'false';
            if (!initial && definitions.length) target[key] = { [field]: reference.value };
            reference.addEventListener('change', () => { target[key] = { [field]: reference.value }; });
        };

        type.addEventListener('change', () => renderFields());
        renderFields(true);
        return group;
    }

    function effectsEditor(label, target, key, effects = {}) {
        const group = element('details', 'uvu-otome-editor-effects');
        group.append(element('summary', '', `${label} · 状态变化`));
        const fields = element('div', 'uvu-otome-editor-condition-fields');
        group.append(fields);
        const variables = element('div', 'uvu-otome-editor-effects-vars');
        for (const [id, definition] of Object.entries(workshopProject.variables || {})) {
            const row = element('label', 'uvu-otome-field-label', `${definition.label || id} 增量`);
            const input = element('input', 'uvu-otome-field');
            input.type = 'number';
            input.value = effects.variables?.[id] ?? 0;
            input.setAttribute('aria-label', `${label} ${definition.label || id} 增量`);
            input.addEventListener('input', () => {
                target[key] ||= {};
                target[key].variables ||= {};
                if (Number(input.value)) target[key].variables[id] = Number(input.value);
                else delete target[key].variables[id];
            });
            row.append(input);
            variables.append(row);
        }
        fields.append(variables);
        const flagList = element('div', 'uvu-otome-editor-effects-definitions');
        for (const flag of workshopProject.flags || []) {
            const row = element('label', 'uvu-otome-field-label', `${flag.label || flag.id} 变化`);
            const action = element('select', 'uvu-otome-field');
            action.append(new Option('不改变', 'none'), new Option('添加', 'add'), new Option('移除', 'remove'));
            action.value = effects.flagsAdd?.includes(flag.id) ? 'add' : effects.flagsRemove?.includes(flag.id) ? 'remove' : 'none';
            action.setAttribute('aria-label', `${label} ${flag.label || flag.id} 变化`);
            action.addEventListener('change', () => {
                target[key] ||= {};
                target[key].flagsAdd = (target[key].flagsAdd || []).filter(id => id !== flag.id);
                target[key].flagsRemove = (target[key].flagsRemove || []).filter(id => id !== flag.id);
                if (action.value === 'add') target[key].flagsAdd.push(flag.id);
                if (action.value === 'remove') target[key].flagsRemove.push(flag.id);
            });
            row.append(action);
            flagList.append(row);
        }
        if (!flagList.childElementCount) flagList.append(element('p', 'uvu-otome-workshop-summary', '先在设定页添加剧情标记。'));
        fields.append(flagList);
        const itemList = element('div', 'uvu-otome-editor-effects-items');
        for (const item of workshopProject.items || []) {
            const row = element('label', 'uvu-otome-field-label', `${item.label || item.id} 数量变化`);
            const count = element('input', 'uvu-otome-field');
            count.type = 'number'; count.min = '-99'; count.max = '99';
            count.value = (effects.itemsAdd || []).find(entry => entry.id === item.id)?.count
                || -((effects.itemsRemove || []).find(entry => entry.id === item.id)?.count || 0);
            count.setAttribute('aria-label', `${label} ${item.label || item.id} 数量变化`);
            count.addEventListener('input', () => {
                target[key] ||= {};
                target[key].itemsAdd = (target[key].itemsAdd || []).filter(entry => entry.id !== item.id);
                target[key].itemsRemove = (target[key].itemsRemove || []).filter(entry => entry.id !== item.id);
                const amount = Math.trunc(Number(count.value));
                if (amount > 0) target[key].itemsAdd.push({ id: item.id, count: amount });
                if (amount < 0) target[key].itemsRemove.push({ id: item.id, count: Math.abs(amount) });
            });
            row.append(count);
            itemList.append(row);
        }
        if (!itemList.childElementCount) itemList.append(element('p', 'uvu-otome-workshop-summary', '先在设定页添加背包物品。'));
        fields.append(itemList);
        return group;
    }

    function workshopNodeEditor(node) {
        const details = element('details', 'uvu-otome-node-editor');
        const summary = element('summary', '', `${node.id} · ${node.title || node.type}`);
        details.append(summary);
        const fields = element('div', 'uvu-otome-node-fields');
        const textLabel = element('label', 'uvu-otome-field-label', node.type === 'ending' ? '结局标题' : '正文');
        const text = element(node.type === 'ending' ? 'input' : 'textarea', 'uvu-otome-field');
        if (node.type === 'ending') text.value = node.title || '';
        else text.value = node.text || '';
        textLabel.append(text);
        text.addEventListener('input', () => { if (node.type === 'ending') node.title = text.value; else node.text = text.value; });
        fields.append(textLabel);
        fields.append(audioSelectField('背景音乐', node.bgmId, value => { node.bgmId = value; }, 'bgm'));
        fields.append(audioSelectField('音效', node.sfxId, value => { node.sfxId = value; }, 'sfx'));
        if (node.type === 'dialogue' || node.type === 'cg') {
            fields.append(audioSelectField('语音', node.voiceId, value => { node.voiceId = value; }, 'voice'));
        }

        if (node.type === 'dialogue' || node.type === 'cg' || node.type === 'ai' || node.type === 'route') {
            if (node.type === 'dialogue') {
                const speaker = element('label', 'uvu-otome-field-label', '说话角色');
                const input = element('select', 'uvu-otome-field');
                input.setAttribute('aria-label', '说话角色');
                input.append(new Option('旁白', ''));
                (workshopProject.characters || []).forEach(character => input.append(new Option(character.name, character.id)));
                input.value = node.speakerId || '';
                input.addEventListener('change', () => { node.speakerId = input.value; });
                speaker.append(input);
                fields.append(speaker);
                fields.append(mediaSelectField('指定立绘', node.portraitId || '', value => { node.portraitId = value || undefined; }));
                fields.append(mediaSelectField('场景背景', node.backgroundId || '', value => { node.backgroundId = value || undefined; }));
            }
            if (node.type === 'cg') fields.append(mediaSelectField('CG 图片', node.cgId || '', value => { node.cgId = value; }));
            if (node.type === 'ai') {
                fields.append(workshopField('本场目标', node.goal || '', value => { node.goal = value; }, 'textarea'));
                fields.append(workshopField('回合上限（1–20）', String(node.maxTurns || 3), value => { node.maxTurns = Math.max(1, Math.min(20, Number(value) || 1)); }, 'number'));
            }
            const target = element('select', 'uvu-otome-field');
            updateNodeTargetSelect(target, node.next, node);
            const targetLabel = element('label', 'uvu-otome-field-label', '下一个节点');
            targetLabel.append(target);
            fields.append(targetLabel);
        }

        if (node.type !== 'ending') {
            const chapter = element('select', 'uvu-otome-field');
            chapter.append(new Option('未分配章节', ''));
            (workshopProject.chapters || []).forEach(item => chapter.append(new Option(item.title || item.id, item.id)));
            chapter.value = node.chapterId || '';
            chapter.setAttribute('aria-label', `${node.id} 所属章节`);
            chapter.addEventListener('change', () => { node.chapterId = chapter.value || undefined; });
            const chapterLabel = element('label', 'uvu-otome-field-label', '所属章节'); chapterLabel.append(chapter); fields.append(chapterLabel);
        }

        if (node.type === 'choice') {
            for (const choice of node.choices || []) {
                const option = element('div', 'uvu-otome-editor-option');
                const label = element('label', 'uvu-otome-field-label', choice.id);
                const textInput = element('input', 'uvu-otome-field');
                textInput.value = choice.text;
                textInput.addEventListener('input', () => { choice.text = textInput.value; });
                label.append(textInput);
                const target = element('select', 'uvu-otome-field');
                updateNodeTargetSelect(target, choice.next, { get next() { return choice.next; }, set next(value) { choice.next = value; } });
                const idInput = element('input', 'uvu-otome-field'); idInput.value = choice.id;
                idInput.setAttribute('aria-label', '选项 ID');
                idInput.addEventListener('change', () => { choice.id = idInput.value.trim(); });
                const visibility = element('select', 'uvu-otome-field');
                visibility.append(new Option('条件未达成时灰显', 'disabled'), new Option('条件未达成时隐藏', 'hidden'));
                visibility.value = choice.visibility || 'disabled';
                visibility.setAttribute('aria-label', '条件未达成时的显示方式');
                visibility.addEventListener('change', () => { choice.visibility = visibility.value; });
                option.append(idInput, label, target, visibility,
                    conditionEditor('选项解锁条件', choice, 'condition', choice.condition),
                    effectsEditor('选择此项', choice, 'effects', choice.effects),
                    button('删除选项', () => { node.choices = node.choices.filter(item => item !== choice); render(); }, 'trash-2'));
                fields.append(option);
            }
            fields.append(button('添加选项', () => { node.choices.push({ id: `${node.id}-choice-${node.choices.length + 1}`, text: '新选项', next: workshopProject.nodes.find(item => item.type === 'ending')?.id || '' }); render(); }, 'plus'));
        }

        if (node.type === 'map') {
            (node.locations || []).forEach(place => {
                const row = element('div', 'uvu-otome-editor-option');
                const name = element('input', 'uvu-otome-field');
                name.value = place.title || '';
                name.setAttribute('aria-label', `${place.id} 地点名称`);
                name.addEventListener('input', () => { place.title = name.value; });
                const description = element('textarea', 'uvu-otome-field');
                description.value = place.description || '';
                description.setAttribute('aria-label', `${place.id} 地点说明`);
                description.addEventListener('input', () => { place.description = description.value; });
                const target = element('select', 'uvu-otome-field');
                updateNodeTargetSelect(target, place.next, { get next() { return place.next; }, set next(value) { place.next = value; } });
                const cost = element('input', 'uvu-otome-field');
                cost.type = 'number'; cost.min = '0'; cost.max = '8'; cost.value = place.apCost ?? 1;
                cost.setAttribute('aria-label', `${place.id} 行动点花费`);
                cost.addEventListener('input', () => { place.apCost = Number(cost.value); });
                const once = element('input', ''); once.type = 'checkbox'; once.checked = place.once !== false;
                once.setAttribute('aria-label', `${place.id} 每日仅可探索一次`);
                once.addEventListener('change', () => { place.once = once.checked; });
                row.append(name, description, target, cost,
                    element('label', 'uvu-otome-ai-toggle', '每日一次',).appendChild(once).parentElement,
                    conditionEditor('地点开放条件', place, 'condition', place.condition),
                    effectsEditor('探索地点', place, 'effects', place.effects),
                    button('删除地点', () => { node.locations = node.locations.filter(item => item !== place); render(); }, 'trash-2'));
                fields.append(row);
            });
            fields.append(button('添加地点', () => { node.locations.push({ id: `${node.id}-place-${node.locations.length + 1}`, title: '新地点', next: workshopProject.nodes.find(item => item.type === 'ending')?.id || '', apCost: 1 }); render(); }, 'plus'));
        }

        if (node.type === 'route') {
            (node.routes || []).forEach(route => {
                const row = element('div', 'uvu-otome-editor-option');
                const id = element('input', 'uvu-otome-field'); id.value = route.id; id.setAttribute('aria-label', '路线分支 ID');
                id.addEventListener('change', () => { route.id = id.value.trim(); });
                const target = element('select', 'uvu-otome-field');
                updateNodeTargetSelect(target, route.next, { get next() { return route.next; }, set next(value) { route.next = value; } });
                row.append(id, target, conditionEditor('路线进入条件', route, 'condition', route.condition),
                    button('删除路线', () => { node.routes = node.routes.filter(item => item !== route); render(); }, 'trash-2'));
                fields.append(row);
            });
            fields.append(button('添加路线', () => { node.routes.push({ id: `${node.id}-route-${node.routes.length + 1}`, condition: null, next: workshopProject.nodes.find(item => item.type === 'ending')?.id || '' }); render(); }, 'plus'));
        }

        if (node.type === 'dialogue' && node.effects) fields.append(effectsEditor('进入对白', node, 'effects', node.effects));
        if (node.type === 'ending') {
            const endingId = element('input', 'uvu-otome-field'); endingId.value = node.endingId || node.id;
            endingId.setAttribute('aria-label', '结局图鉴 ID');
            endingId.addEventListener('input', () => { node.endingId = endingId.value; });
            fields.append(endingId);
        }

        if (node.type === 'ending') {
            const endingType = element('input', 'uvu-otome-field');
            endingType.value = node.endingType || '';
            endingType.setAttribute('aria-label', '结局类型');
            endingType.addEventListener('input', () => { node.endingType = endingType.value; });
            fields.append(endingType);
        }

        const actions = element('div', 'uvu-otome-editor-actions');
        if (node.id !== workshopProject.entryNode) actions.append(button('删除节点', () => {
            workshopProject.nodes = workshopProject.nodes.filter(item => item !== node);
            render();
        }, 'trash-2'));
        details.append(fields, actions);
        return details;
    }

    function mediaSelectField(label, selected, update, kinds = ['image', 'portrait', 'background', 'cg'], emptyLabel = '使用自动默认图') {
        const row = element('label', 'uvu-otome-field-label', label);
        const select = element('select', 'uvu-otome-field');
        select.append(new Option(emptyLabel, ''));
        (workshopProject.media || []).filter(item => kinds.includes(item.kind)).forEach(item => {
            select.append(new Option(item.title || item.id, item.id));
        });
        select.value = selected;
        select.addEventListener('change', () => update(select.value));
        row.append(select);
        return row;
    }

    function audioSelectField(label, selected, update, kind) {
        return mediaSelectField(label, selected, value => update(value || undefined), ['audio', kind], '不播放');
    }

    function addWorkshopVariable() {
        let number = 1;
        while (Object.hasOwn(workshopProject.variables, 'variable_' + number)) number++;
        const id = 'variable_' + number;
        workshopProject.variables[id] = { type: 'number', initial: 0, min: 0, max: 100, label: '新属性' };
        render();
    }

    function addWorkshopDefinition(kind, prefix, label) {
        const list = workshopProject[kind] ||= [];
        const id = `${prefix}_${Date.now().toString(36)}`;
        list.push({ id, label });
        if (kind === 'items') list[list.length - 1].maxCount = 99;
        render();
    }

    function characterEditor(character) {
        const row = element('details', 'uvu-otome-node-editor');
        row.append(element('summary', '', `${character.name || character.id} · ${character.id}`));
        const fields = element('div', 'uvu-otome-node-fields');
        fields.append(workshopField('角色名', character.name || '', value => { character.name = value; }, 'text'));
        fields.append(workshopField('人物说明', character.description || '', value => { character.description = value; }, 'textarea'));
        fields.append(mediaSelectField('默认立绘', character.portraitId || '', value => { character.portraitId = value || undefined; }));
        const file = element('input', 'uvu-otome-file-input');
        file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp'; file.dataset.characterId = character.id;
        file.addEventListener('change', importCoverImage);
        fields.append(file, button('上传此角色立绘', () => file.click(), 'image'));
        fields.append(button('删除角色', () => { workshopProject.characters = workshopProject.characters.filter(item => item !== character); render(); }, 'trash-2'));
        row.append(fields);
        return row;
    }

    function definitionEditor(item, kind) {
        const row = element('div', 'uvu-otome-editor-option');
        row.append(element('code', 'uvu-otome-definition-id', item.id));
        const label = element('input', 'uvu-otome-field'); label.value = item.label || '';
        label.setAttribute('aria-label', `${item.id} 名称`);
        label.addEventListener('input', () => { item.label = label.value; });
        row.append(label);
        if (kind === 'items') {
            const description = element('input', 'uvu-otome-field'); description.value = item.description || '';
            description.setAttribute('aria-label', `${item.id} 物品说明`);
            description.addEventListener('input', () => { item.description = description.value; });
            const limit = element('input', 'uvu-otome-field'); limit.type = 'number'; limit.min = '1'; limit.max = '9999'; limit.value = item.maxCount || 99;
            limit.setAttribute('aria-label', `${item.id} 物品数量上限`);
            limit.addEventListener('input', () => { item.maxCount = Number(limit.value); });
            row.append(description, limit);
        }
        row.append(button('删除定义', () => { workshopProject[kind] = workshopProject[kind].filter(entry => entry !== item); render(); }, 'trash-2'));
        return row;
    }

    function routeRuleEditor(rule) {
        const row = element('details', 'uvu-otome-node-editor');
        row.append(element('summary', '', `${rule.id} → ${rule.target}`));
        const fields = element('div', 'uvu-otome-node-fields');
        const priority = element('input', 'uvu-otome-field'); priority.type = 'number'; priority.value = rule.priority;
        priority.setAttribute('aria-label', `${rule.id} 规则优先级`);
        priority.addEventListener('input', () => { rule.priority = Number(priority.value); });
        fields.append(workshopField('规则 ID', rule.id, value => { rule.id = value; }, 'text'),
            element('label', 'uvu-otome-field-label', '优先级').appendChild(priority).parentElement);
        const target = element('select', 'uvu-otome-field');
        target.append(new Option('选择目标节点', ''));
        workshopProject.nodes.forEach(node => target.append(new Option(`${node.id} · ${node.title || node.type}`, node.id)));
        target.value = rule.target || '';
        target.addEventListener('change', () => { rule.target = target.value; });
        fields.append(element('label', 'uvu-otome-field-label', '命中后跳转到').appendChild(target).parentElement,
            conditionEditor('触发条件', rule, 'when', rule.when),
            button('删除结局规则', () => { workshopProject.routeRules = workshopProject.routeRules.filter(item => item !== rule); render(); }, 'trash-2'));
        row.append(fields);
        return row;
    }

    function addWorkshopRule() {
        const variableId = Object.keys(workshopProject.variables)[0];
        const ending = workshopProject.nodes.find(node => node.type === 'ending');
        if (!variableId || !ending) { showToast('先添加数值属性和结局节点。'); return; }
        workshopProject.routeRules.push({ id: `route-${Date.now().toString(36)}`, priority: workshopProject.routeRules.length + 1,
            when: { compare: { path: `vars.${variableId}`, op: '>=', value: 1 } }, target: ending.id });
        render();
    }

    async function generateWorkshopProposal(stage) {
        if (!workshopProject.settings?.aiEnabled) { showToast('AI 功能默认关闭，请先打开本作的 AI 开关。'); return; }
        if (proposalBusy) return;
        proposalBusy = true;
        delete workshopProject._proposal;
        const status = root.querySelector('.uvu-otome-ai-status');
        const output = root.querySelector('.uvu-otome-ai-output');
        const accept = root.querySelector('.uvu-otome-ai-accept');
        const body = root.querySelector('.uvu-otome-workshop-body');
        if (accept) accept.hidden = true;
        if (body) body.inert = true;
        if (status) status.textContent = '正在向当前 API 配置发送独立文游请求…';
        if (output) output.textContent = '';
        try {
            const templates = workshopProject.settings.prompts || {};
            const input = {};
            if (stage === 'expansion') {
                const anchorNodeId = root.querySelector('[aria-label="扩写接入节点"]')?.value;
                const anchor = workshopProject.nodes.find(node => node.id === anchorNodeId);
                if (!anchor) throw new Error('请先选择扩写接入节点');
                input.anchorNodeId = anchor.id;
                input.originalNext = anchor.next;
                input.outline = workshopProject.settings?.outline || '';
                input.chapter = (workshopProject.chapters || []).find(chapter => chapter.id === anchor.chapterId) || null;
            }
            const prompt = window.UvUOtomeAI.stagePrompt(stage, workshopProject, {
                ...input,
                customInstruction: templates[stage] || window.UvUOtomeAI.stageTemplate(stage)
            });
            const text = await window.UvUOtomeAI.generateText(workshopProject, prompt, { maxTokens: stage === 'expansion' ? 3600 : 2400 });
            const proposal = window.UvUOtomeAI.parseJson(text);
            window.UvUOtomeEngine.applyWorkshopProposal(workshopProject, stage, proposal);
            workshopProject._proposal = { stage, data: proposal };
            if (status) status.textContent = '模型结果已到达，尚未写入作品。先检查，再选择采纳。';
            if (output) output.textContent = JSON.stringify(proposal, null, 2);
            if (accept) accept.hidden = false;
        } catch (error) {
            if (status) status.textContent = error.message || 'AI 请求失败；剧情和存档没有改变。';
        } finally {
            proposalBusy = false;
            if (body?.isConnected) body.inert = false;
        }
    }

    function acceptWorkshopProposal() {
        const proposal = workshopProject?._proposal;
        if (!proposal) return;
        try {
            const candidate = window.UvUOtomeEngine.applyWorkshopProposal(workshopProject, proposal.stage, proposal.data);
            const result = window.UvUOtomeEngine.validateProject(candidate);
            if (!result.valid) throw new Error(result.errors[0] || '提案会造成无效剧本结构');
            delete candidate._proposal;
            workshopProject = candidate;
            showToast('已采纳到本地创作草稿。');
            render();
        } catch (error) {
            showToast(`提案未采纳：${error.message}`);
        }
    }

    function workshop() {
        if (!workshopProject) workshopProject = projectDefinition(activeProject);
        workshopProject.settings ||= { outline: '', aiEnabled: false, aiMode: 'offline', prompts: {} };
        workshopProject.settings.prompts ||= {};
        const main = element('main', 'uvu-otome-content uvu-otome-workshop');
        const toolbar = element('div', 'uvu-otome-workshop-toolbar');
        const back = button('返回', () => openView(projectId === 'demo-rain' ? 'detail' : 'shelf'), 'chevron-left', 'uvu-otome-icon-button');
        const title = element('h1', '', '创作者工坊');
        const save = button('保存草稿', () => saveWorkshopProject(false), 'save');
        toolbar.append(back, title, save);
        const steps = element('nav', 'uvu-otome-workshop-steps');
        ['设定', '骨架', '扩写', '校验'].forEach((label, index) => {
            const item = button(`${index + 1} ${label}`, () => { workshopStep = index; render(); }, '', 'uvu-otome-chip');
            item.setAttribute('aria-pressed', String(workshopStep === index));
            steps.append(item);
        });
        const body = element('section', 'uvu-otome-workshop-body');
        const meta = workshopProject.metadata;
        if (workshopStep === 0) {
            body.append(element('h2', '', '作品与固定设定'));
            body.append(workshopField('作品名', meta.title, value => { meta.title = value; }, 'text'));
            body.append(workshopField('作者', meta.author || '', value => { meta.author = value; }, 'text'));
            body.append(workshopField('简介', meta.description || '', value => { meta.description = value; }, 'textarea'));
            body.append(workshopField('题材标签（用逗号分隔）', (meta.tags || []).join('，'), value => { meta.tags = value.split(/[，,]/).map(tag => tag.trim()).filter(Boolean).slice(0, 8); }, 'text'));
            const coverInput = element('input', 'uvu-otome-file-input');
            coverInput.type = 'file'; coverInput.accept = 'image/png,image/jpeg,image/webp'; coverInput.addEventListener('change', importCoverImage);
            body.append(coverInput, button('上传作品封面 / 主角图', () => coverInput.click(), 'image'));
            body.append(element('h3', '', '剧情图片与音频'));
            const mediaKind = element('select', 'uvu-otome-field');
            [['background', '场景背景'], ['cg', 'CG'], ['portrait', '角色立绘'], ['bgm', '背景音乐'], ['sfx', '音效'], ['voice', '角色语音']]
                .forEach(([value, label]) => mediaKind.append(new Option(label, value)));
            mediaKind.setAttribute('aria-label', '剧情资源类型');
            const mediaInput = element('input', 'uvu-otome-file-input');
            mediaInput.type = 'file';
            mediaInput.accept = 'image/png,image/jpeg,image/webp,audio/mpeg,audio/ogg,audio/wav,audio/webm,audio/mp4,audio/aac';
            mediaInput.dataset.mediaKind = mediaKind.value;
            mediaKind.addEventListener('change', () => { mediaInput.dataset.mediaKind = mediaKind.value; });
            mediaInput.addEventListener('change', importWorkshopMedia);
            body.append(mediaKind, mediaInput, button('添加剧情资源', () => {
                mediaInput.dataset.mediaKind = mediaKind.value;
                mediaInput.click();
            }, 'upload'));
            const mediaList = element('div', 'uvu-otome-editor-media-list');
            for (const item of workshopProject.media || []) {
                const row = element('div', 'uvu-otome-editor-option');
                row.append(element('span', '', `${item.title || item.id} · ${item.kind}`));
                row.append(button('删除资源', () => removeWorkshopMedia(item.id), 'trash-2'));
                mediaList.append(row);
            }
            if (!mediaList.childElementCount) mediaList.append(element('p', 'uvu-otome-workshop-summary', '资源保存在本机作品包中，单个音频不超过 4 MiB，内嵌音频合计不超过 4 MiB，剧本包不超过 10 MiB。'));
            body.append(mediaList);
            body.append(workshopField('故事大纲', workshopProject.settings?.outline || '', value => { workshopProject.settings.outline = value; }, 'textarea'));
            body.append(element('h3', '', '角色卡面'));
            body.append(button('添加角色', () => {
                const id = `character_${Date.now().toString(36)}`;
                workshopProject.characters ||= [];
                workshopProject.characters.push({ id, name: '新角色', description: '' });
                render();
            }, 'plus'));
            (workshopProject.characters || []).forEach(character => body.append(characterEditor(character)));
            body.append(element('h3', '', '数值属性'));
            body.append(button('添加数值属性', addWorkshopVariable, 'plus'));
            Object.entries(workshopProject.variables || {}).forEach(([id, variable]) => {
                body.append(variableEditor(id, variable, () => { delete workshopProject.variables[id]; render(); }));
            });
            body.append(element('h3', '', '剧情标记'));
            body.append(button('添加剧情标记', () => addWorkshopDefinition('flags', 'flag', '新标记'), 'plus'));
            (workshopProject.flags || []).forEach(item => body.append(definitionEditor(item, 'flags')));
            body.append(element('h3', '', '背包物品'));
            body.append(button('添加物品', () => addWorkshopDefinition('items', 'item', '新物品'), 'plus'));
            (workshopProject.items || []).forEach(item => body.append(definitionEditor(item, 'items')));
            body.append(element('h3', '', '日程与行动点'));
            body.append(workshopField('每日时段（用逗号分隔）', (workshopProject.clock?.periods || []).join('，'), value => { workshopProject.clock.periods = value.split(/[，,]/).map(item => item.trim()).filter(Boolean).slice(0, 12); }, 'text'));
            body.append(workshopField('每日初始行动点', String(workshopProject.clock?.initialActionPoints ?? 0), value => { workshopProject.clock.initialActionPoints = Number(value); }, 'number'));
            body.append(workshopField('行动点上限', String(workshopProject.clock?.maxActionPoints ?? 0), value => { workshopProject.clock.maxActionPoints = Number(value); }, 'number'));
            body.append(element('h3', '', '结局条件'));
            body.append(button('添加结局判定规则', addWorkshopRule, 'route'));
            workshopProject.routeRules.forEach(rule => body.append(routeRuleEditor(rule)));
        } else if (workshopStep === 1) {
            body.append(element('h2', '', '章节与节点连接'));
            body.append(element('p', 'uvu-otome-workshop-summary', `入口：${workshopProject.entryNode} · ${workshopProject.nodes.length} 个节点 · ${workshopProject.chapters?.length || 0} 个章节`));
            const entry = element('select', 'uvu-otome-field');
            workshopProject.nodes.forEach(node => entry.append(new Option(`${node.id} · ${node.title || node.type}`, node.id)));
            entry.value = workshopProject.entryNode;
            entry.setAttribute('aria-label', '故事入口节点');
            entry.addEventListener('change', () => { workshopProject.entryNode = entry.value; });
            body.append(element('label', 'uvu-otome-field-label', '故事入口').appendChild(entry).parentElement);
            body.append(element('h3', '', '章节'));
            workshopProject.chapters ||= [];
            workshopProject.chapters.forEach(chapter => {
                const row = element('div', 'uvu-otome-editor-option');
                const id = element('code', 'uvu-otome-definition-id', chapter.id);
                const titleInput = element('input', 'uvu-otome-field'); titleInput.value = chapter.title || '';
                titleInput.setAttribute('aria-label', `${chapter.id} 章节名称`);
                titleInput.addEventListener('input', () => { chapter.title = titleInput.value; });
                row.append(id, titleInput, button('删除章节', () => {
                    workshopProject.chapters = workshopProject.chapters.filter(item => item !== chapter);
                    workshopProject.nodes.forEach(node => { if (node.chapterId === chapter.id) node.chapterId = undefined; });
                    render();
                }, 'trash-2'));
                body.append(row);
            });
            body.append(button('添加章节', () => {
                const id = `chapter-${Date.now().toString(36)}`;
                workshopProject.chapters.push({ id, title: `新章节 ${workshopProject.chapters.length + 1}` });
                render();
            }, 'plus'));
            const add = element('div', 'uvu-otome-editor-actions');
            [['对白', 'dialogue'], ['选项', 'choice'], ['地图', 'map'], ['路线', 'route'], ['CG', 'cg'], ['AI 互动', 'ai'], ['结局', 'ending']].forEach(([label, type]) => add.append(button(`添加${label}`, () => addWorkshopNode(type), 'plus')));
            body.append(add);
            workshopProject.nodes.forEach(node => body.append(workshopNodeEditor(node)));
        } else if (workshopStep === 2) {
            body.append(element('h2', '', 'AI 剧情制作'));
            const enabled = element('input', '');
            enabled.type = 'checkbox'; enabled.checked = workshopProject.settings?.aiEnabled === true;
            enabled.addEventListener('change', () => { workshopProject.settings.aiEnabled = enabled.checked; });
            const toggle = element('label', 'uvu-otome-ai-toggle', '允许本作品调用模型'); toggle.append(enabled);
            body.append(toggle);
            body.append(element('p', 'uvu-otome-workshop-summary', enabled.checked ? '开启后只向当前 API 设置发送本作品大纲、状态与当前创作任务。不会读取聊天记录，也不会写入聊天或日记。' : '默认关闭。离线剧本、预览和导出不需要 API。'));
            const mode = element('select', 'uvu-otome-field');
            mode.append(new Option('A · 生成可离线游玩的剧本', 'offline'), new Option('B · 游玩时实时演绎', 'live'));
            mode.value = workshopProject.settings.aiMode || 'offline';
            mode.addEventListener('change', () => { workshopProject.settings.aiMode = mode.value; });
            body.append(mode);
            const stages = [['setting', '① 设定与变量表'], ['skeleton', '② 分线骨架'], ['expansion', '③ 分章扩写'], ['endings', '④ 结局与校验']];
            body.append(element('p', 'uvu-otome-workshop-summary', 'AI 结果先在临时副本中校验。只有通过节点、引用和分支检查的提案才会显示为可审核候选，采纳后才进入本地草稿。'));
            stages.forEach(([id, label]) => {
                const row = element('div', 'uvu-otome-ai-stage-row');
                row.append(element('strong', '', label), button('生成候选', () => generateWorkshopProposal(id), 'wand-sparkles'));
                body.append(row);
                if (id === 'expansion') {
                    const anchor = element('select', 'uvu-otome-field');
                    anchor.setAttribute('aria-label', '扩写接入节点');
                    anchor.append(new Option('选择扩写接入节点', ''));
                    workshopProject.nodes.filter(node => ['dialogue', 'cg', 'ai'].includes(node.type) && typeof node.next === 'string')
                        .forEach(node => anchor.append(new Option(`${node.id} · ${node.text || node.goal || node.type}`, node.id)));
                    body.append(element('label', 'uvu-otome-field-label', '从哪个剧情节点接入扩写').appendChild(anchor).parentElement);
                }
                const prompt = element('textarea', 'uvu-otome-field uvu-otome-prompt-edit');
                prompt.value = workshopProject.settings.prompts?.[id] || window.UvUOtomeAI.stageTemplate(id);
                prompt.setAttribute('aria-label', `${label} Prompt 模板`);
                prompt.addEventListener('change', () => { workshopProject.settings.prompts ||= {}; workshopProject.settings.prompts[id] = prompt.value; });
                body.append(prompt);
                const promptActions = element('div', 'uvu-otome-editor-actions');
                promptActions.append(button('复制默认模板', async () => {
                    const defaultPrompt = window.UvUOtomeAI.stageTemplate(id);
                    try { await navigator.clipboard.writeText(defaultPrompt); showToast('默认模板已复制。'); }
                    catch (_) { showToast('当前浏览器不允许复制，请手动选择模板文本。'); }
                }, 'copy'), button('恢复默认模板', () => {
                    workshopProject.settings.prompts ||= {};
                    delete workshopProject.settings.prompts[id];
                    prompt.value = window.UvUOtomeAI.stageTemplate(id);
                    showToast('已恢复默认模板。');
                }, 'rotate-ccw'));
                body.append(promptActions);
            });
            body.append(element('p', 'uvu-otome-ai-status', '模型输出只会先显示为待审核提案。'));
            const output = element('pre', 'uvu-otome-ai-output');
            const accept = button('采纳当前提案', acceptWorkshopProposal, 'check', 'uvu-otome-ai-accept');
            accept.hidden = true;
            body.append(output, accept);
        } else {
            body.append(element('h2', '', '校验与打包'));
            const validation = window.UvUOtomeEngine.validateProject(workshopProject);
            const report = element('div', validation.valid ? 'uvu-otome-validation-ok' : 'uvu-otome-validation-errors');
            report.append(element('strong', '', validation.valid ? '结构校验通过' : `发现 ${validation.errors.length} 个问题`));
            validation.errors.forEach(error => report.append(element('p', '', error)));
            body.append(report);
            body.append(button('从入口试玩', () => startWorkshopPreview(), 'play'));
            body.append(button('导出剧本包 JSON', () => exportWorkshopProject(), 'download'));
            body.append(button('发布到本地书架', () => saveWorkshopProject(true), 'check', 'uvu-otome-button-primary'));
        }
        const footer = element('div', 'uvu-otome-editor-actions');
        if (workshopStep > 0) footer.append(button('上一步', () => { workshopStep -= 1; render(); }, 'chevron-left'));
        if (workshopStep < 3) footer.append(button('下一步', () => { workshopStep += 1; render(); }, 'chevron-right'));
        main.append(toolbar, steps, body, footer);
        root.append(main);
    }

    function workshopField(label, value, update, type) {
        const row = element('label', 'uvu-otome-field-label', label);
        const input = element(type === 'textarea' ? 'textarea' : 'input', 'uvu-otome-field');
        input.value = value;
        input.addEventListener('input', () => update(input.value));
        row.append(input);
        return row;
    }

    function variableEditor(id, variable, remove) {
        const row = element('div', 'uvu-otome-editor-option');
        const name = element('strong', '', id);
        const label = element('input', 'uvu-otome-field'); label.value = variable.label || '';
        label.setAttribute('aria-label', `${id} 显示名称`);
        label.addEventListener('input', () => { variable.label = label.value; });
        const fields = ['initial', 'min', 'max'].map(key => {
            const input = element('input', 'uvu-otome-field'); input.type = 'number'; input.value = variable[key] ?? 0;
            input.setAttribute('aria-label', `${id} ${key}`);
            input.addEventListener('input', () => { variable[key] = Number(input.value); });
            return input;
        });
        row.append(name, label, ...fields, button('删除属性', remove, 'trash-2'));
        return row;
    }

    async function exportWorkshopProject() {
        const validation = window.UvUOtomeEngine.validateProject(workshopProject);
        if (!validation.valid) { showToast(validation.errors[0]); return; }
        const blob = new Blob([JSON.stringify(workshopProject, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = element('a', ''); link.href = url; link.download = `${workshopProject.metadata.title.replace(/[\\/:*?"<>|]/g, '_')}.json`; link.click();
        URL.revokeObjectURL(url);
    }

    function startWorkshopPreview() {
        const validation = window.UvUOtomeEngine.validateProject(workshopProject);
        if (!validation.valid) { showToast(validation.errors[0]); return; }
        activeProject = structuredClone(workshopProject);
        projectId = activeProject.metadata.id;
        state = window.UvUOtomeEngine.createState(activeProject, newRunId());
        state.preview = true;
        openView('play');
    }

    function play() {
        const scene = currentNode();
        if (!scene) { view = 'detail'; render(); return; }

        const stage = element('main', 'uvu-otome-stage');
        const art = element('img', 'uvu-otome-stage-art');
        art.src = currentArtwork();
        art.alt = `${scene.name} 剧情背景`;
        const shade = element('div', 'uvu-otome-stage-shade');
        shade.setAttribute('aria-hidden', 'true');

        const hud = element('header', 'uvu-otome-game-hud');
        const location = element('div', 'uvu-otome-hud-location');
        location.append(button('退出游玩', () => openView('detail'), 'chevron-left', 'uvu-otome-glass-button'));
        const sceneInfo = element('div', 'uvu-otome-scene-info');
        sceneInfo.append(element('small', '', `第 ${state.clock.day} 天 · ${state.clock.period}`), element('strong', '', scene.type === 'map' ? '地图探索' : scene.location || '故事现场'));
        location.append(sceneInfo);
        hud.append(location);
        const hudActions = element('div', 'uvu-otome-game-hud-actions');
        hudActions.append(button(`${primaryStatLabel()} ${affectionValue()}`, () => {
            const { body } = openSheet('角色与属性', '关闭');
            Object.entries(state.vars).forEach(([key, value]) => {
                const definition = activeProject.variables[key];
                body.append(element('div', 'uvu-otome-play-record', `${definition?.label || key} ${value}`));
            });
            const flags = element('section', 'uvu-otome-profile-bag');
            flags.append(element('strong', '', '剧情标记'));
            const activeFlags = (activeProject.flags || []).filter(flag => state.flags.includes(flag.id));
            if (!activeFlags.length) flags.append(element('p', 'uvu-otome-empty', '还没有触发剧情标记。'));
            activeFlags.forEach(flag => flags.append(element('p', '', flag.label || flag.id)));
            body.append(flags);
            const bag = element('section', 'uvu-otome-profile-bag');
            bag.append(element('strong', '', '背包'));
            if (!state.inventory.length) bag.append(element('p', 'uvu-otome-empty', '还没有物品。'));
            state.inventory.forEach(item => {
                const definition = activeProject.items.find(entry => entry.id === item.itemId);
                bag.append(element('p', '', `${definition?.label || item.itemId} × ${item.count}`));
            });
            body.append(bag);
        }, 'smile', 'uvu-otome-glass-button'));
        if (activeProject.nodes.some(node => node.type === 'map')) hudActions.append(button('地图', enterMap, 'map', 'uvu-otome-glass-button'));
        if ((activeProject.chapters || []).length > 1) hudActions.append(button('章节', chooseChapter, 'list', 'uvu-otome-glass-button'));
        hudActions.append(button('外观', () => openAppearance(stage, art), 'settings', 'uvu-otome-glass-button'));
        hud.append(hudActions);

        const dialogueWrap = element('div', 'uvu-otome-dialogue-wrap');
        const dialogue = element('section', 'uvu-otome-dialogue');
        const speaker = element('strong', 'uvu-otome-dialogue-label', scene.name);
        const text = element('p', 'uvu-otome-dialogue-text');
        const dialogueTop = element('div', 'uvu-otome-dialogue-top');
        dialogueTop.append(speaker);
        dialogue.append(dialogueTop, text);
        renderLine(scene, text);

        const options = element('div', 'uvu-otome-options');
        if (scene.type === 'map') {
            const mapNode = activeProject.nodes.find(node => node.id === state.nodeId && node.type === 'map');
            const locations = mapNode?.locations || [];
            const status = element('p', 'uvu-otome-map-status', `行动点 ${state.clock.actionPoints} / ${activeProject.clock?.maxActionPoints || activeProject.clock?.initialActionPoints || 0}`);
            options.append(status);
            locations.forEach((place, index) => {
                const available = !place.condition || window.UvUOtomeEngine.conditionMatches(place.condition, state);
                const alreadyVisited = place.once && state.visitedLocations.includes(place.id);
                const enoughPoints = state.clock.actionPoints >= place.apCost;
                const label = `${place.title} · ${place.apCost} AP${alreadyVisited ? ' · 已探索' : !available ? ' · 条件未达成' : !enoughPoints ? ' · 行动点不足' : ''}`;
                const locationButton = button(label, () => visitMapLocation(place.id), 'map-pin', 'uvu-otome-choice');
                locationButton.disabled = alreadyVisited || !available || !enoughPoints;
                locationButton.prepend(element('span', 'uvu-otome-choice-number', index + 1));
                locationButton.append(element('small', '', place.description));
                options.append(locationButton);
            });
            options.append(button('回到剧情', leaveMap, 'arrow-left', 'uvu-otome-choice'));
            dialogue.classList.add('is-map-dialogue');
        } else if (scene.type === 'route') {
            (scene.routes || []).forEach((route, index) => {
                const available = !route.condition || window.UvUOtomeEngine.conditionMatches(route.condition, state);
                const target = sceneFor(activeProject, route.next);
                const label = route.title || target?.title || target?.name || `路线 ${index + 1}`;
                const routeButton = button(`${label}${available ? '' : ' · 条件未达成'}`, () => advance(route.next), 'route', 'uvu-otome-choice');
                routeButton.disabled = !available;
                routeButton.prepend(element('span', 'uvu-otome-choice-number', index + 1));
                options.append(routeButton);
            });
        } else if (scene.choices) {
            scene.choices.forEach((option, index) => {
                const available = !option.condition || window.UvUOtomeEngine.conditionMatches(option.condition, state);
                if (!available && option.visibility === 'hidden') return;
                const choice = button(`${option.text}${available ? '' : ' · 条件未达成'}`, () => advance(option.next, 0, option), '', 'uvu-otome-choice');
                choice.disabled = !available;
                const number = element('span', 'uvu-otome-choice-number', index + 1);
                number.setAttribute('aria-hidden', 'true');
                choice.prepend(number);
                options.append(choice);
            });
        } else if (scene.type === 'ending' || scene.ending) {
            dialogueTop.append(button('返回作品', () => openView('detail'), 'chevron-left', 'uvu-otome-continue'));
        } else if (scene.type === 'cg') {
            const next = button('继续', () => advance(scene.next), 'chevron-right', 'uvu-otome-continue');
            dialogueTop.append(next);
        } else if (scene.type === 'ai') {
            const generate = button(aiBusy ? '生成中…' : '开始 AI 演绎', () => runRealtimeScene(scene), 'wand-sparkles', 'uvu-otome-choice');
            generate.disabled = aiBusy;
            options.append(generate, button('跳过互动', () => advance(scene.next), 'chevron-right', 'uvu-otome-choice'));
        } else if (scene.next) {
            const next = button('点击继续', () => advance(scene.next), 'chevron-right', 'uvu-otome-continue');
            next.setAttribute('aria-label', '继续');
            dialogueTop.append(next);
            dialogue.classList.add('is-advanceable');
            dialogue.addEventListener('click', event => {
                if (!event.target.closest('button')) next.click();
            });
        } else {
            dialogueTop.append(button('返回作品', () => openView('detail'), 'chevron-left', 'uvu-otome-continue'));
        }
        dialogueWrap.append(options, dialogue);

        const tools = element('nav', 'uvu-otome-tools');
        tools.setAttribute('aria-label', '剧情快捷操作');
        tools.append(button('回看', history, 'book-open'));
        const auto = button('自动', () => togglePlayback('auto'), playback === 'auto' ? 'square' : 'play');
        auto.setAttribute('aria-pressed', String(playback === 'auto'));
        auto.disabled = scene.type !== 'dialogue' || !scene.next;
        tools.append(auto);
        const skip = button('快进', () => togglePlayback('skip'), 'chevron-right');
        skip.setAttribute('aria-pressed', String(playback === 'skip'));
        skip.disabled = scene.type !== 'dialogue' || !scene.next || !state.readNodeIds.includes(scene.id);
        tools.append(skip);
        const hide = button('隐藏', () => {
            stopAuto();
            playback = null;
            stage.classList.add('is-ui-hidden');
            [hud, dialogueWrap, tools].forEach(region => { region.inert = true; });
            stage.setAttribute('tabindex', '0');
            stage.setAttribute('aria-label', '剧情画面，按回车恢复界面');
            stage.focus();
        }, 'maximize-2');
        tools.append(hide);
        tools.append(button('存档', () => slots('save'), 'save'));
        tools.append(button('读档', () => slots('load'), 'download'));
        tools.append(button('播放设置', openPlaybackSettings, 'sliders-horizontal'));
        const rewind = button('回退', () => {
            stopAuto();
            if (window.UvUOtomeEngine.canUndo(state)) {
                state = window.UvUOtomeEngine.rollback(state);
                playback = null;
                void save('auto');
                render();
            } else showToast('已经是故事开头了。');
        }, 'refresh-cw', 'uvu-otome-history-tool');
        rewind.disabled = !window.UvUOtomeEngine.canUndo(state);
        tools.append(rewind);
        const redo = button('重做', () => {
            stopAuto();
            if (window.UvUOtomeEngine.canRedo(state)) {
                state = window.UvUOtomeEngine.redo(state);
                playback = null;
                persistUnlock(state.nodeId);
                void save('auto');
                render();
            }
        }, 'redo-2', 'uvu-otome-history-tool');
        redo.disabled = !window.UvUOtomeEngine.canRedo(state);
        tools.append(redo);

        applyAppearance(stage);
        const lower = element('div', 'uvu-otome-stage-bottom');
        lower.append(dialogueWrap, tools);
        stage.append(art, shade, hud, lower);
        stage.addEventListener('dblclick', event => {
            if (!event.target.closest('button,input,textarea,select') && !window.getSelection()?.toString()) hide.click();
        });
        let swipe;
        dialogue.addEventListener('touchstart', e => {
            swipe = e.touches.length === 1 && dialogue.scrollHeight <= dialogue.clientHeight ? e.touches[0] : null;
        }, { passive: true });
        dialogue.addEventListener('touchend', e => {
            const end = e.changedTouches[0];
            if (swipe && end && end.clientY - swipe.clientY > 65 && Math.abs(end.clientX - swipe.clientX) < 35) hide.click();
            swipe = null;
        }, { passive: true });
        stage.addEventListener('click', event => {
            if (!event.target.closest('button')) restoreStage();
        });
        stage.addEventListener('keydown', event => {
            if (stage.classList.contains('is-ui-hidden') && ['Enter', ' ', 'Escape'].includes(event.key)) {
                event.preventDefault();
                restoreStage();
            }
        });

        root.append(stage);

        function restoreStage() {
            if (stage.classList.contains('is-ui-hidden')) {
                render();
                root.querySelector('.uvu-otome-tools [aria-label="隐藏"]').focus();
            }
        }

        function togglePlayback(mode) {
            playback = playback === mode ? null : mode;
            render();
            if (mode === 'skip' && !playback && scene.next && !state.readNodeIds.includes(state.nodeId)) showToast('快进只跳过已读对白。');
        }
    }

    function applyAppearance(stage) {
        stage.style.setProperty('--uvu-otome-glass-alpha', glassOpacity / 100);
        stage.classList.toggle('is-reading', improveLegibility);
    }

    function openSheet(label, closeLabel) {
        const activeButton = document.activeElement?.getAttribute('aria-label');
        const wasPlaying = Boolean(playback);
        stopAuto();
        playback = null;
        const panel = element('dialog', 'uvu-otome-sheet');
        const title = element('h2', '', label);
        title.id = 'uvu-otome-sheet-title';
        panel.setAttribute('aria-labelledby', title.id);
        const body = element('div', 'uvu-otome-sheet-body');
        const status = element('p', 'uvu-otome-sheet-status');
        status.setAttribute('role', 'status');
        panel.append(title, body, status, button(closeLabel, () => panel.close(), 'x'));
        panel.addEventListener('close', () => {
            if (!panel.isConnected) return;
            panel.remove();
            if (wasPlaying && screen.classList.contains('active')) {
                render();
                [...root.querySelectorAll('button')].find(control => control.getAttribute('aria-label') === activeButton)?.focus();
            }
        }, { once: true });
        root.append(panel);
        panel.showModal();
        return { panel, body, status };
    }

    function openAppearance(stage, art) {
        const { body } = openSheet('舞台外观', '返回剧情');
        const range = element('input', 'uvu-otome-opacity-range');
        range.type = 'range';
        range.min = '35';
        range.max = '86';
        range.value = glassOpacity;
        const amount = element('output', '', `${glassOpacity}%`);
        const opacity = element('label', 'uvu-otome-appearance-field');
        opacity.append(element('span', '', '面板不透明度'), amount, range);
        const checkbox = element('input', '');
        checkbox.type = 'checkbox';
        checkbox.checked = improveLegibility;
        const reading = element('label', 'uvu-otome-appearance-field');
        reading.append(element('span', '', '增强文字可读性'), checkbox);
        range.addEventListener('input', () => {
            glassOpacity = Number(range.value);
            amount.value = `${glassOpacity}%`;
            improveLegibility = checkbox.checked = false;
            applyAppearance(stage);
        });
        checkbox.addEventListener('change', () => {
            improveLegibility = checkbox.checked;
            applyAppearance(stage);
        });
        body.append(opacity, reading);
    }

    function openPlaybackSettings() {
        const { body } = openSheet('播放设置', '返回剧情');
        const speed = element('input', 'uvu-otome-opacity-range');
        speed.type = 'range'; speed.min = '5'; speed.max = '80'; speed.value = playbackSettings.typingInterval;
        const speedValue = element('output', '', `${playbackSettings.typingInterval} ms`);
        const speedRow = element('label', 'uvu-otome-appearance-field');
        speedRow.append(element('span', '', '打字速度'), speedValue, speed);
        speed.addEventListener('input', () => {
            playbackSettings.typingInterval = Number(speed.value);
            speedValue.value = `${speed.value} ms`;
            persistPlaybackSettings();
        });

        const delay = element('input', 'uvu-otome-opacity-range');
        delay.type = 'range'; delay.min = '500'; delay.max = '6000'; delay.step = '100'; delay.value = playbackSettings.autoDelay;
        const delayValue = element('output', '', `${(playbackSettings.autoDelay / 1000).toFixed(1)} 秒`);
        const delayRow = element('label', 'uvu-otome-appearance-field');
        delayRow.append(element('span', '', '自动播放停留'), delayValue, delay);
        delay.addEventListener('input', () => {
            playbackSettings.autoDelay = Number(delay.value);
            delayValue.value = `${(playbackSettings.autoDelay / 1000).toFixed(1)} 秒`;
            persistPlaybackSettings();
        });

        const instant = element('input', ''); instant.type = 'checkbox'; instant.checked = playbackSettings.instantText;
        const instantRow = element('label', 'uvu-otome-appearance-field');
        instantRow.append(element('span', '', '直接显示全文'), instant);
        instant.addEventListener('change', () => {
            playbackSettings.instantText = instant.checked;
            persistPlaybackSettings();
            if (instant.checked) revealLine(currentNode());
        });

        const audioStatus = element('p', 'uvu-otome-sheet-status', '音频默认关闭。请先在工坊为当前节点关联本地资源，再手动播放。');
        const mute = element('input', '');
        mute.type = 'checkbox'; mute.checked = playbackSettings.audioMuted;
        const muteRow = element('label', 'uvu-otome-appearance-field');
        muteRow.append(element('span', '', '静音'), mute);
        mute.addEventListener('change', () => {
            playbackSettings.audioMuted = mute.checked;
            persistPlaybackSettings();
            applyAudioVolume();
            if (!mute.checked && playbackSettings.autoBgm) maybePlayNodeBgm();
        });

        const autoBgm = element('input', '');
        autoBgm.type = 'checkbox'; autoBgm.checked = playbackSettings.autoBgm;
        const autoBgmRow = element('label', 'uvu-otome-appearance-field');
        autoBgmRow.append(element('span', '', '进入节点自动播放背景音乐'), autoBgm);
        autoBgm.addEventListener('change', () => {
            playbackSettings.autoBgm = autoBgm.checked;
            persistPlaybackSettings();
            if (autoBgm.checked) maybePlayNodeBgm();
            else audioPlayers.bgm?.pause();
        });

        const scene = currentNode();
        const audioActions = element('div', 'uvu-otome-playback-audio-actions');
        [['bgm', '播放背景音乐', scene?.bgmId], ['sfx', '播放音效', scene?.sfxId], ['voice', '播放语音', scene?.voiceId]].forEach(([kind, label, mediaId]) => {
            const action = button(label, () => {
                if (!playAudio(kind, mediaId)) showToast(`${label.replace('播放', '')}未关联资源或当前已静音。`);
            }, 'play');
            action.disabled = !audioSource(activeProject, mediaId);
            audioActions.append(action);
        });

        const volumeRows = [];
        [['bgmVolume', '背景音乐音量'], ['sfxVolume', '音效音量'], ['voiceVolume', '语音音量']].forEach(([key, label]) => {
            const range = element('input', 'uvu-otome-opacity-range');
            range.type = 'range'; range.min = '0'; range.max = '100'; range.value = Math.round(playbackSettings[key] * 100);
            const amount = element('output', '', `${range.value}%`);
            const row = element('label', 'uvu-otome-appearance-field');
            row.append(element('span', '', label), amount, range);
            range.addEventListener('input', () => {
                playbackSettings[key] = Number(range.value) / 100;
                amount.value = `${range.value}%`;
                persistPlaybackSettings();
                applyAudioVolume();
            });
            volumeRows.push(row);
        });
        body.append(speedRow, delayRow, instantRow, audioStatus, muteRow, autoBgmRow, audioActions, ...volumeRows);
    }

    function chooseChapter() {
        const { panel, body } = openSheet('章节回放', '返回剧情');
        body.append(element('p', 'uvu-otome-sheet-status', '开始章节会创建一个独立周目，重新初始化本周目属性。已解锁的 CG 与结局图鉴会保留。'));
        for (const chapter of activeProject.chapters || []) {
            const firstNode = activeProject.nodes.find(node => node.chapterId === chapter.id);
            const start = firstNode || (chapter.id === activeProject.chapters[0]?.id ? sceneFor(activeProject, activeProject.entryNode) : null);
            const control = button(start ? `从「${chapter.title}」开始` : `${chapter.title} · 尚无节点`, () => {
                if (!start) return;
                const preview = state?.preview === true;
                state = window.UvUOtomeEngine.createState(activeProject, newRunId());
                state.nodeId = start.id;
                if (preview) state.preview = true;
                panel.close();
                playback = null;
                maybePlayNodeBgm();
                openView('play');
                void save('auto');
            }, 'play');
            control.disabled = !start;
            body.append(control);
        }
    }

    async function slots(mode) {
        const { panel, body, status } = openSheet(mode === 'save' ? '保存进度' : '读取存档', '取消');
        body.classList.add('uvu-otome-slot-list');
        const numbers = mode === 'load' ? ['auto', 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
        const forProject = projectId;
        let selectedRun = state?.runId || '';
        let list;
        try {
            if (mode === 'load') {
                const runs = await window.UvUOtomeStorage.listSaveRuns(forProject);
                if (!panel.open || projectId !== forProject) return;
                selectedRun = runs.find(run => run.runId === selectedRun)?.runId ?? runs[0]?.runId ?? '';
                if (runs.length > 1) {
                    const chooser = element('select', 'uvu-otome-field');
                    chooser.setAttribute('aria-label', '读取存档周目');
                    for (const [index, run] of runs.entries()) {
                        const label = run.runId ? '周目 ' + (runs.length - index) : '旧格式存档';
                        chooser.append(new Option(label + ' · ' + new Date(run.savedAt).toLocaleString(), run.runId));
                    }
                    chooser.value = selectedRun;
                    chooser.addEventListener('change', () => {
                        loadRevision++;
                        selectedRun = chooser.value;
                        void populate();
                    });
                    body.append(chooser);
                }
            }
            list = element('div', 'uvu-otome-slot-list');
            body.append(list);
        } catch (_) { status.textContent = '存档读取失败，请检查本地存储。'; return; }
        let listRevision = 0;
        async function populate() {
            const revision = ++listRevision, runId = selectedRun;
            list.replaceChildren();
            let existing;
            try { existing = await window.UvUOtomeStorage.listSaves(forProject, runId); }
            catch (_) {
                if (revision === listRevision) status.textContent = '存档读取失败，请检查本地存储。';
                return;
            }
            if (!panel.open || projectId !== forProject || revision !== listRevision) return;
            status.textContent = '';
            renderSlots(existing, runId);
        }
        function renderSlots(existing, runId) {
            const quickSave = existing.find(row => row.slotId === 'quick');
            const quickButton = button(mode === 'save' ? '快速存档' : '快速读档', async () => {
                if (mode === 'save') {
                    if (quickSave && !window.confirm('覆盖本周目的快速存档吗？')) return;
                    if (await save('quick', status) && panel.open) {
                        panel.close();
                        showToast('已保存快速进度');
                    }
                } else await load('quick', false, panel, runId);
            }, mode === 'save' ? 'save' : 'download', 'uvu-otome-quick-save');
            quickButton.disabled = mode === 'load' && !quickSave;
            if (quickSave) quickButton.append(element('small', '', new Date(quickSave.savedAt).toLocaleString()));
            list.append(quickButton);
            for (const i of numbers) {
                const id = slotId(i);
                const row = existing.find(item => item.slotId === id || (i !== 'auto' && item.slotId === `manual-${i}`));
                if (!panel.open) return;
                const label = i === 'auto' ? '自动存档' : `存档 ${i}`;
                const detail = row ? saveSummaryText(row) : '空存档';
                const slotButton = button('', async () => {
                    if (mode === 'save' && state) {
                        if (row && !window.confirm(`覆盖${label}吗？`)) return;
                        if (await save(i, status) && panel.open) {
                            panel.close();
                            showToast(`已保存到存档 ${i}`);
                        }
                    } else if (row) await load(i, false, panel, runId);
                }, 'save', `uvu-otome-slot${row ? ' is-filled' : ''}`);
                slotButton.setAttribute('aria-label', `${label} · ${detail}`);
                slotButton.prepend(element('span', 'uvu-otome-slot-number', i === 'auto' ? 'A' : String(i)));
                if (row?.thumbnailRef) {
                    const preview = element('img', 'uvu-otome-slot-preview');
                    preview.src = mediaSource(activeProject, row.thumbnailRef);
                    preview.alt = '';
                    slotButton.append(preview);
                }
                slotButton.append(element('strong', '', label), element('small', '', detail));
                list.append(slotButton);
            }
        }
        await populate();
    }

    function saveSummaryText(row) {
        const parts = [];
        if (row.summary?.chapter) parts.push(row.summary.chapter);
        if (Number.isFinite(row.summary?.day)) parts.push(`第 ${row.summary.day} 天`);
        const variables = Object.entries(row.summary?.variables || {}).slice(0, 2);
        variables.forEach(([id, value]) => {
            const definition = activeProject.variables?.[id];
            parts.push(`${definition?.label || id} ${value}`);
        });
        parts.push(new Date(row.savedAt).toLocaleString());
        return parts.join(' · ');
    }

    function history() {
        const { body } = openSheet('剧情回看', '返回剧情');
        body.append(element('p', 'uvu-otome-sheet-status', '选择一条记录回到当时进度，后续路线可用「重做」恢复。'));
        if (!state.history.length) body.append(element('p', 'uvu-otome-empty', '还没有已读剧情。'));
        state.history.forEach((item, index) => {
            const scene = sceneFor(activeProject, item.nodeId);
            if (!scene && !item.text) return;
            const entry = element('article', 'uvu-otome-history-entry');
            entry.append(element('strong', '', scene?.name || item.locationId || '剧情记录'), element('p', '', item.text || scene?.text || ''));
            entry.setAttribute('role', 'button');
            entry.setAttribute('tabindex', '0');
            entry.setAttribute('aria-label', `回到剧情记录 ${index + 1}：${scene?.name || item.locationId || '剧情记录'}`);
            entry.addEventListener('click', () => restoreHistoryEntry(index));
            entry.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); restoreHistoryEntry(index); }
            });
            body.append(entry);
        });
    }

    function restoreHistoryEntry(index) {
        const targetLength = index + 1;
        let restored = state;
        while (restored.history.length > targetLength && window.UvUOtomeEngine.canUndo(restored)) {
            restored = window.UvUOtomeEngine.rollback(restored);
        }
        if (restored.history.length !== targetLength || restored.nodeId !== restored.history[index]?.nodeId) {
            showToast('这条记录对应的回退快照已不可用。');
            return;
        }
        state = restored;
        persistUnlock(state.nodeId);
        void save('auto');
        root.querySelector('dialog[open]')?.close();
        render();
    }

    function render() {
        stopAuto();
        stopTyping();
        const scene = view === 'play' ? currentNode() : null;
        if (scene && !['dialogue'].includes(scene.type)) playback = null;
        if (!scene?.next || (playback === 'skip' && !state.readNodeIds.includes(state.nodeId))) playback = null;
        root.replaceChildren();
        if (view === 'shelf') shelf();
        else if (view === 'detail') detail();
        else if (view === 'gallery') gallery();
        else if (view === 'workshop') workshop();
        else play();
        if (playback && scene?.type === 'dialogue') {
            const tick = () => {
                autoTimer = window.setTimeout(() => {
                    if (!screen.classList.contains('active') || root.querySelector('dialog[open]') || view !== 'play'
                        || currentNode()?.id !== scene.id || playback === null) return;
                    if (!isLineComplete(scene)) { tick(); return; }
                    advance(scene.next);
                }, playback === 'skip' ? 450 : (isLineComplete(scene) ? playbackSettings.autoDelay : 80));
            };
            tick();
        }
    }

    new MutationObserver(() => {
        if (screen.classList.contains('active')) {
            render();
        } else {
            stopAuto();
            stopTyping();
            stopAudio();
            playback = null;
            root.querySelector('dialog[open]')?.close();
        }
    }).observe(screen, { attributes: true, attributeFilter: ['class'] });
})();
