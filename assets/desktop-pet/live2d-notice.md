# Live2D 桌宠运行说明

桌宠可读取本机选择的一个 Cubism 3 或更新格式的 ZIP。包内放一份 `.model3.json` 和其同目录结构的 `.moc3`、贴图和动作文件。模型包留在当前浏览器。恢复图片会移除此浏览器保存的模型。基础设置备份不包含 Live2D 模型包。

运行库按需加载。PixiJS 6.5.10、pixi-live2d-display 0.4.0 与 fflate 0.8.2 从固定版本地址加载并校验哈希。Cubism Core 使用官方 SDK 的可执行文件，模型素材和 Core 各有自己的协议。

维护者在适用的授权范围内把官方 SDK 的 `live2dcubismcore.min.js` 放在本目录。公开站点如果提供可导入任意模型的功能，应先向 Live2D 确认适用的发行条款。项目仓库中没有分发 Core 或样例模型。

- [Cubism Web SDK](https://www.live2d.com/en/sdk/download/web/)
- [Live2D 专有软件许可协议](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)
- [Cubism Web Samples](https://github.com/Live2D/CubismWebSamples)
