/* Wallet screens are injected separately so the existing chat and app flows stay untouched. */
(() => {
    if (document.getElementById('wallet-screen')) return;
    const host = document.createElement('div');
    host.innerHTML = `
    <section id="wallet-screen" class="screen wallet-screen oao-ui-surface" aria-labelledby="wallet-title">
      <header class="app-header wallet-header">
        <button class="back-btn" data-target="more-screen" aria-label="返回">‹</button>
        <h1 id="wallet-title" class="title">钱包</h1><button id="wallet-ledger-all" class="wallet-all-link">账单</button>
      </header>
      <main class="wallet-content">
        <section class="wallet-overview" aria-label="零钱余额">
          <div class="wallet-overview-label">零钱</div><div id="wallet-balance" class="wallet-balance">¥ 0.00</div>
          <div class="wallet-actions oao-actions oao-actions-three">
            <button class="btn btn-primary" data-wallet-action="transfer">转账</button><button class="btn btn-secondary" data-wallet-action="recharge">转回零钱</button><button class="btn btn-secondary" data-wallet-action="receive">收款</button>
          </div>
        </section>
        <nav class="wallet-shortcuts" aria-label="钱包服务">
          <button data-wallet-view="cards"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2ZM3 9h18M6 15h4"/></svg>银行卡</button>
          <button data-wallet-view="family"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 5.5a5.4 5.4 0 0 0-7.6 0l-.4.5-.5-.5A5.4 5.4 0 0 0 4 13.2l8 7.3 8-7.3a5.4 5.4 0 0 0 0-7.7Z"/></svg>亲属卡</button>
          <button data-wallet-view="bills"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h14v18l-3.5-2L12 21l-3.5-2L5 21ZM9 8h6M9 12h5"/></svg>账单</button>
        </nav>
        <section class="wallet-home-cards">
          <div class="wallet-section-heading"><h2>我的银行卡</h2><button data-wallet-view="cards">全部 <span aria-hidden="true">›</span></button></div>
          <div id="wallet-home-deck" class="wallet-deck" aria-label="虚拟银行卡"></div>
        </section>
        <section class="wallet-home-bills">
          <div class="wallet-section-heading"><h2>最近账单</h2><button data-wallet-view="bills">全部 <span aria-hidden="true">›</span></button></div>
          <div id="wallet-home-rows" class="wallet-rows"></div>
        </section>
      </main>
    </section>
    <section id="wallet-cards-screen" class="screen wallet-screen oao-ui-surface" aria-labelledby="wallet-cards-title">
      <header class="app-header wallet-header"><button class="back-btn" data-wallet-back aria-label="返回钱包">‹</button><h1 id="wallet-cards-title" class="title">银行卡</h1><span></span></header>
      <main class="wallet-content wallet-sub-content">
        <div id="wallet-card-deck" class="wallet-deck wallet-large-deck" aria-label="银行卡卡组，可左右滑动切换"></div>
        <div class="wallet-card-hint">点按翻面 · 左右滑动切卡</div>
        <div id="wallet-card-list" class="wallet-list"></div>
        <button id="wallet-add-card" class="wallet-outline-button btn btn-primary">＋ 添加虚拟卡</button>
      </main>
    </section>
    <section id="wallet-family-screen" class="screen wallet-screen oao-ui-surface" aria-labelledby="wallet-family-title">
      <header class="app-header wallet-header"><button class="back-btn" data-wallet-back aria-label="返回钱包">‹</button><h1 id="wallet-family-title" class="title">亲属卡</h1><span></span></header>
      <main class="wallet-content wallet-sub-content"><p class="wallet-muted">只在 OAO 内模拟亲属卡额度与消费。</p><div id="wallet-family-list" class="wallet-list"></div><button id="wallet-add-family" class="wallet-outline-button btn btn-primary">＋ 开通亲属卡</button></main>
    </section>
    <section id="wallet-bills-screen" class="screen wallet-screen oao-ui-surface" aria-labelledby="wallet-bills-title">
      <header class="app-header wallet-header"><button class="back-btn" data-wallet-back aria-label="返回钱包">‹</button><h1 id="wallet-bills-title" class="title">账单</h1><span></span></header>
      <main id="wallet-bills-content" class="wallet-content wallet-sub-content">
        <div class="wallet-bill-filters oao-field-stack" aria-label="账单筛选">
          <label>月份<select id="wallet-bill-month" aria-label="按月份筛选"></select></label>
          <label>收支<select id="wallet-bill-direction" aria-label="按收支筛选"><option value="all">全部</option><option value="expense">支出</option><option value="income">收入</option></select></label>
          <label>分类<select id="wallet-bill-category" aria-label="按分类筛选"></select></label>
          <label>角色<select id="wallet-bill-role" aria-label="按角色筛选"></select></label>
        </div>
        <div class="wallet-book-actions"><button type="button" id="wallet-record">记一笔</button><button type="button" id="wallet-csv">导出筛选结果 CSV</button></div>
        <section id="wallet-bills-summary" class="wallet-bills-summary" aria-live="polite"></section>
        <div id="wallet-bills-list" class="wallet-rows"></div>
      </main>
    </section>
    <div id="wallet-entry-prompt" class="wallet-backdrop" hidden><div class="wallet-sheet wallet-entry-sheet oao-ui-surface" role="dialog" aria-modal="true" aria-labelledby="wallet-entry-title"><button class="wallet-sheet-close" data-wallet-close aria-label="关闭">×</button><h2 id="wallet-entry-title"></h2><div id="wallet-entry-body" class="oao-field-stack"></div><div class="wallet-entry-actions oao-actions"><button class="btn btn-neutral" data-wallet-cancel>取消</button><button class="wallet-primary btn btn-primary" data-wallet-continue>继续</button></div></div></div>
    <div id="wallet-pin-prompt" class="wallet-backdrop wallet-pin-backdrop" hidden><section class="wallet-sheet wallet-pin-sheet" role="dialog" aria-modal="true" aria-labelledby="wallet-pin-title"><div class="wallet-sheet-grab"></div><button class="wallet-sheet-close" data-wallet-close aria-label="关闭">×</button><h2 id="wallet-pin-title">请输入支付密码</h2><div id="wallet-pin-purpose" class="wallet-pin-purpose"></div><div id="wallet-pin-dots" class="wallet-pin-dots" aria-hidden="true"></div><div id="wallet-pin-error" class="wallet-pin-error" aria-live="polite"></div><div id="wallet-pin-keypad" class="wallet-pin-keypad"></div><button class="wallet-pin-cancel" data-wallet-close>取消</button></section></div>`;
    (document.querySelector('.phone-screen') || document.body).append(host);
})();
