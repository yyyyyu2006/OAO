# UvU 站外专注提醒

GitHub Pages 托管页面。此服务需单独运行，使用 Node.js 24、HTTPS 和可持久化的 SQLite 文件。服务需保持运行才能在排定的时间投递。

1. 在此目录运行 `npm ci`。用 `npx web-push generate-vapid-keys` 生成服务专用公私钥。
2. 设置 `FOCUS_ORIGIN` 为 UvU 页面的来源，例如 `https://yyyyyu2006.github.io`。设置 `FOCUS_DB` 为持久卷上的数据库绝对路径。
3. 设置 `VAPID_SUBJECT` 为可联系的 `mailto:` 地址。将公钥和私钥分别设为 `VAPID_PUBLIC_KEY` 和 `VAPID_PRIVATE_KEY` 环境变量。运行 `npm start`，通过 HTTPS 反向代理开放端口 `PORT`（默认 8080）。
4. 确认 `/health` 返回成功后，在 UvU 静态站目录创建 `assets/desktop-pet/focus-push.json`，内容为 `{"serviceUrl":"https://你的服务域名/"}`。提交到 Pages 时只需要该公开地址。
5. 打开 UvU → 桌宠 → 互动 → 一起专注，勾选「关闭网页后也提醒」，允许浏览器通知。启动计时并关闭页面，结束时点击系统通知返回 UvU。开始另一轮后取消，检查到期无通知。iOS/iPadOS 上先把 UvU 添加到主屏幕。

服务保留每次计时的随机 ID、到期时间和浏览器推送订阅，按期清理。投递使用固定的专注文案。正式站和测试版采用独立的浏览器通知订阅。生产环境运行一个进程并使用持久卷，前置代理可限制请求频率。不要记录订阅地址、请求体或密钥。

`npm test` 使用本地 SQLite 和模拟通知发送方验证重启恢复、取消、重试和重复提交。浏览器模拟通过后还要用真实浏览器授权、关页和到期投递验收。
