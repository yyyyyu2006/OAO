// --- 搜索聊天记录模块 ---

const SearchSystem = {
    currentScope: 'all', // 'all' or chatId
    currentResults: [],
    searchTimer: null,
    searchController: null,
    cancelPendingSearch() {
        clearTimeout(this.searchTimer);
        this.searchController?.abort();
        this.searchController = null;
    },
    
    // 初始化
    init() {
        // 绑定筛选器点击事件
        const scopeSelect = document.getElementById('search-scope-select');
        if (scopeSelect) {
            scopeSelect.addEventListener('click', () => this.openScopeModal());
        }

        // 绑定忽略状态栏开关事件
        const ignoreStatusSwitch = document.getElementById('search-ignore-status');
        if (ignoreStatusSwitch) {
            ignoreStatusSwitch.addEventListener('change', () => {
                const keyword = document.getElementById('search-history-input').value.trim();
                this.performSearch(keyword);
            });
        }

        // 绑定搜索输入事件
        const input = document.getElementById('search-history-input');
        if (input) {
            input.addEventListener('input', (e) => {
                // 防抖
                this.cancelPendingSearch();
                this.searchTimer = setTimeout(() => {
                    this.performSearch(e.target.value.trim());
                }, 300);
            });
            
            input.addEventListener('keydown', (e) => {
                if (e.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') {
                    this.performSearch(e.target.value.trim());
                    input.blur();
                }
            });
        }

        // 绑定取消/返回按钮
        const cancelBtn = document.getElementById('search-cancel-btn');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                this.closeSearchScreen();
            });
        }
        
        // 模态框关闭事件
        const scopeModal = document.getElementById('search-scope-modal');
        if (scopeModal) {
            scopeModal.addEventListener('click', (e) => {
                if (e.target === scopeModal) {
                    scopeModal.classList.remove('visible');
                }
            });
        }
    },

    // 打开搜索界面
    open() {
        this.cancelPendingSearch();
        // 重置状态
        this.currentScope = 'all';
        this.updateScopeUI();
        document.getElementById('search-history-input').value = '';
        document.getElementById('search-results-container').innerHTML = `
            <div class="search-placeholder">
                <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
                <p>输入关键词搜索聊天记录</p>
            </div>
        `;
        
        switchScreen('search-history-screen');
        setTimeout(() => {
            document.getElementById('search-history-input').focus();
        }, 100);
    },

    closeSearchScreen() {
        this.cancelPendingSearch();
        switchScreen('more-screen'); // 返回上一个屏幕
    },

    // 执行搜索
    async performSearch(keyword) {
        this.cancelPendingSearch();
        const controller = new AbortController();
        this.searchController = controller;
        const isCurrent = () => !controller.signal.aborted && this.searchController === controller && document.getElementById('search-history-screen')?.classList.contains('active');
        const container = document.getElementById('search-results-container');
        if (!keyword) {
            this.currentResults = [];
            container.innerHTML = '';
            return;
        }

        const ignoreStatus = document.getElementById('search-ignore-status')?.checked;
        const results = [];
        
        // 1. 确定搜索范围
        let targets = [];
        if (this.currentScope === 'all') {
            targets = [
                ...db.characters.map(c => ({...c, type: 'private'})),
                ...db.groups.map(g => ({...g, type: 'group'}))
            ];
        } else {
            const char = db.characters.find(c => c.id === this.currentScope);
            if (char) targets.push({...char, type: 'private'});
            else {
                const group = db.groups.find(g => g.id === this.currentScope);
                if (group) targets.push({...group, type: 'group'});
            }
        }

        // 2. 遍历搜索
        let totalCount = 0;
        
        for (const chat of targets) {
            if (!chat.history || chat.history.length === 0) continue;

            const scopeRegex = ignoreStatus && chat.type === 'private' ? chat.statusPanel?.regexPattern : null;
            const matches = [];
            const history = chat.history.slice();
            for (let offset = 0; offset < history.length; offset += 100) {
                if (!isCurrent()) return;
                const batch = history.slice(offset, offset + 100).filter(msg =>
                    typeof msg.content === 'string' && msg.content && !this.isSpecialMessage(msg.content, msg) && !(ignoreStatus && msg.isStatusUpdate));
                const jobs = ignoreStatus ? batch.flatMap(msg => {
                    const source = msg.statusSnapshot?.regex || scopeRegex;
                    return source ? [{ source, flags: 'g', text: msg.content }] : [];
                }) : [];
                try {
                    if (jobs.length) await prepareStatusRegexJobs(jobs, controller.signal);
                } catch (error) {
                    if (error.name === 'AbortError') return;
                    console.error('状态栏搜索处理失败:', error);
                }
                if (!isCurrent()) return;
                for (const msg of batch) {
                    const source = ignoreStatus ? (msg.statusSnapshot?.regex || scopeRegex) : null;
                    let content = msg.content;
                    if (source) {
                        try { content = content.replace(createStatusRegex(source, 'g'), ''); }
                        catch (error) { console.error('Invalid status regex:', error); }
                    }
                    const displayContent = this.parseMessageContent(content, msg);
                    if (!displayContent.toLowerCase().includes(keyword.toLowerCase())) continue;
                    matches.push({
                        ...msg, content: displayContent, originalContent: msg.content,
                        chatId: chat.id, chatType: chat.type,
                        chatName: chat.type === 'private' ? chat.remarkName : chat.name, chatAvatar: chat.avatar
                    });
                }
            }

            if (matches.length > 0) {
                // 按时间倒序
                matches.sort((a, b) => b.timestamp - a.timestamp);
                
                results.push({
                    chatId: chat.id,
                    chatType: chat.type,
                    name: chat.type === 'private' ? chat.remarkName : chat.name,
                    avatar: chat.avatar,
                    myName: chat.myName, // 保存用户在该聊天中的名字
                    count: matches.length,
                    messages: matches
                });
                totalCount += matches.length;
            }
        }

        if (!isCurrent()) return;
        // 3. 渲染结果
        if (totalCount === 0) {
            container.innerHTML = `
                <div class="search-placeholder">
                    <p>未找到包含“${this.escapeHtml(keyword)}”的记录</p>
                </div>
            `;
            return;
        }

        this.currentResults = results;
        
        // 按匹配数量排序
        results.sort((a, b) => b.count - a.count);

        if (this.currentScope === 'all') {
            this.renderOverview(results, totalCount, keyword);
        } else {
            // 如果是单聊范围，直接展示详情列表
            this.renderDetail(results[0], keyword, true);
        }
    },

    // 渲染概览页 (按角色分组)
    renderOverview(results, totalCount, keyword) {
        const container = document.getElementById('search-results-container');
        container.innerHTML = '';

        // 统计头图
        const header = document.createElement('div');
        header.className = 'search-stat-header';
        header.innerHTML = `共找到 <strong>${totalCount}</strong> 条关于 “<strong>${this.escapeHtml(keyword)}</strong>” 的记录`;
        container.appendChild(header);

        // 列表
        const list = document.createElement('div');
        list.className = 'search-group-list';

        results.forEach(group => {
            const item = createLegacyPanelButton();
            item.className = 'search-group-item';
            
            // 获取最新一条匹配消息作为预览
            const previewMsg = group.messages[0].content;
            
            item.innerHTML = `
                <img src="${group.avatar}" class="search-group-avatar" alt="">
                <div class="search-group-info">
                    <div class="search-group-name">
                        <span>${this.escapeHtml(group.name)}</span>
                        <span class="search-group-count">${group.count}条</span>
                    </div>
                    <div class="search-group-preview">${this.escapeHtml(previewMsg)}</div>
                </div>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#ccc" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
            `;

            item.addEventListener('click', () => {
                this.renderDetail(group, keyword);
            });

            list.appendChild(item);
        });

        container.appendChild(list);
    },

    // 渲染详情页 (消息列表)
    renderDetail(group, keyword, isDirectMode = false) {
        const container = document.getElementById('search-results-container');
        container.innerHTML = '';

        // 头部导航 (如果是从概览点进来的，需要返回按钮)
        if (!isDirectMode) {
            const header = document.createElement('div');
            header.className = 'search-detail-header';
            header.innerHTML = `
                <button class="search-back-btn" aria-label="返回搜索结果">‹</button>
                <div class="search-detail-title">${this.escapeHtml(group.name)} (${group.count}条)</div>
            `;
            header.querySelector('.search-back-btn').addEventListener('click', () => {
                // 重新渲染概览
                const keyword = document.getElementById('search-history-input').value.trim();
                this.performSearch(keyword);
            });
            container.appendChild(header);
        } else {
             // 直达模式也显示个标题比较好
            const header = document.createElement('div');
            header.className = 'search-detail-header';
            header.innerHTML = `
                <div class="search-detail-title">${this.escapeHtml(group.name)} (${group.count}条)</div>
            `;
            container.appendChild(header);
        }

        const list = document.createElement('div');
        list.className = 'search-result-list';

        group.messages.forEach(msg => {
            const item = document.createElement('div');
            item.className = 'search-result-item';
            
            const date = new Date(msg.timestamp);
            const timeStr = `${date.getFullYear()}/${pad(date.getMonth()+1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
            
            // 高亮关键词
            const highlightedContent = this.highlightKeyword(msg.content, keyword);

            // 获取显示名字
            let displayName = '';
            if (msg.role === 'user') {
                displayName = group.myName || '我';
            } else {
                if (group.chatType === 'private') {
                    displayName = group.name; 
                } else {
                    displayName = msg.senderId ? '成员' : '成员';
                }
            }

            item.innerHTML = `
                <div class="search-result-header">
                    <span class="search-result-name">${this.escapeHtml(displayName)}</span>
                    <span class="search-result-time">${timeStr}</span>
                </div>
                <div class="search-result-content">${highlightedContent}</div>
            `;
            
            list.appendChild(item);
        });

        container.appendChild(list);
    },

    // 关键词高亮处理
    highlightKeyword(content, keyword) {
        const text = String(content ?? '');
        if (!keyword) return this.escapeHtml(text);
        const regex = new RegExp(escapeMessageRegex(keyword), 'gi');
        const fragments = [];
        let lastIndex = 0;
        // Match literal source text before escaping, so HTML entities cannot become partial matches.
        for (const match of text.matchAll(regex)) {
            fragments.push(this.escapeHtml(text.slice(lastIndex, match.index)),
                '<span class="keyword-highlight">', this.escapeHtml(match[0]), '</span>');
            lastIndex = match.index + match[0].length;
        }
        fragments.push(this.escapeHtml(text.slice(lastIndex)));
        return fragments.join('');
    },

    // 打开筛选范围模态框
    openScopeModal() {
        const modal = document.getElementById('search-scope-modal');
        const list = document.getElementById('search-scope-list');
        list.innerHTML = '';

        // 全部选项
        this.createScopeItem(list, 'all', '全部范围', '', this.currentScope === 'all');

        // 角色
        db.characters.forEach(c => {
            this.createScopeItem(list, c.id, c.remarkName, c.avatar, this.currentScope === c.id);
        });

        // 群组
        db.groups.forEach(g => {
            this.createScopeItem(list, g.id, g.name, g.avatar, this.currentScope === g.id);
        });

        modal.classList.add('visible');
    },

    createScopeItem(container, id, name, avatar, isSelected) {
        const item = createLegacyPanelButton();
        item.setAttribute('aria-pressed', String(isSelected));
        item.className = `scope-item ${isSelected ? 'selected' : ''}`;
        
        let iconHtml = '';
        if (id === 'all') {
            iconHtml = `<div class="scope-avatar scope-all"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 7 M18 15a5 5 0 0 1 4 5v1"/></svg></div>`;
        } else {
            iconHtml = `<img src="${avatar}" class="scope-avatar" alt="">`;
        }

        item.innerHTML = `
            ${iconHtml}
            <span class="scope-name">${this.escapeHtml(name)}</span>
            ${isSelected ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>' : ''}
        `;

        item.addEventListener('click', () => {
            this.currentScope = id;
            this.updateScopeUI();
            document.getElementById('search-scope-modal').classList.remove('visible');
            
            // 如果已有关键词，立即刷新搜索
            const keyword = document.getElementById('search-history-input').value.trim();
            if (keyword) {
                this.performSearch(keyword);
            }
        });

        container.appendChild(item);
    },

    updateScopeUI() {
        const selectText = document.querySelector('#search-scope-select span');
        if (this.currentScope === 'all') {
            selectText.textContent = '搜索范围：全部';
        } else {
            const target = db.characters.find(c => c.id === this.currentScope) || db.groups.find(g => g.id === this.currentScope);
            if (target) {
                const name = target.remarkName || target.name;
                selectText.textContent = `搜索范围：${name}`;
            }
        }
    },

    isSpecialMessage(content, msg) {
        if (!content) return true;
        
        const urlRegex = /^(https?:\/\/[^\s]+\.(?:jpg|jpeg|png|gif|webp|bmp|svg)|data:image\/[a-z]+;base64,)/i;
        const imageRecogRegex = /\[.*?发来了一张图片：\]/;
        const voiceRegex = /\[.*?的语音：.*?\]/;
        const photoVideoRegex = /\[.*?发来的照片\/视频：.*?\]/;
        const transferRegex = /\[.*?的转账：.*?元.*?\]|\[.*?给你转账：.*?元.*?\]|\[.*?向.*?转账：.*?元.*?\]/;
        const stickerRegex = /\[.*?的表情包：.*?\]|\[.*?发送的表情包：.*?\]/;
        const giftRegex = /\[.*?送来的礼物：.*?\]|\[.*?向.*?送来了礼物：.*?\]/;
        const htmlRegex = /<[a-z][\s\S]*>/i;

        if (giftRegex.test(content)) return true;
        if (stickerRegex.test(content)) return true;
        if (voiceRegex.test(content)) return true;
        if (photoVideoRegex.test(content)) return true;
        if (transferRegex.test(content)) return true;
        if (imageRecogRegex.test(content) || (msg.parts && msg.parts.some(p => p.type === 'image'))) return true;
        if (msg.parts && msg.parts.some(p => p.type === 'html')) return true;
        if (htmlRegex.test(content)) return true;
        if (urlRegex.test(content)) return true;

        return false;
    },

    parseMessageContent(content, msg) {
        if (msg?.type === 'link-share' && msg.linkShare) return [msg.linkShare.title, msg.linkShare.url].filter(Boolean).join(' · ');
        if (!content) return '';
        
        // 虽然 filter 阶段已经过滤了大部分特殊消息，
        // 但保留转换逻辑以防万一，或者处理残留的格式
        
        // 2. 普通文本处理
        let text = content.trim();
        const plainTextMatch = text.match(/^\[.*?：([\s\S]*)\]$/);
        if (plainTextMatch && plainTextMatch[1]) {
            text = plainTextMatch[1].trim();
        }
        text = text.replace(/\[发送时间:.*?\]$/, '').trim(); 
        
        return text;
    },

    escapeHtml(text) {
        if (!text) return '';
        return text
            .replace(/&/g, "&amp;")   // 修复：替换为 &amp;
            .replace(/</g, "&lt;")    // 修复：替换为 &lt;
            .replace(/>/g, "&gt;")    // 修复：替换为 &gt;
            .replace(/"/g, "&quot;")  // 修复：解决了你的红色报错
            .replace(/'/g, "&#039;");
    }
    
};

// 暴露给全局
window.SearchSystem = SearchSystem;
