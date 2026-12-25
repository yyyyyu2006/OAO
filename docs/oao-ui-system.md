# OAO 面板设计系统

适用于原有 `index.html` 手机应用中的工具页、功能表单、列表、菜单、抽屉和对话框。**先让布局表达用途，再决定是否需要文字说明。** 不是给聊天气泡、壁纸、相片、画布、导出图片或音乐播放界面套白底。

## 入口与约定

1. 优先使用 `css/oao-tokens.css` 的 `:root` 变量，功能文件只定义布局、内容的特殊表现和状态。不要复制每个模块的颜色表。下表的变量均带 `--oao-` 前缀。
2. `css/oao-ui.css` 直接复用既有 `.btn`、`.modal-window`、`.action-sheet`、KKT 和二改弹窗的 DOM 约定。新增屏幕用 `.screen.oao-ui-surface`，不要在 `body` 或 `.phone-screen` 上强加白底。静态模板与运行时创建的节点用同一组类，不改表单、按钮类型、原 ID、事件和挂载方式。
3. `css/oao-stock-panels.css` 在原样式表之后、全局美化之前加载，单独维护联系人、CoT 等的默认表现。原文件、加载位置和既有选择器保留。
4. 历史层按实际入口处理：`panel_layout.js` 组织视图，`monochrome_panels.css`、`panel_sheets.css`、`lenso_panels.css`、`gemini_panels.css`、`panel_audit_v1.css` 与 `derived_ui_final_draft.css` 有优先级交叠。先用浏览器查命中的最终声明，收窄或移除旧规则，再取公共变量。不在末尾堆叠一层高权重全局选择器。
4. 原有数据、ID、隐藏状态、按键、关闭方式、个人美化优先。保留组件库约定的例外尺寸和原有可滚动内容，避免把所有图标、标签、游戏操作和列表入口都变成同一高度的填充按钮。

## 色彩

| 变量 | 默认值 | 用法 |
| --- | --- | --- |
| surface | #FFFFFF | 独立功能分组、标题栏、弹窗及普通列表和编辑底面 |
| grouped-bg | #F6F6F6 | 只铺在分组设置、数据管理和游戏大厅的滚动层，不改聊天背景、编辑页或应用外壳 |
| tab-edge | 黑蓝 10% | 聊天设置四个页签共用一圈 1px 内描边，不改变按钮尺寸 |
| ink / ink-2 / ink-3 | #181818 / #5D636B / #646C74 | 正文、次级状态、提示，浅色不承担关键动作 |
| editor-title / line | #6E6E76 / #ECEEF1 | 世界书编辑标题、确有意义的边界 |
| fill / fill-strong | #F3F5F7 / #E8ECF0 | 输入区域、次操作、分段底轨及按下反馈；不用作整屏灰底 |
| accent / accent-fill | #356B91 / #CEE4F1 | 深蓝用于焦点和图标；主按钮与开启轨道用 1900 浅蓝，按钮配深色字。轨道可单独覆盖 `--oao-switch-on` |
| group-rule / settings-edge | #F0F0F0 / 黑蓝 6% | 同组相邻行的内缩分隔、次按钮轮廓。附属字段和父项之间不加线 |
| group-shadow | 黑蓝 5% 边缘 + 2% 柔影 | 白底只在独立分组外用一层；紧凑抽屉以行线代替嵌套卡片 |
| accent-soft / accent-ink | #E6F7FF / #20496B | 当前项、选中细节与语义链接 |
| danger / danger-fill | #B83B3B / #FCECEC | 删除或不可撤销操作，保留确认流程 |
| success / success-fill | #276C4A / #E6F4EC | 有效、保存成功 |
| warning / warning-fill | #8E5209 / #FBF1E2 | 费用、权限、异常及待核实状态 |
| scrim / shadow-panel / shadow-float | 黑蓝 32% / 面板 / 悬浮层 | 只区分覆盖关系，不为普通列表项加投影 |

同一任务区一般保留一个主色。用位置、文字、勾选或图标同步传达状态，不让颜色成为唯一线索。危险、错误、权限和原生业务状态不为追求统一而降级。

需要自定分组底色时，在全局 CSS 中设置 `:root { --oao-grouped-bg: #f2f2f2; }`（示例）。仅改根级 `--oao-surface` 时，支持样式容器查询的浏览器会用该颜色调暗约 3.5% 作为底色。酒馆互通选择「跟随主题」时，外底仍取 `--secondary-bg`，卡片沿用 `--oao-surface`，不只依赖旧的 `--primary-bg`。

