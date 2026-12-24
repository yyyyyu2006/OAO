# OAO · UI 面板改造清单

本表按**用户任务**盘点，组合入口、编辑、菜单、弹窗、空态、错误、展开及保存重开。同一组件的状态不算多块面板。保护面和没有现行入口的旧壳也列出，但不会因此算作已完成业务改造。

**范围：** 92 组，684 个不重复状态。以改造前本地 `d599140` 为界，保留 `index.html` 入口。设计规范见[组件与令牌](oao-ui-system.md)，中间批次、原有问题和专项回归见[进度](oao-ui-progress.md)。

## 验证口径

下表是首轮完整截图批次，不是发布版逐项重测。后续主题兼容修订沿用已有的定向证据，最后一次禁用态样式降权只核对了源码。详见[收尾记录](oao-ui-progress.md#compat-close)。

| 宽度 | 有效渲染 / 状态 | 记录输入 | 截图前已有输入 | 仅渲染 | 图片含滚动 | 异常 |
|---|---:|---:|---:|---:|---:|---:|
| 375 | 684 / 684 | 639 | 602 | 45 | 968 | 0 |
| 430 | 684 / 684 | 639 | 602 | 45 | 942 | 0 |

- 依据 `outputs/ui-audit/` 中 `final-375`、`final-430` 的 `rows.jsonl` 与 PNG；同名复测取最后一次，不累计。另有 66 个匹配的 375px 改造前对照状态。离线逐图索引在 `outputs/ui-review/index.html`；这些本地证据不进发布包。
- **输入**指页面收到可信点击、指针抬起、键盘或 change 等事件，包括切换、取消、退出。它只说明执行过交互，不代表完成了该页全部路径，也不保证入口就是从首页点进。部分状态用原 UI 函数挂载、隔离数据或本地服务替身；直接填入文字但没有上述事件也记为仅渲染。**渲染**需目标可见、有尺寸、有截图，且没有脚本或页面异常。
- 分组行数字为“有效渲染 / 总状态；有输入”，同一状态的 375、430 两次不相加。下方按截图时机列出状态名，便于在离线索引定位。U92 只是旧壳外观和局部交互，不代表业务入口。未测试外部授权、真实聊天库、付费请求、真实支付、真机浏览器或第三方整套主题。
- 304 份源码中的 312 条候选去重为 271 条；重复模板、内部节点、备用壳的处理依据见进度记录。表内“对照”指仅读取或保护的相关文件，未列为本次修改。
- 公共层：[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)、[`css/oao-tokens.css`](../css/oao-tokens.css)、[`css/oao-ui.css`](../css/oao-ui.css)、[`css/modules/feature_refinements.css`](../css/modules/feature_refinements.css)、[`css/modules/input_outline_reset.css`](../css/modules/input_outline_reset.css)、[`css/modules/ui_harmony.css`](../css/modules/ui_harmony.css)、[`index.html`](../index.html)、[`js/ui.js`](../js/ui.js)。覆盖令牌、控件、焦点和原有弹层层叠。其他跨面板样式见对应分组。

## 分类

- 全局与设置 · U01–U18 · 18 组
- 聊天、联系人与社交 · U19–U37 · 19 组
- 知识、记忆与日常工具 · U38–U59 · 22 组
- 文件、媒体与创作 · U60–U72 · 13 组
- 生活、娱乐与独立应用 · U73–U83 · 11 组
- 音乐与特殊保护面 · U84–U91 · 8 组
- 旧壳与非独立容器 · U92–U92 · 1 组

## 全局与设置

### U01 · 更多、封面与主页预设

- 修改：[`js/modules/more_menu.js`](../js/modules/more_menu.js)、[`js/modules/settings_customize.js`](../js/modules/settings_customize.js)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`more_menu.css`](../more_menu.css)
- 问题：背景上传与小图标错位，导入预览及帮助层次混杂
- 处理：封面共用图片框与文件焦点，预设操作同列；导出再导入到预览；保留 Menu 与封面样式挂钩
- 验证：375px：6/6；有输入 5 ｜ 430px：6/6；有输入 5。未覆盖个人主页
- 渲染：`more`
- 操作后截图：`home-preset` `home-import` `home-help` `more-background` `more-background-keys`

### U02 · 功能工作台、筛选与二改外观

