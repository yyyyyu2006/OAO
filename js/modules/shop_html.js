document.addEventListener('DOMContentLoaded', () => {
    const shopHtml = `
    <header class="app-header">
        <button class="back-btn" aria-label="返回聊天" data-target="chat-room-screen">‹</button>
        <div class="title-container">
            <h1 class="title">商城</h1>
        </div>
        <div class="action-btn-group">
            <button class="action-btn" id="shop-refresh-btn" title="重新进货">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 22px; height: 22px;">
                    <path d="M23 4v6h-6"></path>
                    <path d="M1 20v-6h6"></path>
                    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
                </svg>
            </button>
            <button class="action-btn" id="shop-more-btn" title="更多">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 24px; height: 24px;">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
            </button>
        </div>
    </header>
    <div class="shop-tabs"></div>
    <main class="content" id="shop-content-container"></main>
    <div id="shop-delivery-modal" class="modal-overlay">
        <div class="modal-window">
            <h3 id="shop-delivery-item-name">确认订单</h3>
            <div class="delivery-options" role="group" aria-label="配送方式">
                <div role="button" tabindex="0" data-oao-key class="delivery-option-card active" aria-pressed="true" data-type="timed" onclick="selectDeliveryOption('timed')">
                    <div class="delivery-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 .01 0M12 7v5l3 2"/></svg></div>
                    <div class="delivery-info">
                        <div class="delivery-title">定时送达</div>
                        <div class="delivery-desc">预计 30 分钟内送达</div>
                    </div>
                    <div class="delivery-check"></div>
                </div>
                <div role="button" tabindex="0" data-oao-key class="delivery-option-card" aria-pressed="false" data-type="instant" onclick="selectDeliveryOption('instant')">
                    <div class="delivery-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2 4 14h7l-1 8 10-13h-7Z"/></svg></div>
                    <div class="delivery-info">
                        <div class="delivery-title">即时送达</div>
                        <div class="delivery-desc">立即送出</div>
                    </div>
                    <div class="delivery-check"></div>
                </div>
                <div role="button" tabindex="0" data-oao-key class="delivery-option-card" aria-pressed="false" data-type="pickup" onclick="selectDeliveryOption('pickup')">
                    <div class="delivery-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11v9h16v-9M3 9l2-5h14l2 5M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M10 20v-5h4v5"/></svg></div>
                    <div class="delivery-info">
                        <div class="delivery-title">门店自提</div>
                        <div class="delivery-desc">凭口令领取</div>
                    </div>
                    <div class="delivery-check"></div>
                </div>
                <div role="button" tabindex="0" data-oao-key class="delivery-option-card" aria-pressed="false" data-type="pay-for-me" onclick="selectDeliveryOption('pay-for-me')">
                    <div class="delivery-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18v13H3ZM3 10h18M7 15h3"/></svg></div>
                    <div class="delivery-info">
                        <div class="delivery-title">让Ta买单</div>
                        <div class="delivery-desc">发送代付请求</div>
                    </div>
                    <div class="delivery-check"></div>
                </div>
            </div>
            
            <div id="pickup-code-input-container" style="display: none;">
                <label for="shop-pickup-code">自提口令</label>
                <input type="text" id="shop-pickup-code" placeholder="输入取货码/口令">
            </div>

            <div class="oao-actions">
                <button id="shop-delivery-confirm" class="btn btn-primary">确认下单</button>
                <button id="shop-delivery-cancel" class="btn btn-neutral">取消</button>
            </div>
        </div>
    </div>

    <!-- Shop More ActionSheet -->
    <div id="shop-more-actionsheet" class="action-sheet-overlay">
        <div class="action-sheet">
            <button class="action-sheet-button" id="shop-pickup-btn">提取商品</button>
            <button class="action-sheet-button" id="shop-category-manage-btn">自定义分类</button>
            <button class="action-sheet-button danger cancel" id="shop-more-cancel-btn">取消</button>
        </div>
    </div>

    <!-- Shop Category Manage Modal -->
    <div id="shop-category-manage-modal" class="modal-overlay">
        <div class="modal-window">
            <h3>商城分类管理</h3>
            <div class="oao-field-heading">
                <label for="shop-item-count">每类进货数量</label>
                <input type="number" class="oao-number" id="shop-item-count" value="8" min="1" max="20">
            </div>
            <div id="shop-category-list"></div>
            <div class="form-group oao-field-stack">
                <label for="shop-cat-prompt">添加新分类</label>
                <div class="oao-actions">
                    <input type="text" id="shop-cat-id" aria-label="英文标识" placeholder="英文 ID" required>
                    <input type="text" id="shop-cat-name" aria-label="显示名称" placeholder="显示名称" required>
                </div>
                <textarea id="shop-cat-prompt" aria-label="分类提示词" rows="3" placeholder="下次进货时，AI 应生成哪些商品？" required></textarea>
                <button id="shop-add-category-btn" class="btn btn-secondary">添加分类</button>
            </div>
            <button id="shop-category-close-btn" class="btn btn-primary">完成</button>
        </div>
    </div>

    <!-- Shop Pickup Modal -->
    <div id="shop-pickup-modal" class="modal-overlay">
        <div class="modal-window">
            <h3>提取商品</h3>
            <div class="form-group">
                <label for="shop-pickup-input">订单中的自提口令</label>
                <input type="text" id="shop-pickup-input" placeholder="例如：888888 或 汪汪汪">
            </div>
            <div class="oao-actions">
                <button id="shop-pickup-confirm" class="btn btn-primary">确认提取</button>
                <button id="shop-pickup-cancel" class="btn btn-neutral">取消</button>
            </div>
        </div>
    </div>
    `;
    const container = document.getElementById('shop-screen');
    if (container) {
        container.innerHTML = shopHtml;
    }
});