## 字体、空间与触控

- `font` 读取既有 `--font-family`；`fs-title / fs-body / fs-sub / fs-micro` 为 18 / 16 / 14 / 12px，按 `--app-font-scale` 缩放。标题、行内容、次级操作、时间及单位分别使用四级。正文不降成微字；数据密集区优先分行。保留二改面板字号、阅读器字形和单独美化入口。13px 仅用于已有密集型读数、紧凑的状态或原组件兼容约定，不作为第五级正文；可换行的长按钮优先使用 14px 或 16px。
- `fw-regular / fw-medium / fw-strong`：400 / 500 / 600。标题和主值强调，按钮有明确动词。行高 `lh-tight` 1.3、`lh-body` 1.5，阅读正文按用途放宽。不要用行高等于按钮高度的方法居中多行文字。
- `space-1 / 2 / 3 / 4 / 5 / 6 / 8`：4、8、12、16、20、24、32px。图标和文字间 4–8px，同排操作间 8px，字段间 12–16px，组间 24–28px（`section-gap`）。面板内容边距 `panel-pad` 20px，窄抽屉可取 16px。标题与内容区左边对齐。
- `radius-xs / sm / control / card / panel / pill`：6 / 10 / 12 / 16 / 24px / 全圆角。24–32px 仅用于面板轮廓；小操作不套胶囊。保留原有圆形头像、辅助导航和特定底部抽屉弧线。
- `control-h` 44px 为普通按钮和单行字段的**最小值**，`control-h-sm` 36px 为紧凑动作，`row-h / header-h` 52px 为设置行和基础栏。导航图标按钮 44px，双工具 32–40px；紧密工具组使用原有扩展命中区时应核对相邻控件不会互抢。数字用等宽数字，保留步进器。
- `icon / icon-nav / icon-sm` 20 / 18 / 16px，`icon-stroke` 1.75。已有 SVG 用 `currentColor`，装饰图标不重复朗读。纯图标按钮有可访问名称；判断是否纯图标必须看文本节点，不能只看 `:only-child`。
- 原生复选开关使用 `switch-w / switch-h / switch-knob` 44 / 26 / 22px，内缩与位移按变量计算。不要更换 input、label 或 checked 事件。KKT 滑块和桌宠沿用原 DOM 机制。

## 组合组件

| 场景 | 组合方式 |
| --- | --- |
| 面板导航 | `.app-header`、`.title-container`、`.back-btn` 和原工具组；长标题给文字真实列宽，不把动作绝对定位到标题上 |
| 好友状态 | 入口只显示实时状态和箭头；保留原按钮名称、`aria-describedby` 和独立的实时状态节点。文字换行时整行可点 |
| 收款抽屉 | 接收、退回各占一行，默认 52px，间隔 4px；随大字增高，允许主题自定高度 |
| 对话框 | `.modal-window`，长文可用 `.oao-wide-dialog`；`.oao-dialog-head` + `.oao-icon-toolbar`；`.oao-option-list` 管内容滚动，关闭与提交可达 |
| 主次动作 | 原 `.btn.btn-primary` / `.btn-secondary` / `.btn-neutral` / `.btn-danger`，紧凑型用 `.btn-small`；保留非提交按钮的 `type="button"` |
| 并排操作 | `.oao-actions` 两等份，`.oao-actions-three` 三等份；长中文或动态数量使用 `.oao-actions-adaptive`，按实际可用宽度换行 |
| 表单 | `.oao-field-stack`、`.oao-field-heading`、`.oao-field-actions`、`.oao-value`、`.oao-link`。输入所在弹性列允许收缩；数字使用 `.oao-number` 并按上限验收 |
| 预设 | `.oao-preset-grid` 及 `.oao-preset-dialog`；`.oao-preset-row` 分开名称与 `.oao-preset-actions`，让原名换行，不能只留看不懂的省略号 |
| 折叠与状态 | 原生 `details.oao-disclosure` 的 `summary` 提供标题、焦点和方向，方形箭头绕中心旋转，不跟随中文字行框变形；不额外创建点击代理 |
| 原生上传 | 保留 `input[type=file].oao-file-control` 和同级 `label.btn[for]`，焦点映射到可见按钮；图片预览按头像、封面或相图区分裁切方式 |
| 人员选择 | `.oao-people` 中原有勾选框与关联标签共享整行点击区，头像单独定宽，姓名允许换行 |
| 必需说明 | `.oao-caption` 只承载完成任务所需的状态、风险或单位；已有帮助按钮可容纳详细规则，不删除安全提示、必填信息和错误反馈 |

