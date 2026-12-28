(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const markup = `<div class="app ins" id="app">

  <!-- ===== left: characters & chat files ===== -->
  <aside class="sidebar" id="sidebar" aria-label="角色与聊天记录">
    <div class="side-head">
      <div class="tt">
        <h1>线下</h1>
        <div class="sub">OFFLINE · 面对面走剧情</div>
      </div>
      <button class="new-btn" id="newChatBtn"></button>
    </div>
    <label class="side-search" id="sideSearchWrap">
      <input id="sideSearch" type="text" placeholder="搜角色、聊天或场景">
    </label>
    <div class="side-scroll" id="sideBody"></div>
    <div class="side-foot" id="sideFoot"></div>
  </aside>

  <!-- ===== center: story chat ===== -->
  <div class="main-col">
    <header class="topbar">
      <div class="top-group" id="topLeft"></div>
      <span class="top-sep" aria-hidden="true"></span>
      <button class="top-title" id="topTitleBtn" aria-label="聊天管理" title="聊天管理">
        <span class="t" id="topTitle">—</span>
        <span class="s" id="topSub">—</span>
        <span class="top-chev" id="topChev" aria-hidden="true"></span>
      </button>
      <div class="top-group" id="topRight"></div>
    </header>

    <div class="member-bar" id="memberBar"></div>

    <div class="chat-scroll" id="chatScroll">
      <div class="chat-inner">
        <div id="chatBody"></div>
        <div class="typing" id="typing">
          <span class="dots"><i></i><i></i><i></i></span>
          <span id="typingText">正在生成…</span>
        </div>
      </div>
    </div>

    <footer class="composer-wrap">
      <div id="commandHints" class="command-hints" aria-label="快捷操作" hidden></div>
      <div class="opt-menu" id="optMenu" role="menu" aria-label="更多功能"></div>
      <div class="composer-inner">
        <div class="input-row">
          <button class="opt-btn" id="optBtn" aria-label="展开更多功能" aria-haspopup="true" aria-expanded="false"></button>
          <textarea aria-label="输入剧情" id="composerInput" rows="1" placeholder="说点什么 · *动作*、「对白」"></textarea>
          <button class="send-btn" id="sendBtn" aria-label="发送" disabled></button>
        </div>
      </div>
    </footer>
  </div>

  <!-- ===== right drawer ===== -->
  <div class="scrim" id="scrim"></div>
  <aside class="drawer" id="drawer" aria-label="设置面板">
    <div class="drawer-head">
      <div class="drawer-tt"><h2 id="drawerTitle">面板</h2><span class="drawer-en" id="drawerEn"></span></div>
      <button class="icon-btn" id="drawerClose" aria-label="关闭面板"></button>
    </div>
    <div class="drawer-body" id="drawerBody"></div>
  </aside>

  <div class="overlay" id="overlay"><div class="sheet" id="sheet" role="dialog" aria-modal="true" tabindex="-1"></div></div>
  <div class="toast" id="toast" role="status"></div>
  <input type="file" id="importFile" accept=".json,application/json" hidden>
</div>`;
    /* ================= icons ================= */
    function ic(paths, fill){
      return '<svg viewBox="0 0 24 24" fill="'+(fill?"currentColor":"none")+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+paths+'</svg>';
    }
    const ICONS = {
      menu: ic('<path d="M4 7h16M4 12h16M4 17h16"/>'),
      plus: ic('<path d="M12 5v14M5 12h14"/>'),
      search: ic('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>'),
      card: ic('<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10.5" r="2.4"/><path d="M5.6 17.4c.8-1.7 2-2.5 3.4-2.5s2.6.8 3.4 2.5M15.5 9h3M15.5 12.5h3"/>'),
      book: ic('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4a2 2 0 0 0-2-2H6.5A2.5 2.5 0 0 0 4 4.5v15Z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>'),
      sliders: ic('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>'),
      palette: ic('<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="7.5" r="1" fill="currentColor"/><circle cx="15.5" cy="10" r="1" fill="currentColor"/><path d="M12 21c-1.5 0-2-1-2-2s1-1.6 2.4-1.6H15a6 6 0 0 0 6-6"/>'),
      gear: ic('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>'),
      x: ic('<path d="m6 6 12 12M18 6 6 18"/>'),
      send: ic('<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>'),
      stop: ic('<rect x="7" y="7" width="10" height="10" rx="2"/>', true),
      edit: ic('<path d="M16.8 4.2a2.3 2.3 0 0 1 3.2 3.2L8.5 19l-4.2 1.2L5.5 16Z"/>'),
      copy: ic('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
      branch: ic('<circle cx="6" cy="5" r="2.4"/><circle cx="6" cy="19" r="2.4"/><circle cx="18" cy="7" r="2.4"/><path d="M6 7.4v9.2M18 9.4c0 4.5-6 3.6-9.4 5.6"/>'),
      eyeOff: ic('<path d="M3 3l18 18M10.6 5.2A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a17.6 17.6 0 0 1-3 3.7M6.6 6.9A16.9 16.9 0 0 0 2.5 12S6 19 12 19c1.5 0 2.9-.4 4.1-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
      eye: ic('<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>'),
      trash: ic('<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>'),
      chevL: ic('<path d="m14.5 5.5-6 6.5 6 6.5"/>'),
      chevR: ic('<path d="m9.5 5.5 6 6.5-6 6.5"/>'),
      chevU: ic('<path d="m6 14 6-6 6 6"/>'),
      chevD: ic('<path d="m6 10 6 6 6-6"/>'),
      refresh: ic('<path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5"/>'),
      continueIc: ic('<path d="M5 12h13M13 6l6 6-6 6"/>'),
      wand: ic('<path d="m5 19 9.5-9.5M15 4l.7 1.8L17.5 6.5l-1.8.7L15 9l-.7-1.8L12.5 6.5l1.8-.7ZM19 11l.5 1.2 1.2.5-1.2.5L19 14.5l-.5-1.3-1.2-.5 1.2-.5Z"/>'),
      note: ic('<path d="M6 3h9l4 4v14H6Z"/><path d="M15 3v4h4M9 12h6M9 16h6"/>'),
      download: ic('<path d="M12 4v11M7 11l5 5 5-5"/><path d="M4 20h16"/>'),
      upload: ic('<path d="M12 15V4M7 8.5 12 3.5l5 5"/><path d="M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13A1.5 1.5 0 0 0 20 19.5V17"/>'),
      check: ic('<path d="m5 13 4 4L19 7"/>'),
      flag: ic('<path d="M5 21V4c4-2 7 2 11 0v9c-4 2-7-2-11 0"/>'),
      dots: ic('<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>'),
      plug: ic('<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4"/>'),
      chats: ic('<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.5 10.5h7M8.5 13.5h4"/>'),
      code: ic('<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>')
    };
    function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(m){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m];});}
    /* ================= themes (player customization) ================= */
    const THEMES = [
      {id:"ins",name:"INS 白灰",desc:"默认 · 文字流与点线",vars:{"--bg":"#fbfbfc","--paper":"#ffffff","--ink":"#1b1b1f","--ink2":"#74747c","--ink3":"#b2b2ba","--line":"#ececef","--line2":"#dbdbe0","--soft":"#f4f4f6","--accent":"#1b1b1f","--accent-ink":"#ffffff","--q":"#1b1b1f"}},
      {id:"mono",name:"白灰极简",desc:"纯粹黑白灰",vars:{"--bg":"#f7f7f8","--paper":"#ffffff","--ink":"#17171a","--ink2":"#6e6e76","--ink3":"#a6a6ae","--line":"#e7e7ea","--line2":"#d5d5da","--soft":"#f1f1f3","--accent":"#17171a","--accent-ink":"#ffffff","--q":"#17171a"}},
      {id:"rose",name:"雾粉灰",desc:"低饱和粉灰",vars:{"--bg":"#faf6f7","--paper":"#ffffff","--ink":"#3d3438","--ink2":"#8a7a80","--ink3":"#bdaeb3","--line":"#eee1e5","--line2":"#e0ccd2","--soft":"#f6ecee","--accent":"#b98a96","--accent-ink":"#ffffff","--q":"#a06a7a"}},
      {id:"blue",name:"浅蓝灰",desc:"雾蓝 · 干净",vars:{"--bg":"#f4f8fb","--paper":"#ffffff","--ink":"#2c3a44","--ink2":"#6d828f","--ink3":"#a3b8c4","--line":"#e0ebf2","--line2":"#c9dde9","--soft":"#ebf3f8","--accent":"#7aa7c7","--accent-ink":"#ffffff","--q":"#4d7fa3"}},
      {id:"paper",name:"米纸",desc:"暖纸 · 书卷气",vars:{"--bg":"#f7f3ec","--paper":"#fffdf8","--ink":"#3f3a33","--ink2":"#857b6d","--ink3":"#b8ad9c","--line":"#eae1d2","--line2":"#dccfb6","--soft":"#f1e9db","--accent":"#a08c6a","--accent-ink":"#ffffff","--q":"#7d6a4a"}},
      {id:"sage",name:"灰绿",desc:"鼠尾草灰绿",vars:{"--bg":"#f5f7f4","--paper":"#ffffff","--ink":"#333b34","--ink2":"#74806f","--ink3":"#aab5a4","--line":"#e2e8de","--line2":"#ccd6c4","--soft":"#edf1e9","--accent":"#7d9271","--accent-ink":"#ffffff","--q":"#5c7352"}},
      {id:"night",name:"夜幕",desc:"深灰 · 夜读",vars:{"--bg":"#161618","--paper":"#1f1f22","--ink":"#ececee","--ink2":"#a6a6ae","--ink3":"#6e6e76","--line":"#2c2c30","--line2":"#3d3d42","--soft":"#26262b","--accent":"#ececee","--accent-ink":"#17171a","--q":"#ffffff"}}
    ];
    const ACCENTS = ["#17171a","#52525b","#b98a96","#d9a7b4","#7aa7c7","#a8c8e4","#a08c6a","#7d9271","#8a7ca8","#c07a5a"];
    function defaultTheme(){
      return {themeId:"ins", layout:"ins", vars:JSON.parse(JSON.stringify(THEMES[0].vars)),
        texture:"none", reading:false, readingWidth:640, fontSize:15, lineHeight:2.05, radius:22, avaShape:"circle",
        msgFont:"sans", msgStyle:"tavern",
        showAva:true, showTime:true, showStatus:true, customCss:""};
    }
    const DRAWER_TABS = [
      {id:"api", label:"API 连接", en:"API CONNECTION", icon:"plug"},
      {id:"preset", label:"预设", en:"PRESET", icon:"sliders"},
      {id:"world", label:"世界书", en:"WORLD BOOK", icon:"book"},
      {id:"card", label:"角色卡", en:"CHARACTER", icon:"card"},
      {id:"note", label:"作者注释", en:"AUTHOR NOTE", icon:"note"},
      {id:"customize", label:"美化", en:"THEME", icon:"palette"},
      {id:"settings", label:"设置", en:"SETTINGS", icon:"gear"}
    ];

    async function mountView(host) {
        const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
        const style = document.createElement('link');
        style.rel = 'stylesheet';
        style.href = 'css/modules/offline.css?v=migration-1';
        const loaded = new Promise((resolve, reject) => {
            style.onload = resolve;
            style.onerror = () => reject(new Error('线下样式载入失败'));
        });
        root.innerHTML = markup + '<style id="userCss"></style>';
        root.prepend(style);
        await loaded;
        return root;
    }

    app.view = { mountView, icons: ICONS, esc, themes: THEMES, accents: ACCENTS, defaultTheme, tabs: DRAWER_TABS };
})();
