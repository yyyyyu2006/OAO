// Optional wrapper only. The original backup parser owns validation and restore.
(function (root) {
    'use strict';
    const magic = 'OWOBACK', limit = 32 * 1024 * 1024, headerSize = 52, iterations = 600000;
    const utf8 = new TextEncoder();
    const check = signal => { if (signal?.aborted) throw new DOMException('已取消', 'AbortError'); };
    const invalid = () => new Error('副本损坏、版本不支持或超出 32 MiB 限制');
    async function collect(stream, max, signal) {
        const reader = stream.getReader(), parts = [];
        let length = 0;
        const stop = () => reader.cancel().catch(() => {});
        signal?.addEventListener('abort', stop, { once: true });
        try {
            while (true) {
                check(signal);
                const { done, value } = await reader.read();
                check(signal);
                if (done) return new Blob(parts);
                length += value.byteLength;
                if (length > max) throw invalid();
                parts.push(value);
            }
        } catch (error) { stop(); throw error; }
        finally { signal?.removeEventListener('abort', stop); reader.releaseLock(); }
    }
    async function derive(password, header, action) {
        if (!password || !crypto.subtle) throw new Error('请输入口令，并使用支持加密的安全连接');
        const seed = await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey']);
        return crypto.subtle.deriveKey({name:'PBKDF2',salt:header.slice(24,40),hash:'SHA-256',iterations},
            seed,{name:'AES-GCM',length:256},false,[action]);
    }
    function params(header) { return {name:'AES-GCM',iv:header.slice(40),additionalData:header,tagLength:128}; }
    async function pack(stream, encrypted, prompt, signal) {
        if (!root.CompressionStream) throw new Error('此浏览器不支持压缩，请另选 JSON');
        const raw = await collect(stream,limit,signal);
        const packed = await collect(raw.stream().pipeThrough(new CompressionStream('gzip')),limit,signal);
        const header = new Uint8Array(headerSize), view = new DataView(header.buffer);
        header.set(utf8.encode(magic)); header[7] = 1; header[8] = encrypted ? 2 : 1;
        view.setUint32(12,raw.size); view.setUint32(16,packed.size + (encrypted ? 16 : 0));
        let payload = packed;
        if (encrypted) {
            view.setUint32(20,iterations);
            crypto.getRandomValues(header.subarray(24));
            const key = await derive(await prompt(true,signal),header,'encrypt');
            check(signal);
            payload = await crypto.subtle.encrypt(params(header),key,await packed.arrayBuffer());
        }
        check(signal);
        return new Blob([header,payload],{type:'application/octet-stream'});
    }
    async function unpack(file,prompt,signal) {
        check(signal);
        const header = new Uint8Array(await file.slice(0,headerSize).arrayBuffer());
        // Encrypted legacy files authenticate the exact bytes of their original header.
        const signature = new TextDecoder().decode(header.slice(0,7));
        if (signature !== magic && signature !== 'OAOBACK') {
            if (/\.o[aw]o$/i.test(file.name)) throw invalid();
            return file;
        }
        const view = new DataView(header.buffer), encrypted = header[8] === 2;
        if (header.length !== headerSize || header[7] !== 1 || ![1,2].includes(header[8]) ||
            header.slice(9,12).some(Boolean) || view.getUint32(20) !== (encrypted ? iterations : 0) ||
            (!encrypted && header.slice(24).some(Boolean)) || view.getUint32(16) !== file.size-headerSize ||
            file.size > limit + 16 + headerSize || view.getUint32(12) > limit) throw invalid();
        if (!root.DecompressionStream) throw new Error('此浏览器不支持解压');
        let payload = file.slice(headerSize);
        if (encrypted) {
            const key = await derive(await prompt(false,signal),header,'decrypt');
            check(signal);
            try { payload = new Blob([await crypto.subtle.decrypt(params(header),key,await payload.arrayBuffer())]); }
            catch { throw new Error('口令错误或副本损坏，未导入'); }
        }
        const raw = await collect(payload.stream().pipeThrough(new DecompressionStream('gzip')),view.getUint32(12),signal);
        if (raw.size !== view.getUint32(12)) throw invalid();
        return new File([raw],'backup.json',{type:'application/json'});
    }
    function password(create,signal) {
        check(signal);
        return new Promise((resolve,reject)=>{
            const dialog = document.createElement('dialog');
            dialog.className='oao-backup-password';
            dialog.setAttribute('aria-label','备份口令');
            dialog.innerHTML='<form method="dialog"><strong>备份口令</strong><p>仅本次使用。口令遗失后无法恢复。</p><input aria-label="口令" type="password" required autocomplete="off" placeholder="输入口令"><input type="password" autocomplete="off" aria-label="确认口令" placeholder="再次输入"><div><button value="cancel" formnovalidate type="button">取消</button> <button value="ok">确定</button></div></form>';
            const [first,second] = dialog.querySelectorAll('input');
            second.hidden = !create; second.required = create;
            first.minLength = create ? 8 : 1;
            if (create) first.placeholder='输入至少 8 位口令';
            const close = () => dialog.close('cancel');
            dialog.querySelector('button').onclick=close;
            dialog.querySelector('form').onsubmit = event => {
                if (create && first.value !== second.value) {
                    event.preventDefault(); second.setCustomValidity('两次口令不一致'); second.reportValidity();
                }
            };
            dialog.oninput=()=>second.setCustomValidity('');
            dialog.onclose=()=>{
                signal?.removeEventListener('abort',close);
                if (dialog.returnValue==='ok') resolve(first.value);
                else reject(new DOMException('已取消','AbortError'));
                first.value=second.value=''; dialog.remove();
            };
            document.body.append(dialog);
            try { dialog.showModal(); } catch (error) { dialog.remove(); reject(error); return; }
            signal?.addEventListener('abort',close,{once:true});
        });
    }
    root.OAOBackupEnvelope = root.UvUBackupEnvelope = root.OwOBackupEnvelope = {pack,unpack,password};
})(globalThis);