```html
<div class="oao-actions">
    <button type="button" class="btn btn-secondary">取消</button>
    <button type="submit" class="btn btn-primary">保存设置</button>
</div>
```

一行过长先处理真实冲突：`minmax(0,1fr)`、`min-width:0`、`box-sizing:border-box`、字段与按钮分行、长词 `overflow-wrap:anywhere`。抽屉为可滚动正文分配 `min-height:0`，不让浮动页脚遮住最后一项。头像裁切、图像缩略、明确支持滑动的轨道与可打开全文的预览是单独需求，不用全局禁止横向滚动掩盖错误。

## 交互与主题

- `dur / dur-slow` 为 160 / 240ms，使用 `ease`、`pressed-scale` 和 `focus-ring`。只过渡实际变化的属性；不动画表单尺寸，不用 `transition: all`。减少动效时公共时长归零，按下不缩放；业务计时、音频与游戏不因 CSS 变化被改写。
- 保持 `:focus-visible` 可见、原禁用态不触发、选中态可辨、空状态保留下一步入口。不要用全局 `display:flex` 覆盖 `hidden` 或 JS 设置的隐藏状态。
- `js/ui.js` 的 `applyGlobalCss` 继续使用原 `global-css-style`、原保存路径。`index.html` 先引入令牌，再在 `head` 末尾引入公共组件表；原函数仍在 `head` 创建和更新作者样式节点，不移动已有节点，也不更改 `body` 中专用模块的加载顺序。同来源、同层级、同权重时，作者样式晚于公共组件表；这不表示它晚于所有模块，更不表示会覆盖内联、专用字体或历史高权重规则。不要把美化预览写回默认值。

```css
:root {
    --oao-accent: #70475e;
    --oao-accent-fill: #f6dfe9;
    --oao-accent-ink: #522d43;
}
```

### 1900 美化兼容边界

- 原挂钩比新样式名优先。不要批量替换历史标签、ID、类、相邻关系、图标容器和自定义属性。特别是 `div.kkt-item`、`div.settings-tab-item`、会话分组、`.context-menu-item`、`#sticker-manage-bar`、聊天背景及气泡预览。新增样式尽可能把范围放在 `:where()` 里，不给选择器徒增权重。不要用新 `!important` 覆盖作者的尺寸。
- 新交互用原生按钮。旧美化依赖 `div`、`span` 的位置保留原标签，补 `role="button"`、`tabindex="0"` 和 `data-oao-key`，动态创建可用 `createLegacyPanelButton()`。只在没有专用键盘处理的旧入口使用这个标记，避免重复触发；复用原 click 路径。组合输入、禁用项、长按手势仍按原实现。
- 默认模式下会话顶部图标保留原几何，透明伪元素仅扩大命中区；返回符用方形图形对齐。检测到 `head > #global-css-style:not(:empty)` 时，这些默认伪元素让位给作者，会话预览及分组尺寸、底栏、KKT 危险操作和开关采用兼容处理（轨道 44×24、滑块 20，默认 44×26、滑块 22）。不解析作者 CSS，也不改动其内容。仅填写注释或调整个别变量同样算非空，清空即恢复默认。
- 旧主操作使用 `--primary-color` 和 `--white-color`，深色主色应同时设置浅色前景。新浅色选区用 `--oao-accent-fill` 配深色正文。支持样式容器查询时，仅改旧主色会让浅选区使用 18% 主色与白色混合；仅改新选区色时由 `--oao-action-fill` 接到主操作。显式配色优先，旧变量不被改写。气泡、字体、壁纸和头像的独立设置保持原路径，不将全局令牌回灌到原存档。禁止把工具面板规则套进音乐播放器/歌词、聊天文件及一起听卡片、导出的角色 PNG。
- 兼容判断应与改造前同一主题、同一内容逐项对照：检查选择器是否仍命中，也要看计算值、文字基线、操作成功、刷新、禁用、清空后的结果。单看“样式标签存在”或几何值相同都不够。没有实际主题包时，只能声明已经过具体样例验证。

## 验收与维护

用原入口启动本地静态服务。先验证 375×812 与 430×932 的中文渲染，再检查放大字体、键盘焦点、选中、禁用、空/满、权限失败和保存后重开。通过真实点击和几何断言区分超宽与预期的内部滚动；截图审核覆盖页首、长表单末尾及展开/收起。变更运行时模块后同步静态和懒加载资源版本，并核对 Pages 构建。结果与限制见[面板清单](oao-ui-inventory.md)和[进度记录](oao-ui-progress.md)。
