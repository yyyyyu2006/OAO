// Optional backup digests detect accidental corruption. They do not authenticate authorship.
(function (root) {
    'use strict';

    const chunkBytes = 1024 * 1024;
    const maxModuleBytes = 512 * 1024 * 1024;
    const maxTotalBytes = 512 * 1024 * 1024;
    const maxModules = 100;
    const legacyMaxModuleBytes = 8 * 1024 * 1024;
    const legacyMaxTotalBytes = 32 * 1024 * 1024;

    const cancelled = () => Object.assign(new Error('备份校验已取消'), { name: 'AbortError' });
    const check = signal => { if (signal?.aborted) throw cancelled(); };
    const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

    function* legacyJson(value, depth = 0, ancestors = new Set()) {
        if (depth > 128) throw new Error('备份校验嵌套过深');
        if (value && typeof value.toJSON === 'function') value = value.toJSON();
        if (typeof value === 'string' && value.length > legacyMaxModuleBytes) throw new Error('完整性校验单个模块最多8 MB；请关闭此选项或拆分备份');
        if (value === null || typeof value !== 'object') {
            const text = JSON.stringify(value);
            yield text === undefined ? 'null' : text;
            return;
        }
        if (ancestors.has(value)) throw new Error('备份校验不支持循环引用');
        ancestors.add(value);
        if (Array.isArray(value)) {
            yield '[';
            for (let index = 0; index < value.length; index++) {
                if (index) yield ',';
                yield* legacyJson(value[index], depth + 1, ancestors);
            }
            yield ']';
        } else {
            yield '{';
            let first = true;
            for (const key of Object.keys(value).sort()) {
                const field = value[key];
                if (field === undefined || typeof field === 'function' || typeof field === 'symbol') continue;
                if (key.length > legacyMaxModuleBytes) throw new Error('完整性校验单个模块最多8 MB；请关闭此选项或拆分备份');
                if (!first) yield ',';
                first = false;
                yield JSON.stringify(key);
                yield ':';
                yield* legacyJson(field, depth + 1, ancestors);
            }
            yield '}';
        }
        ancestors.delete(value);
    }

    async function legacyBytes(value, signal) {
        const encoder = new TextEncoder();
        const parts = [];
        let size = 0;
        let buffer = '';
        let lastYield = Date.now();

        const flush = () => {
            const part = encoder.encode(buffer);
            size += part.byteLength;
            if (size > legacyMaxModuleBytes) throw new Error('完整性校验单个模块最多8 MB；请关闭此选项或拆分备份');
            parts.push(part);
            buffer = '';
        };

        for (const text of legacyJson(value)) {
            check(signal);
            buffer += text;
            if (buffer.length >= 65536) flush();
            if (Date.now() - lastYield > 8) {
                await yieldToBrowser();
                check(signal);
                lastYield = Date.now();
            }
        }
        if (buffer) flush();

        const result = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
            result.set(part, offset);
            offset += part.byteLength;
        }
        return result;
    }

    function* chunkedJson(value, depth = 0, ancestors = new Set()) {
        if (depth > 128) throw new Error('备份校验嵌套过深');
        if (value && typeof value.toJSON === 'function') value = value.toJSON();

        if (typeof value === 'string') {
            yield '"';
            for (let start = 0; start < value.length;) {
                let end = Math.min(start + 16384, value.length);
                const last = value.charCodeAt(end - 1);
                if (end < value.length && last >= 0xd800 && last <= 0xdbff) end--;
                yield JSON.stringify(value.slice(start, end)).slice(1, -1);
                start = end;
            }
            yield '"';
            return;
        }

        if (value === null || typeof value !== 'object') {
            const text = JSON.stringify(value);
            yield text === undefined ? 'null' : text;
            return;
        }
        if (ancestors.has(value)) throw new Error('备份校验不支持循环引用');
        ancestors.add(value);

        if (Array.isArray(value)) {
            yield '[';
            for (let index = 0; index < value.length; index++) {
                if (index) yield ',';
                yield* chunkedJson(value[index], depth + 1, ancestors);
            }
            yield ']';
        } else {
            yield '{';
            let first = true;
            for (const key of Object.keys(value).sort()) {
                const field = value[key];
                if (field === undefined || typeof field === 'function' || typeof field === 'symbol') continue;
                if (!first) yield ',';
                first = false;
                yield* chunkedJson(key, depth + 1, ancestors);
                yield ':';
                yield* chunkedJson(field, depth + 1, ancestors);
            }
            yield '}';
        }

        ancestors.delete(value);
    }

    async function hashBytes(bytes) {
        if (!root.crypto?.subtle) throw new Error('当前浏览器不支持安全校验，请使用HTTPS或关闭导出校验');
        const hash = await root.crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
    }

    async function digestChunks(value, signal, onChunk) {
        const encoder = new TextEncoder();
        const pending = new Uint8Array(chunkBytes);
        const chunks = [];
        let pendingLength = 0;
        let totalBytes = 0;
        let lastYield = Date.now();

        const finishChunk = async () => {
            const bytes = pending.slice(0, pendingLength);
            chunks.push({ bytes: pendingLength, sha256: await hashBytes(bytes) });
            onChunk?.({ completedChunks: chunks.length, completedBytes: totalBytes });
            pendingLength = 0;
        };

        const append = async text => {
            const encoded = encoder.encode(text);
            let offset = 0;
            totalBytes += encoded.byteLength;
            if (totalBytes > maxModuleBytes) throw new Error('完整性校验单个模块超过512 MB，不能生成此备份校验');

            while (offset < encoded.length) {
                const available = chunkBytes - pendingLength;
                const count = Math.min(available, encoded.length - offset);
                pending.set(encoded.subarray(offset, offset + count), pendingLength);
                pendingLength += count;
                offset += count;
                if (pendingLength === chunkBytes) await finishChunk();
            }
        };

        for (const text of chunkedJson(value)) {
            check(signal);
            await append(text);
            if (Date.now() - lastYield > 8) {
                await yieldToBrowser();
                check(signal);
                lastYield = Date.now();
            }
        }
        if (pendingLength) await finishChunk();
        return { bytes: totalBytes, chunks };
    }

    async function create(modules, { signal, onProgress } = {}) {
        const entries = {};
        const keys = Object.keys(modules).filter(key => modules[key] !== undefined);
        let totalBytes = 0;

        if (keys.length > maxModules) throw new Error('备份校验模块过多');
        for (let index = 0; index < keys.length; index++) {
            check(signal);
            const key = keys[index];
            const result = await digestChunks(modules[key], signal, progress => onProgress?.({
                phase: 'create', module: key, completedModules: index, totalModules: keys.length,
                completedBytes: totalBytes + progress.completedBytes, moduleBytes: progress.completedBytes,
                completedChunks: progress.completedChunks
            }));
            totalBytes += result.bytes;
            if (totalBytes > maxTotalBytes) throw new Error('完整性校验总量超过512 MB，不能生成此备份校验');
            Object.defineProperty(entries, key, { value: result, enumerable: true });
            onProgress?.({ phase: 'create', module: key, completedModules: index + 1, totalModules: keys.length,
                completedBytes: totalBytes, moduleBytes: result.bytes, completedChunks: result.chunks.length });
            await yieldToBrowser();
        }

        check(signal);
        return { version: 2, algorithm: 'SHA-256', encoding: 'sorted-json-chunks-v2', chunkBytes, modules: entries };
    }

    function validateManifest(manifest) {
        if (!manifest || manifest.version !== 2 || manifest.algorithm !== 'SHA-256' || manifest.encoding !== 'sorted-json-chunks-v2' ||
            manifest.chunkBytes !== chunkBytes || !manifest.modules || typeof manifest.modules !== 'object' ||
            Array.isArray(manifest.modules) || Object.keys(manifest.modules).length > maxModules)
            throw new Error('备份完整性校验清单无效');
    }

    async function verifyLegacy(modules, manifest, { signal, keys, onProgress } = {}) {
        if (manifest.encoding !== 'sorted-json-v1' || !manifest.modules || typeof manifest.modules !== 'object' ||
            Array.isArray(manifest.modules) || Object.keys(manifest.modules).length > maxModules)
            throw new Error('备份完整性校验清单无效');

        const scope = keys ? new Set(keys) : null;
        for (const key of Object.keys(manifest.modules)) {
            if ((!scope || scope.has(key)) && !Object.hasOwn(modules, key)) throw new Error('备份校验模块缺失：' + key);
        }
        let verified = 0;
        let totalBytes = 0;
        const moduleKeys = Object.keys(modules).filter(key => !['_exportVersion', '__chunks__'].includes(key));

        for (const key of moduleKeys) {
            check(signal);
            const entry = manifest.modules[key];
            if (!entry || !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isInteger(entry.bytes) ||
                entry.bytes < 0 || entry.bytes > legacyMaxModuleBytes)
                throw new Error('备份校验缺失或无效：' + key);

            const bytes = await legacyBytes(modules[key], signal);
            totalBytes += bytes.byteLength;
            if (totalBytes > legacyMaxTotalBytes) throw new Error('备份完整性校验总量超过32 MB');
            if (bytes.byteLength !== entry.bytes || await hashBytes(bytes) !== entry.sha256)
                throw new Error('备份模块校验失败：' + key + '，请重新获取备份');
            verified++;
            onProgress?.({ phase: 'integrity', module: key, completedModules: verified, totalModules: moduleKeys.length,
                completedBytes: totalBytes, moduleBytes: bytes.byteLength });
        }
        return { verified, legacy: false };
    }

    async function verify(modules, manifest, { signal, keys, onProgress } = {}) {
        check(signal);
        if (manifest === undefined) return { verified: 0, legacy: true };
        if (manifest?.version === 1) return verifyLegacy(modules, manifest, { signal, keys, onProgress });
        validateManifest(manifest);

        const scope = keys ? new Set(keys) : null;
        for (const key of Object.keys(manifest.modules)) {
            if ((!scope || scope.has(key)) && !Object.hasOwn(modules, key)) throw new Error('备份校验模块缺失：' + key);
        }

        const moduleKeys = Object.keys(modules).filter(key => !['_exportVersion', '__chunks__'].includes(key));
        let verified = 0;
        let totalBytes = 0;
        for (const key of moduleKeys) {
            check(signal);
            const entry = manifest.modules[key];
            if (!entry || !Number.isInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > maxModuleBytes || !Array.isArray(entry.chunks))
                throw new Error('备份校验缺失或无效：' + key);
            if (entry.chunks.length > Math.ceil(maxModuleBytes / chunkBytes)) throw new Error('备份校验分块数量无效：' + key);
            for (let index = 0; index < entry.chunks.length; index++) {
                const chunk = entry.chunks[index];
                const last = index === entry.chunks.length - 1;
                if (!chunk || !Number.isInteger(chunk.bytes) || chunk.bytes < 1 || chunk.bytes > chunkBytes ||
                    (!last && chunk.bytes !== chunkBytes) || !/^[a-f0-9]{64}$/.test(chunk.sha256))
                    throw new Error('备份校验分块清单无效：' + key);
            }
            if ((entry.bytes === 0) !== (entry.chunks.length === 0) || entry.chunks.reduce((sum, chunk) => sum + chunk.bytes, 0) !== entry.bytes)
                throw new Error('备份校验分块长度无效：' + key);

            const actual = await digestChunks(modules[key], signal, progress => onProgress?.({
                phase: 'integrity', module: key, completedModules: verified, totalModules: moduleKeys.length,
                completedBytes: totalBytes + progress.completedBytes, moduleBytes: progress.completedBytes,
                completedChunks: progress.completedChunks, totalChunks: entry.chunks.length
            }));
            totalBytes += actual.bytes;
            if (totalBytes > maxTotalBytes) throw new Error('备份完整性校验总量超过512 MB');
            if (actual.bytes !== entry.bytes || actual.chunks.length !== entry.chunks.length)
                throw new Error('备份模块校验失败：' + key + '，请重新获取备份');
            for (let index = 0; index < actual.chunks.length; index++) {
                if (actual.chunks[index].bytes !== entry.chunks[index].bytes || actual.chunks[index].sha256 !== entry.chunks[index].sha256)
                    throw new Error('备份模块校验失败：' + key + '，请重新获取备份');
            }
            verified++;
            onProgress?.({ phase: 'integrity', module: key, completedModules: verified, totalModules: moduleKeys.length,
                completedBytes: totalBytes, moduleBytes: actual.bytes, completedChunks: actual.chunks.length,
                totalChunks: entry.chunks.length });
            await yieldToBrowser();
        }
        check(signal);
        return { verified, legacy: false };
    }

    root.UvUBackupIntegrity = { create, verify };
})(globalThis);
