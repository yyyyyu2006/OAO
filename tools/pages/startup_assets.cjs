'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');
const { parse: parseJavaScript } = require('acorn');
const { parse: parseHtml } = require('parse5');

const maxGroupBytes = 240_000;
const retentionMs = 24 * 60 * 60 * 1000;
const cssSource = /^(?:(?:css\/modules\/|css\/))?[\w.-]+\.css(?:\?[\w.%&=+-]+)?$/;
const jsSource = /^js\/modules\/[\w.-]+\.js(?:\?[\w.%&=+-]+)?$/;
const bundlePath = /^(?:(?:css\/(?:modules\/)?)?uvu-startup-([a-f0-9]{16})\.css|js\/modules\/uvu-startup-([a-f0-9]{16})\.js)$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

function writeStartupAsset(site, folder, kind, body) {
    if (kind === 'js') new Script(body);
    const name = path.posix.join(folder, 'uvu-startup-' + hash(body) + '.' + kind);
    fs.writeFileSync(path.join(site, name), body);
    return name;
}

function collectTags(node, tags) {
    if (node.sourceCodeLocation && node.namespaceURI === 'http://www.w3.org/1999/xhtml') {
        const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
        const src = attrs.get('src');
        const href = attrs.get('href');
        const location = node.sourceCodeLocation;
        if (node.tagName === 'script' && location.endTag && attrs.size === 1 && jsSource.test(src)) {
            tags.push({ kind: 'js', url: src, start: location.startOffset, end: location.endOffset });
        }
        if (node.tagName === 'link' && attrs.size === 2 && attrs.get('rel') === 'stylesheet' && cssSource.test(href)) {
            tags.push({ kind: 'css', url: href, start: location.startOffset, end: location.endOffset });
        }
    }
    for (const child of node.childNodes || []) collectTags(child, tags);
}

function readEligibleSource(site, tag) {
    const bytes = fs.readFileSync(path.join(site, tag.url.split('?')[0]));
    let source;
    try {
        source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
        if (error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error;
        return null;
    }
    if (source.includes('\0') || /sourceMappingURL/.test(source)) return null;
    if (tag.kind === 'css') {
        return /@(?:import|namespace|charset)\b/i.test(source) ? null : source;
    }
    if (/\bcurrentScript\b|\bdocument\s*(?:\.\s*(?:write|writeln|scripts)\b|\[)/.test(source)) return null;
    try {
        const { body } = parseJavaScript(source, { ecmaVersion: 'latest' });
        const expression = body[0]?.expression;
        if (body.length === 1 && expression?.type === 'CallExpression' &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(expression.callee.type)) return source;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }
    return null;
}

function bundleStartupAssets(site) {
    const indexPath = path.join(site, 'index.html');
    let html = fs.readFileSync(indexPath, 'utf8');
    const tags = [];
    collectTags(parseHtml(html, { sourceCodeLocationInfo: true }), tags);
    tags.sort((left, right) => left.start - right.start);
    const groups = [];
    let group = [];
    let groupBytes = 0;
    for (const tag of tags) {
        const source = readEligibleSource(site, tag);
        const folder = path.posix.dirname(tag.url);
        const previous = group.at(-1);
        const bytes = source === null ? 0 : Buffer.byteLength(source);
        if (source === null || (previous && (previous.kind !== tag.kind || previous.folder !== folder ||
            html.slice(previous.end, tag.start).trim() || groupBytes + bytes > maxGroupBytes))) {
            if (group.length > 1) groups.push(group);
            group = [];
            groupBytes = 0;
        }
        if (source !== null) {
            group.push({ ...tag, folder, source });
            groupBytes += bytes;
        }
    }
    if (group.length > 1) groups.push(group);
    const files = [];
    for (const members of groups.reverse()) {
        const { kind, folder, start } = members[0];
        const separator = kind === 'js' ? ';\n' : '';
        const body = members.map(({ url, source }) => '/* ' + url + ' */\n' + source + '\n' + separator).join('\n');
        const name = writeStartupAsset(site, folder, kind, body);
        files.push(name);
        const link = kind === 'js' ? '<script src="' + name + '"></script>' : '<link rel="stylesheet" href="' + name + '">';
        html = html.slice(0, start) + link + html.slice(members.at(-1).end);
    }
    fs.writeFileSync(indexPath, html);
    return files.sort();
}

async function fetchPrevious(url) {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return Buffer.from(await response.arrayBuffer());
        } catch (error) {
            if (attempt === 3) throw new Error('Could not read previous Pages file ' + url.pathname + ': ' + error.message);
            await new Promise(resolve => setTimeout(resolve, attempt * 500));
        }
    }
}

async function retainStartupAssets(site, branch, activeFiles, previousUrl, now) {
    const entries = Object.fromEntries(activeFiles.map(file => [file, null]));
    if (!previousUrl) return entries;
    const deploymentUrl = new URL('deployment.json', previousUrl);
    deploymentUrl.searchParams.set('build', String(now));
    const deployment = JSON.parse(await fetchPrevious(deploymentUrl));
    if (deployment.branch !== branch || !/^[a-f0-9]{40}$/.test(deployment.commit)) {
        throw new Error('Invalid previous Pages metadata for ' + branch);
    }
    const oldEntries = deployment.startupAssets;
    if (oldEntries === undefined) return entries;
    if (!oldEntries || Array.isArray(oldEntries) || typeof oldEntries !== 'object') {
        throw new Error('Invalid startup asset list for ' + branch);
    }
    for (const [file, oldExpiry] of Object.entries(oldEntries)) {
        const match = bundlePath.exec(file);
        if (!match || (oldExpiry !== null && !Number.isSafeInteger(oldExpiry))) {
            throw new Error('Invalid previous startup asset for ' + branch);
        }
        if (Object.hasOwn(entries, file) || (oldExpiry !== null && oldExpiry <= now)) continue;
        const bytes = await fetchPrevious(new URL(file, previousUrl));
        if (hash(bytes) !== (match[1] || match[2])) throw new Error('Previous startup asset hash mismatch: ' + file);
        const destination = path.join(site, file);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, bytes, { flag: 'wx' });
        entries[file] = oldExpiry ?? now + retentionMs;
    }
    return entries;
}

module.exports = { bundleStartupAssets, retainStartupAssets, writeStartupAsset };
