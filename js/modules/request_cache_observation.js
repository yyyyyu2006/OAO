(function (root) {
    'use strict';
    const blockBytes = 256;
    const limitBytes = 64 * 1024;
    let keyPromise;

    async function snapshot(wire, route) {
        const subtle = root.crypto?.subtle;
        if (!subtle) return null;
        keyPromise ||= subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const key = await keyPromise;
        const encoder = new TextEncoder();
        const bytes = new Uint8Array(limitBytes);
        const { read, written } = encoder.encodeInto(wire, bytes);
        const sign = async data => Array.from(new Uint8Array(await subtle.sign('HMAC', key, data)))
            .map(byte => byte.toString(16).padStart(2, '0')).join('');
        const blocks = [];
        for (let offset = 0; offset < written; offset += blockBytes) {
            blocks.push(sign(bytes.subarray(offset, Math.min(written, offset + blockBytes))));
        }
        return { route: await sign(encoder.encode(JSON.stringify(route))), blocks: await Promise.all(blocks),
            bytes: written, limited: read < wire.length };
    }

    function compare(previous, current) {
        if (!current) return { state: 'unavailable', sharedBytes: null };
        if (!previous) return { state: 'first', sharedBytes: null };
        if (previous.route !== current.route) return { state: 'route-changed', sharedBytes: null };
        let matched = 0;
        while (matched < current.blocks.length && current.blocks[matched] === previous.blocks[matched]) matched++;
        return { state: 'compared', sharedBytes: Math.min(matched * blockBytes, previous.bytes, current.bytes),
            limited: previous.limited || current.limited };
    }

    function usage(value) {
        const count = raw => {
            if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) raw = Number(raw);
            return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
        };
        const read = count(value?.cache_read_input_tokens) ??
            (typeof readReportedChatCacheTokens === 'function' ? readReportedChatCacheTokens(value) : null);
        const created = count(value?.cache_creation_input_tokens);
        const input = count(value?.prompt_tokens ?? value?.promptTokenCount ?? value?.input_tokens);
        // Anthropic input_tokens excludes both cache buckets; partial usage
        // cannot be treated as an observed total.
        const partitioned = value?.cache_read_input_tokens !== undefined || value?.cache_creation_input_tokens !== undefined;
        const total = partitioned
            ? input !== null && read !== null && created !== null ? count(input + read + created) : null
            : input;
        return { read, created, totalInput: total };
    }

    root.UvURequestCacheObservation = { snapshot, compare, usage };
})(globalThis);
