'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('parse5');
const { bundleStartupAssets, writeStartupAsset } = require('./startup_assets.cjs');

// Only pull forward startup dependencies. Preserve their order from index.html.
const firstBatch = new Set([
    'vendor/dexie/3.2.4/dexie.min.js', 'vendor/dompurify/2.3.8/purify.min.js',
    'utils.js', 'db.js', 'ui.js', 'chat.js', 'group_chat.js', 'main.js',
    ...[
        'chat_list', 'chat_archives', 'widget_market', 'home_default_layout', 'home_image_retry', 'real_reply',
        'worldbook_rules', 'chat_room_html', 'chat_render', 'chat_ops', 'chat_ai', 'chat_relationship',
        'chat_scene', 'chat_scene_ui', 'chat_scene_reply', 'chat_thinking', 'chat_documents',
        'chat_documents_ui', 'link_shares', 'link_shares_ui', 'calendar_chat', 'moment_chat_cards',
        'voice_director', 'music_chat'
    ].map(name => 'modules/' + name + '.js')
]);
const tailMarker = '<!-- [1. 基础层] -->';
const coreStart = '<!-- uvu-startup-core-start -->';
const coreEnd = '<!-- uvu-startup-core-end -->';
const loader = fs.readFileSync(path.join(__dirname, 'startup_loader.js'), 'utf8');

function resourceTags(html) {
    const tags = [];
    function visit(node) {
        const location = node.sourceCodeLocation;
        const attrs = new Map(node.attrs?.map(({ name, value }) => [name, value]));
        const url = node.tagName === 'script' ? attrs.get('src') :
            node.tagName === 'link' && attrs.get('rel') === 'stylesheet' ? attrs.get('href') : null;
        if (url && location) tags.push({
            kind: node.tagName, url, file: url.split('?')[0],
            start: location.startOffset, end: location.endOffset
        });
        for (const child of node.childNodes || []) visit(child);
    }
    visit(parse(html, { sourceCodeLocationInfo: true }));
    return tags.sort((a, b) => a.start - b.start);
}

function rewriteTags(html, tags, edit) {
    for (const tag of [...tags].reverse()) {
        html = html.slice(0, tag.start) + edit(tag, html.slice(tag.start, tag.end)) + html.slice(tag.end);
    }
    return html;
}

function stageStartup(site, bundle) {
    const index = path.join(site, 'index.html');
    const original = fs.readFileSync(index, 'utf8');
    const originalAssets = bundle ? bundleStartupAssets(site) : [];
    fs.copyFileSync(index, path.join(site, 'startup-recovery.html'));
    const split = original.indexOf(tailMarker);
    if (split < 0) throw new Error('Missing OAO startup boundary');
    const selected = resourceTags(original).filter(tag =>
        tag.start > split && tag.kind === 'script' && firstBatch.has(tag.file.slice(3)));
    if (selected.length !== firstBatch.size || new Set(selected.map(tag => tag.file)).size !== firstBatch.size) {
        throw new Error('Missing or duplicated first-batch startup script');
    }
    const active = [...originalAssets];
    const versioned = new Map(['js/main.js', 'js/chat.js', 'js/ui.js'].map(file => {
        const name = writeStartupAsset(site, 'js/modules', 'js', fs.readFileSync(path.join(site, file), 'utf8'));
        active.push(name);
        return [file, name];
    }));
    const markup = selected.map(tag => original.slice(tag.start, tag.end)
        .replace(tag.url, versioned.get(tag.file) || tag.url)).join('\n');
    let html = rewriteTags(original, selected, () => '');
    html = html.replace(/(<link rel="preload" as="script" href=")js\/main\.js\?[^"]+/, '$1' + versioned.get('js/main.js'));
    fs.writeFileSync(index, html.replace(tailMarker, () => coreStart + '\n' + markup + '\n' + coreEnd + '\n' + tailMarker));
    if (bundle) active.push(...bundleStartupAssets(site));

    html = fs.readFileSync(index, 'utf8');
    const tailStart = html.indexOf(coreEnd);
    const firstBatchStart = html.indexOf(coreStart);
    const tags = resourceTags(html).filter(tag => tag.start > firstBatchStart);
    html = rewriteTags(html, tags, (tag, markup) => {
        const isCore = tag.start < tailStart;
        if (!/^(?:js|css)\/[\w./-]+\.(?:js|css)$/.test(tag.file)) throw new Error('Unexpected startup resource: ' + tag.url);
        if (tag.kind === 'script' && tag.file !== versioned.get('js/main.js')) {
            const code = fs.readFileSync(path.join(site, tag.file), 'utf8');
            // A few classic scripts register page-ready callbacks at file scope.
            // Their callbacks must run after every classic script in the batch.
            const staged = code.replace(/\b(?:root\.)?document(?:\?\.|\.)readyState === 'loading'/g,
                'window.UvUStartupLoader.pending()')
                .replace(/\b(?:root\.)?document\.addEventListener\('DOMContentLoaded',\s*/g,
                    'window.UvUStartupLoader.onReady(');
            if (/['"]DOMContentLoaded['"]/.test(staged)) throw new Error('Unhandled startup listener: ' + tag.file);
            if (staged !== code) {
                const name = writeStartupAsset(site, path.posix.dirname(tag.file), 'js', staged);
                active.push(name);
                markup = markup.replace(tag.url, name);
            }
        }
        return isCore ? markup.replace('<script ', '<script data-uvu-core ') :
            '<template data-uvu-startup-resource>' + markup + '</template>';
    });
    const recovery = '<p id="uvu-startup-recovery" role="alert" hidden style="position:fixed;bottom:1rem;inset-inline:1rem;z-index:1000000;background:white;color:#222;padding:0.8rem;border-radius:0.6rem">部分功能加载失败。<a href="startup-recovery.html">重新打开</a></p>';
    html = html.replace(coreStart, () => recovery + '\n<script>\n' + loader + '\n</script>');
    fs.writeFileSync(index, html.replace(coreEnd, '<script>UvUStartupLoader.start();</script>'));
    return [...new Set(active)].sort();
}

module.exports = { stageStartup };