- 修改：[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：入口重复解释，预览像另一个保存区
- 处理：按功能分组，预览实际字号，保留真实重置与保存
- 验证：375px：5/5；有输入 4 ｜ 430px：5/5；有输入 4
- 渲染：`hub`
- 操作后截图：`hub-more` `appearance` `appearance-saved`
- 截图后操作：`hub-search`

### U03 · API 主副服务、模型、运行增强

- 修改：[`js/modules/settings_api.js`](../js/modules/settings_api.js)、[`css/modules/model_picker.css`](../css/modules/model_picker.css)、[`css/modules/derived_features.css`](../css/modules/derived_features.css)
- 问题：模型选择与拉取异高，展开符挤出行尾
- 处理：文字占剩余列，按钮定标；正方形箭头绕中心旋转
- 验证：375px：6/6；有输入 5 ｜ 430px：6/6；有输入 5。模型列表为隔离样本，不连真实服务
- 渲染：`api-settings`
- 操作后截图：`api-expanded` `api-model` `api-model-empty` `api-model-manual` `api-monitor`

### U04 · 用户参考相册、选图与标记

- 修改：[`index.html`](../index.html)、[`css/modules/visual_reference_album.css`](../css/modules/visual_reference_album.css)
- 问题：文字标签、文件输入与勾选挤成一列
- 处理：拆分标签与备注，保留识图授权与限制；选图、保存、重开
- 验证：375px：4/4；有输入 3 ｜ 430px：4/4；有输入 3。仅使用内置图
- 渲染：`api-reference`
- 操作后截图：`api-photo` `api-saved` `api-edit`

### U05 · MiniMax 语音、导演与试听

- 修改：[`js/modules/settings_api.js`](../js/modules/settings_api.js)、[`css/modules/derived_features.css`](../css/modules/derived_features.css)、[`js/modules/derived_icons.js`](../js/modules/derived_icons.js)
- 问题：图标和文字被误作纯图标，试听与保存缩成方块
- 处理：按可见文本判定工具类型；操作等高，语速、音量成对
- 验证：375px：3/3；有输入 2 ｜ 430px：3/3；有输入 2。未调用付费语音
- 渲染：`voice-config`
- 操作后截图：`voice-director` `voice-preview`

### U06 · API 预设与管理

- 修改：[`js/modules/settings_api.js`](../js/modules/settings_api.js)、[`index.html`](../index.html)
- 问题：长名挤压应用、改名、删除
- 处理：先列名称，再排等宽动作；保留空态
- 验证：375px：2/2；有输入 2 ｜ 430px：2/2；有输入 2
- 操作后截图：`api-manage` `api-presets-full`

### U07 · CoT、通话条目、XML 帮助和预设

- 修改：[`js/modules/cot_settings.js`](../js/modules/cot_settings.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)、[`index.html`](../index.html)。对照：[`css/modules/cot_settings.css`](../css/modules/cot_settings.css)
- 问题：只读动作留空，标题与工具争宽
- 处理：分段切换、按可见工具排布，帮助保留结构示例；恢复原标题标签与选择器箭头，控件关联标题
- 验证：375px：5/5；有输入 3 ｜ 430px：5/5；有输入 3。未改提示词
- 渲染：`cot-settings` `cot-xml-help`
- 操作后截图：`cot-call` `cot-editor` `cot-presets`

### U08 · 状态栏预设列表、新建、预览、保存

- 修改：[`js/modules/more_menu.js`](../js/modules/more_menu.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)、[`index.html`](../index.html)。对照：[`more_menu.css`](../more_menu.css)
- 问题：长预设名挤操作，测试值与状态混排
- 处理：字段按顺序分段，正则结果就近显示；保存重开
- 验证：375px：4/4；有输入 3 ｜ 430px：4/4；有输入 3
- 渲染：`status-bar-manager`
- 操作后截图：`status-editor` `status-preview` `status-presets`

### U09 · 个性化、壁纸、字体、声音与图标

- 修改：[`js/modules/settings_customize.js`](../js/modules/settings_customize.js)、[`js/modules/settings_presets.js`](../js/modules/settings_presets.js)、[`css/settings.css`](../css/settings.css)
- 问题：上传难以键盘操作，原生选择器与自绘箭头并存
- 处理：文件控件保留 Tab，焦点绘至可见标签；预览与恢复分层；保留旧 div、字体读数 span 和原样式入口
- 验证：375px：10/10；有输入 8 ｜ 430px：10/10；有输入 8
- 操作后截图：`customize-sound-settings` `customize-icon-settings` `customize-font-settings` `font-modal` `customize-sound-settings-keys` `customize-font-settings-keys` `customize-icon-settings-keys` `wallpaper-keys`
- 渲染：`customize` `wallpaper`

### U10 · 气泡、人设、字体、声音预设与导入导出

- 修改：[`js/modules/settings_presets.js`](../js/modules/settings_presets.js)、[`index.html`](../index.html)
- 问题：同类弹窗各写列表与行内间距
- 处理：名称折行，共用预设列表及操作网格，危险色只给删除
- 验证：375px：11/11；有输入 8 ｜ 430px：11/11；有输入 8
- 渲染：`presets-manage` `font-manage` `globalcss-manage`
- 操作后截图：`preset-export` `preset-down` `preset-bubble` `preset-import` `preset-persona` `preset-css` `preset-font` `preset-sound`

### U11 · 全局 CSS、导入预览、对比和展开

- 修改：[`js/modules/settings_customize.js`](../js/modules/settings_customize.js)、[`js/modules/text_editor.js`](../js/modules/text_editor.js)、[`js/ui.js`](../js/ui.js)
- 问题：导出菜单挤占编辑器，查找与展开同形
- 处理：文字区、文件动作与预设分行；沿用 1900 样式注入和清空路径
- 验证：375px：4/4；有输入 4 ｜ 430px：4/4；有输入 4
- 操作后截图：`customize-global-css` `css-menu` `css-compare` `css-expanded`

### U12 · 系统通知、免打扰及后台状态

- 修改：[`index.html`](../index.html)、[`css/modules/derived_features.css`](../css/modules/derived_features.css)
- 问题：开关与状态未对齐
- 处理：同一开关轨道、状态文字就近排列
- 验证：375px：2/2；有输入 2 ｜ 430px：2/2；有输入 2。未申请系统推送权限
- 操作后截图：`notify` `notify-private`

### U13 · 存储分析、缓存、资源检查、导入导出与持久化

- 修改：[`css/modules/storage.css`](../css/modules/storage.css)、[`js/modules/storage.js`](../js/modules/storage.js)、[`js/modules/storage_html.js`](../js/modules/storage_html.js)
- 问题：图例缺项，压缩与备份说明重复，操作尺寸不一
- 处理：图例补足；分清压缩、备份用途与敏感选项；健康检查、JSON 导出、清理预览；存储条仅默认模式加间距，自定义样式保留原分段布局
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。不清除实际数据；浏览器存储授权取决于平台
- 截图后操作：`storage-analysis` `disk-share` `disk-persist`
- 操作后截图：`disk-import` `disk-cache` `disk-limits` `disk-health` `disk-all-resources`

### U14 · 教程、更新日志、引导、云备份帮助和提示

- 修改：[`js/modules/tutorial.js`](../js/modules/tutorial.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`css/modules/tutorial.css`](../css/modules/tutorial.css)
- 问题：长内容受固定高度截断，展开标题不可聚焦
- 处理：按内容展开，使用按钮，保留备份与凭据提示
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9。仅检查本地和缺配置错误
- 截图后操作：`tutorial` `tu-release` `tu-guide`
- 操作后截图：`tu-expand` `tu-log` `tu-cloud` `tu-help` `tu-reminder` `tu-cloud-actions`

### U15 · 错误详情、长提示、样式救援

- 修改：[`js/main.js`](../js/main.js)、[`js/utils.js`](../js/utils.js)、[`index.html`](../index.html)
- 问题：错误内容与关闭区相挤，救援依赖异常样式有风险
- 处理：长文换行，可滚动；救援保留独立内联兜底
- 验证：375px：3/3；有输入 3 ｜ 430px：3/3；有输入 3
- 截图后操作：`tu-rescue` `tu-long` `tu-error`

### U16 · 控制台

- 修改：[`js/modules/console.js`](../js/modules/console.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`css/modules/console.css`](../css/modules/console.css)
- 问题：导航、筛选、日志的字号混杂
- 处理：统一工具尺度，保留日志等宽、主动深色与横向代码阅读
- 验证：375px：1/1；有输入 1 ｜ 430px：1/1；有输入 1
- 操作后截图：`console`

### U17 · 酒馆连接、文件模式、角色绑定与交接

- 修改：[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/panel_sheets.css`](../css/modules/panel_sheets.css)、[`css/modules/monochrome_panels.css`](../css/modules/monochrome_panels.css)
- 问题：折叠标题隐藏后入口消失，导航与交接争宽
- 处理：按连接模式展示原选项，保留快捷交接、帮助与状态
- 验证：375px：11/11；有输入 10 ｜ 430px：11/11；有输入 10。未使用真实酒馆或中继
- 渲染：`story-bridge`
- 截图后操作：`br-home`
- 操作后截图：`br-connection` `br-handoff` `br-guide` `br-tt` `br-binding` `br-tt-mode` `br-guide-tt` `br-tt-relay` `br-diagnostics`

### U18 · 酒馆审核、存档、楼层、摘要及配图

- 修改：[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`js/modules/panel_artwork.js`](../js/modules/panel_artwork.js)、[`css/modules/lenso_panels.css`](../css/modules/lenso_panels.css)
- 问题：返回与长标题冲突，筛选窄，角色图比例不稳
- 处理：标题分列，搜索框留足宽度，楼层与摘要独立编辑
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。未把未审核内容写入记忆
- 操作后截图：`br-review` `br-search` `br-art` `br-load` `br-archive` `br-scene` `br-floor` `br-summary`

## 聊天、联系人与社交

### U19 · 会话列表、新建角色、导入与分组

- 修改：[`js/modules/chat_list.js`](../js/modules/chat_list.js)、[`css/chat.css`](../css/chat.css)、[`js/ui.js`](../js/ui.js)
- 问题：固定列宽造成长名末字掉行，分组弹窗工具混排
- 处理：标题与时间合理分列；新建、移动、编辑同组对齐；保留旧分组、底栏、预览及时间挂钩；默认顶部图标用透明热区，非空全局 CSS 时让位给作者
- 验证：375px：11/11；有输入 9 ｜ 430px：11/11；有输入 9。导入只看确认；未解锁真实角色
- 渲染：`chat-list` `folder-list`
- 操作后截图：`add-char` `folder-new` `folder-edit` `chat-st`
- 截图后操作：`folder-move` `folder-empty` `chat-import` `chat-long` `chat-empty`

### U20 · 通讯录、个人资料、专属、绑定、个人卡和用量

- 修改：[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)、[`js/modules/my_profile_html.js`](../js/modules/my_profile_html.js)。对照：[`contacts.css`](../contacts.css)
- 问题：资料头与统计争宽，绑定列表与头像不齐
- 处理：个人卡保留图像，工具、行高、选择器规范化；恢复通讯录原样式表，附加样式独立加载
- 验证：375px：7/7；有输入 4 ｜ 430px：7/7；有输入 4
- 渲染：`profile-card` `contact-list` `phone-list`
- 操作后截图：`my-profile` `profile-bind` `profile-excl` `profile-tokens`

### U21 · 记录搜索、范围选择和结果详情

- 修改：[`js/modules/search.js`](../js/modules/search.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)、[`index.html`](../index.html)。对照：[`css/modules/search.css`](../css/modules/search.css)
- 问题：底栏覆盖末项，长范围名挤动按钮
- 处理：搜索区独立，长名折行，底部可滚至最后
- 验证：375px：5/5；有输入 4 ｜ 430px：5/5；有输入 4
- 渲染：`search`
- 操作后截图：`search-scope` `search-detail` `scope-long`
- 截图后操作：`search-all`

### U22 · 聊天导航、扩展、消息菜单、多选和引用

- 修改：[`css/chat.css`](../css/chat.css)、[`js/modules/chat_room_html.js`](../js/modules/chat_room_html.js)、[`js/ui.js`](../js/ui.js)
- 问题：工具和消息操作字体漂移，危险操作与一般操作同级
- 处理：保留聊天标题原行高；菜单、编辑、范围预览与确认分层；表情管理栏保留旧子容器与操作顺序；编辑时间字段沿用旧主题宽度
- 验证：375px：13/13；有输入 13 ｜ 430px：13/13；有输入 13。不删个人历史或请求真实回复
- 操作后截图：`x-delete` `msg-menu` `msg-edit` `msg-select` `msg-debug` `msg-add` `msg-quote` `msg-deletion` `msg-block` `msg-thought` `msg-reroll` `msg-reselect` `chat-expansion`

### U23 · 红包、转账、礼物、时间跳转、语音与截图

- 修改：[`index.html`](../index.html)、[`css/chat.css`](../css/chat.css)
- 问题：并列动作受垂直 margin 干扰，金额、单位与文字偏移
- 处理：用操作网格和字段行；保留确认、金额及预览
- 验证：375px：9/9；有输入 8 ｜ 430px：9/9；有输入 8。不涉及真实支付、录音或转账
- 操作后截图：`x-redpacket` `x-wallet-transfer` `x-gift` `x-timeskip` `x-capture` `x-voice` `capture-result` `x-voice-full`
- 渲染：`msg-transfer-sheet`

### U24 · 聊天存档与切换

- 修改：[`css/modules/panel_sheets.css`](../css/modules/panel_sheets.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：卡片层级与工具间距不一
- 处理：保留当前标志与 7px 约定，展开后动作分行
- 验证：375px：2/2；有输入 2 ｜ 430px：2/2；有输入 2。只切换隔离存档
- 操作后截图：`x-archives` `arch-full`

### U25 · 私聊设定、功能、美化、专属与展开项

- 修改：[`js/modules/chat_settings_html.js`](../js/modules/chat_settings_html.js)、[`js/modules/settings_chat.js`](../js/modules/settings_chat.js)、[`css/settings.css`](../css/settings.css)
- 问题：数字和开关挤压，行底线过多；重复箭头
- 处理：四页同标尺，固定开关、可伸缩标签与数值框；保留说明与保存；保留原标签、背景操作及独立气泡设置
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8
- 操作后截图：`chat-settings-1` `chat-settings-func` `chat-settings-beauty` `chat-settings-excl` `chat-reply-count` `chat-card-status` `chat-card-real` `chat-card-auto`

### U26 · 群聊设置、建群、邀请、成员添加和编辑

- 修改：[`js/modules/group_settings_html.js`](../js/modules/group_settings_html.js)、[`js/group_chat.js`](../js/group_chat.js)、[`css/settings.css`](../css/settings.css)
- 问题：成员名与头像错位，窄屏勾选难定位
- 处理：整行命中、昵称换行，建群和成员表单一致；原成员入口、世界书绑定和背景动作兼容旧标签
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9
- 操作后截图：`group-settings` `create-group` `group-new` `group-full` `group-edit` `group-add` `group-invite` `group-no-more` `group-create`

### U27 · 群红包、礼物与转账对象

- 修改：[`js/group_chat.js`](../js/group_chat.js)、[`index.html`](../index.html)
- 问题：对象与金额信息挤在一排
- 处理：对象、金额、详情单独分组，共用名单与按钮
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6。不使用真实支付
- 操作后截图：`group-gift-select` `group-gift` `group-pay-select` `group-pay` `group-redpacket`
- 截图后操作：`group-red-details`

### U28 · 群内私聊、悬浮窗与编辑

- 修改：[`js/group_chat.js`](../js/group_chat.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)、[`index.html`](../index.html)。对照：[`css/modules/monitor.css`](../css/modules/monitor.css)
- 问题：编辑层在监控窗下，仿浏览器装饰冗余
- 处理：修正层叠与底边，保留切换、最小化、关闭
- 验证：375px：3/3；有输入 3 ｜ 430px：3/3；有输入 3
- 操作后截图：`group-private-empty` `group-private` `group-private-edit`

### U29 · 私聊与群聊气泡 CSS 编辑工具

- 修改：[`js/modules/chat_settings_html.js`](../js/modules/chat_settings_html.js)、[`js/modules/group_settings_html.js`](../js/modules/group_settings_html.js)、[`js/modules/text_editor.js`](../js/modules/text_editor.js)
- 问题：查找与展开图标难区分
- 处理：区分两个图形，支持查找替换、全屏编辑和返回
- 验证：375px：2/2；有输入 2 ｜ 430px：2/2；有输入 2
- 操作后截图：`chat-css-tools` `group-css-tools`

### U30 · 好友关系、确认、定时和自动规则

- 修改：[`js/modules/chat_relationship.js`](../js/modules/chat_relationship.js)、[`css/modules/chat_relationship.css`](../css/modules/chat_relationship.css)
- 问题：长状态与入口互挤；相邻按钮 44/61px
- 处理：状态独占可换行区域，确认组等高，危险操作有区别
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6
- 操作后截图：`relationship` `rel-confirm` `rel-timer` `rel-rule` `rel-auto` `chat-rel-long`

### U31 · 拍一拍、场景模式与帮助

- 修改：[`css/modules/chat_pat_pat.css`](../css/modules/chat_pat_pat.css)、[`css/modules/chat_scene.css`](../css/modules/chat_scene.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)
- 问题：说明堆在操作附近，输入项密集
- 处理：字段与开关分层，保留场景帮助与自定义内容
- 验证：375px：4/4；有输入 4 ｜ 430px：4/4；有输入 4
- 操作后截图：`x-scene` `pat-pat` `scene-help` `scene-on`

### U32 · 角色状态面板与 Token

- 修改：[`css/chat.css`](../css/chat.css)、[`js/modules/chat_room_html.js`](../js/modules/chat_room_html.js)
- 问题：操作图标与内容基线不齐
- 处理：保持角色内容，检查圆形翻转、统计与滚动
- 验证：375px：3/3；有输入 3 ｜ 430px：3/3；有输入 3
- 操作后截图：`status-live` `status-token` `status-tokens-expanded`

### U33 · 语音／视频选择、来电、通话、输入、历史与菜单

- 修改：[`js/modules/video_call.js`](../js/modules/video_call.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`css/modules/video_call.css`](../css/modules/video_call.css)
- 问题：最小化工具遮标题，长记录和详情难读
- 处理：导航与展开分开；保留沉浸通话画面；保留原通话入口类名，删除确认独立分层
- 验证：375px：12/12；有输入 12 ｜ 430px：12/12；有输入 12。模拟来电；未使用麦克风、摄像头
- 操作后截图：`x-videocall` `call-history` `call-choose` `call-expand` `call-connect` `call-video` `call-say` `call-min` `call-message` `call-log` `call-remove`
- 截图后操作：`call-ring`

### U34 · 动态原版、操作浮窗与评论

- 修改：[`css/modules/moments_social.css`](../css/modules/moments_social.css)、[`js/modules/peek.js`](../js/modules/peek.js)、[`index.html`](../index.html)。对照：[`css/modules/moments.css`](../css/modules/moments.css)
- 问题：小触点、签名位置固定，灰色互动块与分割线
- 处理：保留封面，签名单独成行；赞与评论共用可聚焦工具组
- 验证：375px：7/7；有输入 7 ｜ 430px：7/7；有输入 7
- 操作后截图：`moments` `moments-keys` `moments-popup` `moments-comment` `moments-reply`
- 截图后操作：`moments-long` `moments-classic`

### U35 · 动态互动、人物、可见范围、配图、编辑与记忆

- 修改：[`css/modules/moments_social.css`](../css/modules/moments_social.css)。对照：[`css/modules/moments.css`](../css/modules/moments.css)
- 问题：多层弹窗与评论区按钮偏小
- 处理：共用头部与操作分组；输入、回复、图像及错误按状态呈现；动态签名可换行，保留编辑与回复菜单
- 验证：375px：14/14；有输入 14 ｜ 430px：14/14；有输入 14。隔离评论与资料，未调用外部 AI
- 操作后截图：`moments-controls` `moments-npc` `ms-post` `ms-full` `ms-actions` `ms-memory` `ms-comment` `ms-long` `ms-notes` `ms-editor` `ms-publish` `ms-reply` `ms-comment-menu` `ms-comment-edit`

### U36 · 偷看入口、确认、批量、壁纸和模拟应用

- 修改：[`js/modules/peek.js`](../js/modules/peek.js)、[`css/modules/peek.css`](../css/modules/peek.css)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`css/modules/steps.css`](../css/modules/steps.css)
- 问题：会话标题窄，旧便签列表及图片预览被挤压
- 处理：消息、便签、购物车、中转站、浏览器、草稿、相册、步数、解锁、翻包分情境布局
- 验证：375px：20/20；有输入 20 ｜ 430px：20/20；有输入 20。草稿保留左右翻页；模拟便签与真实备忘录区分
- 操作后截图：`peek-menu` `peek-confirm` `peek` `peek-settings` `peek-batch` `peek-messages` `peek-album` `peek-transfer` `peek-cart` `peek-browser` `peek-drafts` `peek-steps` `peek-unlock` `peek-bag` `conversation` `peek-memos` `memo-read` `photo-preview` `bag-item` `peek-legacy`

### U37 · 隐藏社区、参与角色、发帖、评论、邀约及转发草稿

- 修改：[`js/modules/community.js`](../js/modules/community.js)、[`community_detail.html`](../community_detail.html)、[`js/modules/community_life_ui.js`](../js/modules/community_life_ui.js)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`css/modules/community.css`](../css/modules/community.css)
- 问题：搜索结果、编辑器和分享层级分散
- 处理：正常挂载与不可用后备页都适配；保留权限与发送确认
- 验证：375px：13/13；有输入 13 ｜ 430px：13/13；有输入 13。测试只在隔离本地社区；后备页为禁用挂载模块的模拟
- 操作后截图：`comm-disabled` `comm-empty` `comm-fan` `comm-people` `comm-compose` `comm-invite` `comm-feed` `comm-detail` `comm-comment` `comm-share` `comm-fallback` `comm-return`
- 截图后操作：`comm-search`

## 知识、记忆与日常工具

### U38 · 世界书列表、网格、长名菜单、新增和编辑

- 修改：[`css/modules/worldbook_rename.css`](../css/modules/worldbook_rename.css)、[`css/modules/lenso_panels.css`](../css/modules/lenso_panels.css)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`css/modules/worldbook.css`](../css/modules/worldbook.css)
- 问题：长标题撑满菜单，编辑说明和输入挤占空间
- 处理：标题可读且留操作空间，编辑区自然换行，保留帮助和原始内容
- 验证：375px：7/7；有输入 6 ｜ 430px：7/7；有输入 6
- 渲染：`world-book`
- 操作后截图：`world-book-edit` `world-menu` `world-grid` `wb-help` `wb-menu-long` `wb-new`

### U39 · 世界书选择器、绑定、预设及解绑

- 修改：[`js/modules/chat_settings_html.js`](../js/modules/chat_settings_html.js)、[`js/modules/group_settings_html.js`](../js/modules/group_settings_html.js)、[`js/modules/settings_chat.js`](../js/modules/settings_chat.js)、[`css/settings.css`](../css/settings.css)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)
- 问题：长书名抢占解绑按钮，预设控件被挤窄
- 处理：私群共用绑定行和折叠，保留原套用与解绑；长名称按内容折行
- 验证：375px：7/7；有输入 7 ｜ 430px：7/7；有输入 7
- 操作后截图：`worldbook-selector` `wb-selector` `wb-bind` `wb-bound` `wb-select` `group-bound` `wb-unbind`

### U40 · 日记列表、群聊总结、多选、范围与编辑

- 修改：[`js/modules/journal.js`](../js/modules/journal.js)、[`css/modules/journal.css`](../css/modules/journal.css)、[`index.html`](../index.html)
- 问题：标题居中撞工具，编辑和保存反馈不清
- 处理：标题分列，多选动作同组；图标和可访问名称随编辑状态切换；兼容自定义列表留白与操作图标尺寸
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。未实际生成模型总结
- 操作后截图：`memory-journal` `journal-select` `journal-detail` `journal-generate` `jl-open` `jl-empty` `jl-group` `journal-reopen`

### U41 · 日记风格、世界书分类列表及空态

- 修改：[`index.html`](../index.html)、[`css/modules/journal.css`](../css/modules/journal.css)、[`css/oao-stock-panels.css`](../css/oao-stock-panels.css)。对照：[`js/modules/worldbook.js`](../js/modules/worldbook.js)、[`css/modules/worldbook.css`](../css/modules/worldbook.css)
- 问题：重复浅色标题难辨，分类和选项挤压
- 处理：保留原模式、通用背景提示与勾选，整行单选与缩进分类；保存再打开
- 验证：375px：5/5；有输入 5 ｜ 430px：5/5；有输入 5
- 操作后截图：`journal-style` `journal-custom` `journal-many` `journal-no-books` `journal-big`

### U42 · 自动总结、API、合并、楼层及使用说明

- 修改：[`css/modules/auto_memory_panel.css`](../css/modules/auto_memory_panel.css)、[`index.html`](../index.html)
- 问题：统计块、楼层框和说明争宽；帮助图标偏移
- 处理：区分实时进度与参数，范围诊断按需展开，摘要和数量对齐
- 验证：375px：9/9；有输入 8 ｜ 430px：9/9；有输入 8
- 渲染：`auto-memory`
- 操作后截图：`auto-help` `auto-state` `auto-range` `auto-settings` `auto-api` `auto-merge` `auto-custom` `auto-floor`

### U43 · 向量记忆、检索质量、独立模型与高级选项

- 修改：[`css/modules/auto_memory_panel.css`](../css/modules/auto_memory_panel.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：高级字段纵向堆叠，数值不齐
- 处理：页签、模型输入、勾选和保存复用同组控件
- 验证：375px：4/4；有输入 3 ｜ 430px：4/4；有输入 3。未请求真实嵌入服务
- 渲染：`vector-memory`
- 操作后截图：`vector-api` `vector-quality` `vector-tab`

### U44 · 记忆淡化、预设、参数和帮助

- 修改：[`css/modules/journal.css`](../css/modules/journal.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：展开符旋转溢出，帮助与底栏冲突
- 处理：方形箭头，日期和权重等列；帮助覆盖层独立
- 验证：375px：4/4；有输入 3 ｜ 430px：4/4；有输入 3
- 操作后截图：`decay-advanced` `decay-help` `decay-quick`
- 渲染：`memory-decay`

### U45 · 记忆库、筛选、多选、角色视角、便签与锁定

- 修改：[`css/modules/journal.css`](../css/modules/journal.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/panel_sheets.css`](../css/modules/panel_sheets.css)
- 问题：筛选挤窄多选，长标题被按钮限高
- 处理：筛选跨列，时间轴与编辑分层；允许长标题增高
- 验证：375px：11/11；有输入 9 ｜ 430px：11/11；有输入 9
- 渲染：`memory-library` `lib-empty`
- 操作后截图：`lib-filters` `lib-pick` `lib-add` `lib-note` `lib-role` `lib-note-save` `lib-lock` `lib-title-long` `lib-help`

### U46 · 记忆详情、原文、来源、事实核对与封面

- 修改：[`js/modules/memory_fact_review.js`](../js/modules/memory_fact_review.js)、[`js/modules/panel_artwork.js`](../js/modules/panel_artwork.js)、[`js/modules/lenso_panels.js`](../js/modules/lenso_panels.js)、[`css/modules/lenso_panels.css`](../css/modules/lenso_panels.css)
- 问题：来源、事实表单叠框，底部操作不等高
- 处理：还原文本优先级，标题/正文/来源分开，配图操作 44px
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6
- 操作后截图：`lib-reader` `lib-source` `lib-fact` `lib-original` `lib-inspect` `lib-cover`

### U47 · 检索诊断、试搜、视觉、重算与索引

- 修改：[`css/modules/journal.css`](../css/modules/journal.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/monochrome_panels.css`](../css/modules/monochrome_panels.css)
- 问题：诊断指标、搜索框和状态说明层层套卡
- 处理：去独立数字卡，指标和结果分区；保留观测、清理与无数据提示
- 验证：375px：10/10；有输入 10 ｜ 430px：10/10；有输入 10。只用样例事件，未重建用户索引
- 操作后截图：`memory-retrieval` `lib-diag` `lib-observe` `lib-trial` `lib-visual` `lib-index` `lib-coverage` `lib-recalc` `lib-threshold` `lib-observe-on`

### U48 · 记忆设置、迁移、缓存和管理

- 修改：[`css/modules/journal.css`](../css/modules/journal.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：工具密集，重建和一般动作同层
- 处理：按功能折叠，按钮分组，保留迁移与风险说明
- 验证：375px：5/5；有输入 5 ｜ 430px：5/5；有输入 5。危险操作不在真实库执行
- 操作后截图：`memory-tuning` `lib-more` `lib-migrate` `lib-cache` `lib-combine`

### U49 · 角色备忘录、事实、AI 手记、待审、详情、快捷写入与菜单

- 修改：[`js/modules/character_memos_ui.js`](../js/modules/character_memos_ui.js)、[`js/modules/gemini_panels.js`](../js/modules/gemini_panels.js)、[`css/modules/gemini_panels.css`](../css/modules/gemini_panels.css)、[`css/modules/memo_liquid_glass.css`](../css/modules/memo_liquid_glass.css)
- 问题：空态重复卡、快捷写入和弹出菜单干扰正文
- 处理：保留标签和状态，改为连续列表、独立菜单与编辑层
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9
- 操作后截图：`x-memos` `memo-new` `memo-quick` `memo-actions` `memo-detail` `memo-ai` `memo-pending` `memo-sticky`
- 截图后操作：`memo-empty`

### U50 · 备忘录设置、诊断、主题、封面和批量确认

- 修改：[`js/modules/character_memos_ui.js`](../js/modules/character_memos_ui.js)、[`js/modules/panel_artwork.js`](../js/modules/panel_artwork.js)、[`css/modules/lenso_panels.css`](../css/modules/lenso_panels.css)、[`css/modules/memo_liquid_glass.css`](../css/modules/memo_liquid_glass.css)
- 问题：配图恢复与保存高度不同，选中与确认混杂
- 处理：排除历史页脚尺寸；批量与删除确认独立，记录诊断开关可见
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6
- 操作后截图：`memo-settings` `memo-batch` `memo-tags` `memo-confirm` `memo-cover` `memo-observe-on`

### U51 · 角色自主头像、候选图与判断设置

- 修改：[`js/modules/gemini_panels.js`](../js/modules/gemini_panels.js)、[`css/modules/gemini_panels.css`](../css/modules/gemini_panels.css)、[`js/modules/derived_icons.js`](../js/modules/derived_icons.js)
- 问题：候选导航混用字符和矢量图，权限说明拥挤
- 处理：左右切换使用同规格线图标，图片与选择项分开，保留数据授权
- 验证：375px：3/3；有输入 2 ｜ 430px：3/3；有输入 2。模拟图像；不发送到第三方
- 渲染：`avatar-settings`
- 操作后截图：`avatar-options` `avatar-pick`

### U52 · 日历、所属人、事件、重要日与日期范围

- 修改：[`css/modules/calendar.css`](../css/modules/calendar.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：多操作横窄，日期、开关与输入未对齐
- 处理：工具与日期独立，网格日数字居中，允许长中文活动名折行；日期、选中状态与空提示使用同一文字层级
- 验证：375px：7/7；有输入 7 ｜ 430px：7/7；有输入 7
- 操作后截图：`calendar` `cal-event` `cal-important` `cal-owner` `cal-actions` `cal-range`
- 截图后操作：`cal-legacy`

### U53 · 日程预览、模拟生成、失败、分享预览与聊天卡

- 修改：[`css/modules/calendar.css`](../css/modules/calendar.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：预览明细和勾选挤成一列
- 处理：保留预览、选中和错误信息；按字段分层
- 验证：375px：4/4；有输入 4 ｜ 430px：4/4；有输入 4。未调用实际模型或发送给真实用户
- 操作后截图：`cal-plan` `cal-invalid` `cal-share` `cal-card`

### U54 · 日历偏好、共享权限、心情、经期及观测

- 修改：[`css/modules/calendar.css`](../css/modules/calendar.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)
- 问题：长标题碰关闭工具，参数组密集
- 处理：标题留工具位，日期与单位对齐，保留共享范围、隐私和必要健康提示
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9。异常导入用无效样本
- 操作后截图：`cal-prefs` `cal-char-prefs` `cal-mood` `cal-period` `cal-record` `cal-observe` `cal-mode-mood` `cal-access` `cal-bad-data`

### U55 · 天气、位置、地图、环境与预报

- 修改：[`css/modules/weather_forecast.css`](../css/modules/weather_forecast.css)、[`css/modules/monochrome_panels.css`](../css/modules/monochrome_panels.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：参数、城市、预报存在多层灰底
- 处理：白色设置面，保留地图、预报图形、来源与离线提示
- 验证：375px：11/11；有输入 8 ｜ 430px：11/11；有输入 8。未请求设备定位或在线天气
- 渲染：`environment` `env-global` `env-private`
- 操作后截图：`cal-location` `cal-weather` `weather-forecast` `weather-empty` `env-advanced` `cal-map` `cal-map-offline`
- 截图后操作：`cal-pins`

### U56 · 全手机联动、今日安排与日终小结

- 修改：[`css/modules/life.css`](../css/modules/life.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)
- 问题：选项说明与操作重复
- 处理：授权开关统一，事件按时间排布，日终编辑按前景层检查
- 验证：375px：3/3；有输入 3 ｜ 430px：3/3；有输入 3
- 操作后截图：`life-settings` `life-today` `life-end`

### U57 · MCP 服务、添加、授权、角色、参数、记录和配置

- 修改：[`js/modules/mcp_ui.js`](../js/modules/mcp_ui.js)、[`css/modules/mcp.css`](../css/modules/mcp.css)、[`js/modules/gemini_panels.js`](../js/modules/gemini_panels.js)
- 问题：长工具名、服务开关与授权操作争宽
- 处理：列表保留关键状态，工具和角色调用分类，参数就近显示
- 验证：375px：11/11；有输入 9 ｜ 430px：11/11；有输入 9
- 渲染：`mcp` `mcp-list`
- 操作后截图：`mcp-editor` `mcp-service` `mcp-auth` `mcp-perm` `mcp-config` `mcp-assigned` `mcp-roles` `mcp-logs` `mcp-decide`

### U58 · MCP 资源、预览、执行确认、结果与待审

- 修改：[`js/modules/mcp_ui.js`](../js/modules/mcp_ui.js)、[`css/modules/mcp.css`](../css/modules/mcp.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：结果区动作超宽，待审编辑过窄
- 处理：双列动作、确认与错误分层；区分开启、关闭与待审写入
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。本地服务替身；未发真实工具请求
- 操作后截图：`mcp-resource` `mcp-preview` `mcp-confirm` `mcp-result` `mcp-call` `mcp-review` `mcp-review-off` `mcp-review-saved`

### U59 · 独立 OAuth 回调

- 修改：无专用文件修改。对照：[`mcp-oauth-callback.html`](../mcp-oauth-callback.html)
- 问题：独立于主界面样式
- 处理：检查直接打开缺参反馈，不改授权或回调
- 验证：375px：1/1；有输入 0 ｜ 430px：1/1；有输入 0。未做第三方跳转
- 渲染：`mcp-callback`

## 文件、媒体与创作

### U60 · 文档选择、队列、导入、编码、分享与帮助

- 修改：[`css/modules/chat_documents.css`](../css/modules/chat_documents.css)、[`css/modules/document_features.css`](../css/modules/document_features.css)、[`js/modules/gemini_panels.js`](../js/modules/gemini_panels.js)
- 问题：长文件名与队列按钮冲突，空态占高
- 处理：名称和动作分行，保留格式说明、处理结果及发送对象
- 验证：375px：10/10；有输入 9 ｜ 430px：10/10；有输入 9。隔离文件与会话
- 操作后截图：`x-document` `doc-empty` `doc-help` `doc-queue` `doc-preview` `doc-edit` `doc-encoding` `doc-share`
- 渲染：`doc-sent`
- 截图后操作：`doc-import`

### U61 · 文档阅读、翻页、复制、导出、差异、查找和展开编辑

- 修改：[`js/modules/text_editor.js`](../js/modules/text_editor.js)、[`css/modules/document_features.css`](../css/modules/document_features.css)、[`css/modules/gemini_panels.css`](../css/modules/gemini_panels.css)
- 问题：查找被翻页挤压，展开与查找同形
- 处理：翻页与复制同组，查找单列，替换与正文分区
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。现行 GP 编辑器，不以旧预览壳代替
- 操作后截图：`doc-read` `doc-next` `doc-copy` `doc-export` `doc-diff` `doc-expanded` `doc-find` `doc-replace`

### U62 · 链接资料、抓取失败与编辑

- 修改：[`css/modules/link_shares.css`](../css/modules/link_shares.css)、[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)
- 问题：URL 和说明挤压输入，错误难分
- 处理：地址可换行，预览与编辑分层
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6。不代表站外内容可用
- 操作后截图：`x-link` `link-empty` `link-content` `link-error` `link-edit` `link-tiktok`

### U63 · 消息转发、选择、批量与原生转发详情

- 修改：[`js/modules/message_forward.js`](../js/modules/message_forward.js)、[`css/modules/derived_features.css`](../css/modules/derived_features.css)、[`index.html`](../index.html)
- 问题：长对象名与多选挤压
- 处理：勾选热区、当前状态与动作行统一，原生详情保留
- 验证：375px：6/6；有输入 5 ｜ 430px：6/6；有输入 5
- 渲染：`forward-select`
- 操作后截图：`forward-ready` `forward-many`
- 截图后操作：`forward-more` `forward-read` `chat-forward-original`

### U64 · 表情面板、批量、移动、编辑、语义和建议

- 修改：[`js/modules/sticker.js`](../js/modules/sticker.js)、[`css/modules/sticker_semantics.css`](../css/modules/sticker_semantics.css)、[`css/chat.css`](../css/chat.css)
- 问题：“完成”断行、长分类与导入工具错位
- 处理：工具按用途分组，上传获得焦点，保留识别中与失败反馈
- 验证：375px：16/16；有输入 13 ｜ 430px：16/16；有输入 13。图片与建议使用本地样本
- 渲染：`sticker-desc` `sticker-semantic` `face-suggest`
- 操作后截图：`sticker-menu` `sticker-add` `sticker-batch` `face-grid` `face-many` `face-move` `face-edit` `face-actions` `face-semantic` `face-revise` `face-doc` `sticker-add-keys`
- 截图后操作：`face-descr`

### U65 · 角色相册、预设、图片选择、批量与导入

- 修改：[`js/modules/gallery.js`](../js/modules/gallery.js)、[`index.html`](../index.html)、[`js/modules/derived_icons.js`](../js/modules/derived_icons.js)
- 问题：标题与一排工具冲突，编辑表单大小不一
- 处理：标题独立区域，紧凑图标配名称，网格和预览按图片比例
- 验证：375px：10/10；有输入 10 ｜ 430px：10/10；有输入 10
- 操作后截图：`x-gallery` `gallery-add` `gallery-batch` `gallery-presets` `gallery-list` `gallery-update` `gallery-save` `gallery-pick` `gallery-import` `gallery-add-keys`

### U66 · 空投、详情、历史、错误与收件

- 修改：[`js/modules/chat_ai_airdrop.js`](../js/modules/chat_ai_airdrop.js)、[`css/chat.css`](../css/chat.css)
- 问题：多层详情被推至屏外，预览与删除争夺点击
- 处理：容器停在可见区域，图像入口与删除分开，保留历史与失败；为生图提示词保留标签关联，不重复显示标题
- 验证：375px：7/7；有输入 7 ｜ 430px：7/7；有输入 7
- 操作后截图：`x-airdrop` `air-full` `air-details` `air-error` `air-history`
- 截图后操作：`air-list-empty` `air-incoming`

### U67 · 照片描述、翻卡、AI 生图选项与二级设置

- 修改：[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/monochrome_panels.css`](../css/modules/monochrome_panels.css)、[`index.html`](../index.html)
- 问题：提示词、计数及展开叠字
- 处理：文字输入和辅助动作分行，参数与快捷修改分层
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9
- 操作后截图：`x-photo` `x-photo-create` `pv-settings` `pv-quick` `pv-more` `pv-params` `pv-workshop` `pv-text` `chat-pv-card`

### U68 · 生图记录、过滤、预览、失败与复用

- 修改：[`js/modules/panel_layout.js`](../js/modules/panel_layout.js)、[`css/modules/monochrome_panels.css`](../css/modules/monochrome_panels.css)
- 问题：缩略图被紧凑按钮尺寸压成圆点
- 处理：三列方图，选中外圈，预览和操作区分开；复用提示词
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9。仅模拟出图，不计费
- 操作后截图：`pv-history` `pv-empty` `pv-filter` `pv-detail` `pv-loading` `pv-failed` `pv-preview` `pv-reuse` `pv-again`

### U69 · 绘图工坊、模型、提示词、标签、参考图、历史与角色

- 修改：[`css/workshop.css`](../css/workshop.css)、[`js/workshop.js`](../js/workshop.js)、[`js/workshop_html.js`](../js/workshop_html.js)、[`js/modules/image-workshop/char.js`](../js/modules/image-workshop/char.js)、[`js/modules/image-workshop/history.js`](../js/modules/image-workshop/history.js)、[`js/modules/image-workshop/prompts.js`](../js/modules/image-workshop/prompts.js)、[`js/modules/image-workshop/vibe.js`](../js/modules/image-workshop/vibe.js)
- 问题：高级选项堆卡，选择器误显焦点
- 处理：工具区、重复参数和网格统一，保留绘图舞台；保留旧 div 工具入口与键盘动作；保留下拉箭头和旧标签结构，移除标签按钮内联尺寸
- 验证：375px：14/14；有输入 14 ｜ 430px：14/14；有输入 14。“查看全部”原版无绑定；历史画廊另测
- 操作后截图：`workshop` `art-default` `art-novel` `art-gpt` `art-prompt` `art-vibe` `art-llm` `art-llm-set` `art-tags` `art-gpt-llm` `art-char` `art-pick` `art-bound` `art-history`

### U70 · 锁脸模式、参考上传及裁切

- 修改：[`css/workshop.css`](../css/workshop.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：切换和裁切动作拥挤
- 处理：保留图像坐标，选项组明确按下态，键盘裁切后保存
- 验证：375px：3/3；有输入 3 ｜ 430px：3/3；有输入 3。使用仓库内置相片
- 操作后截图：`art-lock` `art-identity` `art-crop`

### U71 · 组件市场、模板、筛选、编辑、导入与添加抽屉

- 修改：[`js/modules/widget_market.js`](../js/modules/widget_market.js)、[`css/modules/widget_market.css`](../css/modules/widget_market.css)
- 问题：固定缩放、过滤失去勾选，粘性页脚挡末项
- 处理：按网格宽度预览，内部滚动与独立页脚；关闭不撑开宿主；长名允许换行，关闭的抽屉不再撑高页面；兼容旧分类按钮宽度和选中态前景
- 验证：375px：12/12；有输入 10 ｜ 430px：12/12；有输入 10
- 渲染：`widget-market` `widget-editor`
- 操作后截图：`widget-templates` `widget-select` `widget-new` `widget-reopen` `widget-multi` `widget-blank` `widget-add` `widget-search` `widget-template-actions`
- 截图后操作：`widget-import`

### U72 · 桌面组件、图片、拍立得、文字和头像

- 修改：[`index.html`](../index.html)、[`js/ui.js`](../js/ui.js)、[`css/modules/widget_market.css`](../css/modules/widget_market.css)
- 问题：图片预览比例不一，上传无焦点
- 处理：共享预览框、上传与文字表单，分别检查两个既有编辑层
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。拍立得双监听保留；先取消通用变量编辑后检查旧入口
- 操作后截图：`widget-text` `widget-image` `widget-photo` `widget-center` `widget-heart` `widget-heart-keys` `widget-image-keys` `widget-photo-keys`

## 生活、娱乐与独立应用

### U73 · 钱包、卡包、账单、亲属卡、密码及金额表单

- 修改：[`js/modules/wallet_html.js`](../js/modules/wallet_html.js)、[`css/modules/wallet.css`](../css/modules/wallet.css)
- 问题：长账单挤压金额，工具不等宽
- 处理：三列入口、文字换行、底部输入统一；保留余额材质及卡片翻面
- 验证：375px：15/15；有输入 14 ｜ 430px：15/15；有输入 14。隔离记录，不涉及真实支付
- 渲染：`wallet-home`
- 操作后截图：`wallet-cards` `wallet-bills` `wallet-family` `wallet-add` `wallet-pin` `wallet-real` `wallet-main` `wallet-deposit` `wallet-family-add` `wallet-family-list` `wallet-family-pay` `wallet-rows` `wallet-receive` `wallet-recharge`

### U74 · 商城、分类、取货、商品、配送与购物车

- 修改：[`js/modules/shop.js`](../js/modules/shop.js)、[`js/modules/shop_html.js`](../js/modules/shop_html.js)、[`css/modules/shop.css`](../css/modules/shop.css)
- 问题：购物车挡菜单，长商品与增减争宽
- 处理：浮层与抽屉分层，商品文字可换行；保留加载和错误；结算按钮恢复原类名，禁用态不抢作者透明度，保留配送选中反馈
- 验证：375px：13/13；有输入 13 ｜ 430px：13/13；有输入 13
- 操作后截图：`x-shop` `shop-loading` `shop-failed` `shop-more` `shop-pickup` `shop-category` `shop-cat-add` `shop-goods` `shop-empty-cart` `shop-cart` `shop-delivery` `shop-code` `shop-other`

### U75 · 情侣空间、选择角色、菜单、主题、签到和爱情树

- 修改：[`css/modules/couple_space.css`](../css/modules/couple_space.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：通用层盖过主题，树的点击目标小
- 处理：主题变量由模块接入；扩大露水热区，不改树与主题；纪念天数整体排布，保留原主题与打孔造型
- 验证：375px：11/11；有输入 11 ｜ 430px：11/11；有输入 11。夜色和玫瑰属于主动选择
- 操作后截图：`couple-space` `cs-start` `cs-home` `cs-night` `cs-rose` `cs-menu` `cs-role` `cs-start-change` `cs-checkin` `cs-tree` `cs-night-form`

### U76 · 情侣日记、愿望、纪念日、写信与信箱

- 修改：[`css/modules/couple_space.css`](../css/modules/couple_space.css)
- 问题：长标题挤压日期与按钮
- 处理：表单、列表和头部同标尺，保留信封、邮票和信纸边缘；邮票标记与卡片文字分开
- 验证：375px：16/16；有输入 16 ｜ 430px：16/16；有输入 16
- 操作后截图：`cs-diary` `cs-wishes` `cs-dates` `cs-letters` `cs-date-new` `cs-date-saved` `cs-date-edit` `cs-wish` `cs-wish-done` `cs-diary-new` `cs-diary-saved` `cs-letter` `cs-future` `cs-envelope` `cs-read` `cs-home-date`

### U77 · 游戏中心、五子棋、扫雷、帮助和角色选择

- 修改：[`css/modules/game_hub.css`](../css/modules/game_hub.css)、[`css/modules/gomoku.css`](../css/modules/gomoku.css)、[`css/modules/minesweeper.css`](../css/modules/minesweeper.css)
- 问题：各自工具尺寸和帮助层不同
- 处理：统一控制、角色和帮助，保留棋盘与网格触控、旗标和回合
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。不改规则及 AI
- 操作后截图：`game-hub` `gomoku` `minesweeper` `gm-help` `ms-help` `gm-board` `gm-char` `ms-flag`

### U78 · 文游书架、详情、快速开始、存档、图鉴与创作步骤

- 修改：[`css/modules/otome_app.css`](../css/modules/otome_app.css)
- 问题：封面内容和创作表单缺乏层级
- 处理：书架和创作参数分区，保留故事舞台与角色图；详情暗色舞台的人名、更多操作保持可读
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9。原示例缺少说话角色的错误仍显示
- 操作后截图：`otome` `ot-detail` `ot-quick` `ot-saves` `ot-gallery` `ot-editor-0` `ot-editor-1` `ot-editor-2` `ot-editor-3`

### U79 · 阅读书架、导入、章节确认和管理

- 修改：[`js/modules/reader_bookshelf.js`](../js/modules/reader_bookshelf.js)、[`js/modules/reader_html.js`](../js/modules/reader_html.js)、[`css/modules/reader.css`](../css/modules/reader.css)
- 问题：导航文字继承方形图标，取消折行
- 处理：文字操作按内容伸缩，书名换行，导入保持原确认；自定义主题沿用原书架内边距
- 验证：375px：4/4；有输入 4 ｜ 430px：4/4；有输入 4
- 操作后截图：`books-empty` `books-import` `books-list` `books-manage`

### U80 · 阅读正文、目录、夜间设置、段评与原图

- 修改：[`js/modules/reader_html.js`](../js/modules/reader_html.js)、[`js/modules/reader_view.js`](../js/modules/reader_view.js)、[`css/modules/reader.css`](../css/modules/reader.css)
- 问题：长标题碰操作，面板边距零散
- 处理：书名分列，阅读设置、段评和菜单一致；正文纸张、分页及夜间保留；阅读设置保留旧主题的控件尺寸
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8
- 操作后截图：`book-read` `book-toc` `book-settings` `book-night` `book-menu` `book-comment` `book-post` `book-photo`

### U81 · 影院片单、上传、链接、选人、电影票和备份

- 修改：[`css/modules/cinema.css`](../css/modules/cinema.css)、[`css/modules/cinema_shell.css`](../css/modules/cinema_shell.css)、[`js/modules/cinema_mount.js`](../js/modules/cinema_mount.js)、[`js/modules/cinema/ui.js`](../js/modules/cinema/ui.js)、[`js/modules/cinema/view.html`](../js/modules/cinema/view.html)
- 问题：Shadow DOM 不继承普通组件选择器，角色名挤压
- 处理：在影厅边界引用共享变量，角色与标题分组，保留电影票造型；片名与工具真实分列，保留票面设计
- 验证：375px：8/8；有输入 8 ｜ 430px：8/8；有输入 8。不导入真实观影记录
- 操作后截图：`cinema-empty` `cinema-local` `cinema-error` `cinema-link` `cinema-list` `cinema-choose` `cinema-ticket` `cinema-backup`

### U82 · 放映厅、贴帧、同步、归档与散场票根

- 修改：[`css/modules/cinema.css`](../css/modules/cinema.css)、[`css/modules/cinema_shell.css`](../css/modules/cinema_shell.css)、[`js/modules/cinema/ui.js`](../js/modules/cinema/ui.js)
- 问题：片名、时间调整和工具空间不足
- 处理：缩放控制分组，可检查票根与归档
- 验证：375px：5/5；有输入 5 ｜ 430px：5/5；有输入 5。视频使用离线替身；票根孔为有意外伸
- 操作后截图：`cinema-room` `cinema-frame` `cinema-sync` `cinema-archive` `cinema-stubs`

### U83 · 桌宠、形象、API、帮助、互动、专注、日记与 Live2D

- 修改：[`css/modules/desktop_pet.css`](../css/modules/desktop_pet.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：菜单与不同子页间隙不一
- 处理：主次操作、开关及列表对齐；保留挂件舞台与模型
- 验证：375px：14/14；有输入 14 ｜ 430px：14/14；有输入 14。未连接在线模型
- 操作后截图：`desktop-pet` `pet-play` `pet-ball` `pet-expressions` `pet-focus` `pet-journal` `pet-role` `pet-extras` `pet-live2d` `pet-settings` `pet-help` `pet-shape` `pet-menu` `pet-api`

## 音乐与特殊保护面

### U84 · 音乐工具、账号、外观、播放诊断和排行榜

- 修改：无专用文件修改。对照：[`js/modules/music_ui.js`](../js/modules/music_ui.js)、[`js/modules/music_features_ui.js`](../js/modules/music_features_ui.js)
- 问题：工具与播放主屏共用容器
- 处理：限定工具入口、设置和返回路径，区分主动深色
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6。不使用第三方账号
- 操作后截图：`mu-menu` `mu-general` `mu-theme` `mu-dark` `mu-playback` `mu-rank`

### U85 · 资料库管理、导入、规则、储存与四类扩展

- 修改：[`css/modules/gemini_panels.css`](../css/modules/gemini_panels.css)。对照：[`js/modules/music_tools_ui.js`](../js/modules/music_tools_ui.js)、[`js/modules/music_extensions_ui.js`](../js/modules/music_extensions_ui.js)
- 问题：多列操作、文件选择和粘性导航易冲突
- 处理：排序输入框留足数字与步进器宽度，核验工具分组与复制
- 验证：375px：9/9；有输入 9 ｜ 430px：9/9；有输入 9。不启用云同步
- 操作后截图：`mu-library` `mu-copy` `mu-imports` `mu-rules` `mu-storage` `mu-offline` `mu-sound` `mu-self` `mu-sync`

### U86 · 歌单新增、导入、选项、改名与排序

- 修改：[`css/modules/gemini_panels.css`](../css/modules/gemini_panels.css)。对照：[`js/modules/music_ui.js`](../js/modules/music_ui.js)
- 问题：多操作与长名称共用媒体样式
- 处理：编辑列表独立给底栏留位，检查长名、全选、完成与返回
- 验证：375px：7/7；有输入 7 ｜ 430px：7/7；有输入 7。只操作隔离歌单
- 操作后截图：`mu-list` `mu-list-new` `mu-list-import` `mu-collection` `mu-list-actions` `mu-list-rename` `mu-list-sort`

### U87 · 角色歌单、推荐与邀请设置

- 修改：[`css/modules/panel_audit_v1.css`](../css/modules/panel_audit_v1.css)、[`css/modules/derived_ui_final_draft.css`](../css/modules/derived_ui_final_draft.css)
- 问题：角色选择与自主开关空间不足
- 处理：在专用角色歌单面板检查控件与权限
- 验证：375px：3/3；有输入 3 ｜ 430px：3/3；有输入 3。不调用推荐模型
- 操作后截图：`mu-character` `mu-autonomy` `mu-source`

### U88 · 歌曲菜单、播放选项、队列、定时、分享与邀请

- 修改：无专用文件修改。对照：[`js/modules/music_ui.js`](../js/modules/music_ui.js)、[`js/modules/music_chat.js`](../js/modules/music_chat.js)
- 问题：媒体菜单与邀请卡视觉边界
- 处理：检查进入、切换与退出，保留歌曲封面和卡片
- 验证：375px：10/10；有输入 10 ｜ 430px：10/10；有输入 10。不对外发送
- 截图后操作：`music-share` `music-share-empty`
- 操作后截图：`mu-option` `mu-timer` `mu-repeat` `mu-queue` `mu-song` `mu-add` `mu-invite` `mu-share`

### U89 · Apple Music 主屏、播放器、歌词与桌面歌词

- 修改：无专用文件修改。对照：[`js/modules/music_ui.js`](../js/modules/music_ui.js)、[`js/modules/music_lyrics_overlay.js`](../js/modules/music_lyrics_overlay.js)
- 问题：特殊保护面
- 处理：保留视觉，比较主屏、播放器和歌词；另检查桌面歌词穿透与解锁
- 验证：375px：6/6；有输入 6 ｜ 430px：6/6；有输入 6。仅本地曲目，无在线试听
- 操作后截图：`x-music` `safe-music` `safe-lyrics` `safe-player` `music-overlay` `music-locked`

### U90 · 角色卡选项、预览与 PNG 导出

- 修改：无专用文件修改。对照：[`js/modules/character_card_export_ui.js`](../js/modules/character_card_export_ui.js)
- 问题：特殊保护面
- 处理：检查选项，比较实际导出的 900×1200 PNG
- 验证：375px：4/4；有输入 4 ｜ 430px：4/4；有输入 4。不写入个人角色库
- 操作后截图：`cc-front` `cc-books` `cc-info` `cc-export`

### U91 · 聊天文件卡、一起听邀请卡

- 修改：无专用文件修改。对照：[`js/modules/chat_render.js`](../js/modules/chat_render.js)
- 问题：特殊保护面，标题行高可让整列移动 1px
- 处理：保留气泡与邀请卡；用同内容同范围比较，不调整差异阈值
- 验证：375px：2/2；有输入 1 ｜ 430px：2/2；有输入 1。邀请图细边存在重复采样波动
- 截图后操作：`safe-file`
- 渲染：`safe-invite`

## 旧壳与非独立容器

### U92 · 通话详情旧弹层、旧分享确认与更新说明

- 修改：[`index.html`](../index.html)
- 问题：通话旧头部原为 display:none；旧壳无现行独立入口
- 处理：只检查直接显示后的遮罩、旧分享折叠和更新按钮，不恢复已废弃入口
- 验证：375px：4/4；有输入 2 ｜ 430px：4/4；有输入 2。通话旧壳仅遮罩；原入口与业务未验证
- 截图后操作：`tu-burnout`
- 渲染：`vc-shell` `share-shell`
- 操作后截图：`share-expand`
