// js/modules/storage_html.js

function injectStorageHTML() {
    const storageScreen = document.getElementById('storage-analysis-screen');
    if (!storageScreen) return;

    storageScreen.innerHTML = `
        <header class="app-header">
            <button class="back-btn" data-target="home-screen" aria-label="返回桌面">‹</button>
            <div class="title-container">
                <h1 class="title">数据管理</h1>
            </div>
            <div class="placeholder"></div>
        </header>

        <div class="storage-content-scroll">
            <section class="ios6-grouped-card storage-health" id="storage-persistence-container" aria-labelledby="storage-health-title">
                <div class="storage-group-title">
                    <span id="storage-health-title">存储健康</span>
                    <button type="button" class="storage-resource-check-btn" id="storage-health-refresh">刷新</button>
                </div>
                <div class="storage-health-row"><span>本站用量估算</span><span id="storage-health-space">读取中</span></div>
                <div class="storage-health-row"><span>持久化保护</span><span id="storage-health-persistence">读取中</span></div>
                <div class="storage-health-row"><span>最近发起导出</span><span id="storage-health-last">暂无记录</span></div>
                <p id="storage-health-alert" class="storage-warning" role="status"></p>
                <div class="storage-health-actions">
                    <button type="button" id="manual-persist-btn" hidden>开启保护</button>
                    <button type="button" id="storage-health-export">按下方选项导出</button>
                </div>
            </section>
            <!-- 存储空间可视化 -->
            <div class="storage-card ios6-grouped-card" role="group" aria-labelledby="storage-usage-heading">
                <div id="storage-usage-heading" class="storage-group-title oao-label-only">存储空间使用情况</div>
                <div class="storage-content">
                    <div class="storage-total">
                        <span class="storage-total-label">预计占用</span>
                        <span class="storage-total-value" id="storage-total-size">0 B</span>
                    </div>
                    
                    <div class="storage-bar-container">
                        <div class="storage-bar" id="storage-bar-chart">
                            <!-- JS 动态注入进度条 -->
                        </div>
                    </div>

                    <p class="oao-caption">按 JSON 的 UTF-8 字节估算，含存档副本，图片缓存和字体另计。实际占用与压缩大小会有差异。</p>
                    <div class="storage-legend" id="storage-legend-container">
                        <!-- JS 动态注入图例 -->
                    </div>
                    
                    <button type="button" id="open-clean-cache-btn" class="storage-clean-cache-btn storage-action-btn">清理图片缓存</button>
                </div>
            </div>

            <!-- 备份选项 -->
            <div class="ios6-grouped-card">
                <div class="storage-group-title">
                    <span>分类备份</span>
                    <button type="button" class="storage-resource-check-btn" data-resource-health aria-label="检查外链与资源加载">资源检测</button>
                    <button class="storage-select-all-btn" id="storage-select-all-btn">全不选</button>
                </div>
                <p class="oao-caption">导出与导入分别记住勾选范围。全选包括默认未选的大容量数据。</p>
                <div class="storage-backup-modes" role="group" aria-label="备份操作">
                    <button type="button" data-backup-mode="export" aria-pressed="true">导出分类</button>
                    <button type="button" data-backup-mode="import" aria-pressed="false">导入分类</button>
                </div>
                <div id="storage-backup-options">
                    <!-- JS 动态注入选项 -->
                </div>
            </div>

            <!-- 操作按钮 -->
            <div class="ios6-grouped-card storage-backup-card" role="group" aria-label="备份与恢复">
                <label class="storage-export-format" id="storage-export-format-row">
                    导出格式
                    <select id="storage-export-format">
                        <option value="ee">压缩备份 .ee（文件较小）</option>
                        <option value="wrapped">压缩副本 .owo（限 32 MiB）</option>
                        <option value="encrypted">口令加密副本 .owo（限 32 MiB）</option>
                        <option value="json">通用备份 .json（无需解压支持）</option>
                    </select>
                </label>
                <div class="storage-backup-extras">
                    <label>备份用途 <select id="storage-export-purpose"><option value="self">自用备份（可包含密钥）</option><option value="share">分享迁移包（移除密钥，保留所选聊天）</option></select></label>
                    <label><input type="checkbox" id="storage-export-credentials" checked> <span>包含 API 密钥<small>仅用于自用备份，分享前请取消。</small></span></label>
                    <label><input type="checkbox" id="storage-export-vector-index" checked> <span>包含向量索引<small>取消可减小文件，记忆原文保留。</small></span></label>
                    <label><input type="checkbox" id="storage-export-visual-originals"> <span>包含视觉记忆原图<small>含用户参考相册，默认只导出文字元数据。</small></span></label>
                    <p id="storage-visual-export-estimate" aria-live="polite" hidden></p>
                    <label><input type="checkbox" id="storage-export-integrity"> <span>添加分块完整性校验<small>新备份单模块与总量均不超过 512 MB。</small></span></label>
                    <details class="storage-limits"><summary>校验与文件限制</summary>
                        <p>含校验的备份会在导入写入前逐块核对所选模块；校验只检查文件损坏，不代表作者认证。旧版校验清单仍可读（单模块≤8 MB、总量≤32 MB），无校验清单的旧备份也可导入。较大文件需要浏览器支持后台解析，不支持时文件上限为8 MB。</p>
                    </details>
                    <p>导入前会下载所选数据的本机恢复副本，确认保存后才写入。恢复副本可能包含聊天内容和 API 密钥，请妥善保管。</p>
                    <p>备份保留外链地址，不自动下载外部图片、字体和组件。导入前将显示更新范围供确认。</p>
                    <p class="storage-warning">.ee 是压缩 JSON，不是加密文件。分享包即使移除了密钥，仍会包含所选的聊天和档案数据。</p>
                </div>
                <label class="storage-backup-extras">脱敏备份的空白密钥
                    <select id="storage-import-credentials"><option value="preserve">保留本机相同接口的密钥</option><option value="clear">清空对应密钥</option></select>
                </label>
                <p id="storage-backup-progress" role="status" aria-live="polite"></p>
                <button type="button" id="storage-backup-cancel" class="btn btn-neutral" hidden>取消解析</button>
                <div class="storage-action-group">
                    <button class="storage-action-btn storage-export-btn" id="storage-export-btn">
                        <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                            <polyline points="7 10 12 15 17 10"></polyline>
                            <line x1="12" y1="15" x2="12" y2="3"></line>
                        </svg>
                        <span id="storage-export-text">导出备份</span>
                    </button>

                    <div id="storage-import-control">
                        <input type="file" id="storage-import-file" accept=".json,.ee,.owo,.oao,.txt,application/octet-stream,application/json" class="storage-hidden-input">
                        <button type="button" class="storage-action-btn storage-import-btn" id="storage-import-label">
                            <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                                <polyline points="17 8 12 3 7 8"></polyline>
                                <line x1="12" y1="3" x2="12" y2="15"></line>
                            </svg>
                            <span id="storage-import-text">导入备份</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;
}

// 在 DOM 加载完成后执行注入
document.addEventListener('DOMContentLoaded', injectStorageHTML);
