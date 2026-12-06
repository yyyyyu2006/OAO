'use strict';

const desktopPetLive2D = (() => {
    const folder = 'assets/desktop-pet/';
    const maxArchive = 24 * 1024 * 1024;
    let runtime;

    function loadScript(path, integrity = '') {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = new URL(path, document.baseURI);
            if (integrity) {
                script.integrity = 'sha384-' + integrity;
                script.crossOrigin = 'anonymous';
            }
            script.onload = () => { script.remove(); resolve(); };
            script.onerror = () => { script.remove(); reject(new Error('Live2D 运行库加载失败。')); };
            document.head.append(script);
        });
    }

    async function loadRuntime() {
        if (!window.Live2DCubismCore) await loadScript(folder + 'live2dcubismcore.min.js').catch(() => {
            throw new Error('本站尚未加载 Live2D 官方运行库，当前显示图片。');
        });
        if (!window.PIXI) await loadScript('https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js',
            '98eYPI3XO3wKMBW5IUYk3WpffOsMLc+0WSK+ZMutD8S5R6e4E7hKIqFKcdHBLOMB');
        if (!PIXI.live2d?.Live2DModel) await loadScript('https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js',
            'x73Ez+8Lf2UpkuWDPMvQ/T8scXzifx3geDffp4EdBI2/r/z+NlTxlHA5xySHOP7n');
        if (!window.fflate) await loadScript('https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js',
            'DT0Ls0mO7JmjTnT+oBuMhEJzYJO1zUqzuuMXNdnOmOQRIpN2BgSjvBV/j50NngIT');
        PIXI.live2d.SoundManager.volume = 0;
    }

    function safePath(path) {
        return typeof path === 'string' && path.length <= 400 &&
            !/[\\:%?#\u0000-\u001f]/.test(path) &&
            path.split('/').every(segment => segment && segment !== '.' && segment !== '..' && !['__proto__', 'constructor', 'prototype'].includes(segment));
    }

    async function mount(file, art, { signal, onLost }) {
        if (!file.size || file.size > maxArchive) throw new Error('请选择 24 MB 以内的 Live2D ZIP。');
        runtime ||= loadRuntime().catch(error => { runtime = null; throw error; });
        await runtime;
        signal.throwIfAborted();

        let total = 0, count = 0;
        const contents = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()), {
            filter(entry) {
                if (entry.name.endsWith('/')) return false;
                if (!safePath(entry.name) || ++count > 128 || (total += entry.originalSize) > 48 * 1024 * 1024) {
                    throw new Error('模型包中的路径、文件数或解压体积超出限制。');
                }
                return /\.(?:json|moc3|png|webp|jpg|jpeg)$/i.test(entry.name);
            }
        });
        const manifests = Object.keys(contents).filter(name => name.endsWith('.model3.json'));
        if (manifests.length !== 1) throw new Error('模型包需要且只能包含一个 .model3.json。');
        const manifest = manifests[0], base = manifest.slice(0, manifest.lastIndexOf('/') + 1);
        const json = JSON.parse(new TextDecoder().decode(contents[manifest]));
        if (json.Version !== 3 || !json.FileReferences) throw new Error('请选择 Cubism 3 或更新格式的模型。');
        const refs = json.FileReferences;
        refs.Motions = Object.fromEntries(Object.entries(refs.Motions || {}).map(([group, entries]) => {
            if (!safePath(group) || !Array.isArray(entries)) throw new Error('模型动作组格式有误。');
            return [group, entries.map(({ Sound, ...motion }) => motion)];
        }));
        const settings = new PIXI.live2d.Cubism4ModelSettings({ ...json, url: manifest });
        const urls = new Map();
        let renderer, model, observer, frame = 0, lastRender = 0;
        function dispose() {
            cancelAnimationFrame(frame);
            observer?.disconnect();
            model?.destroy({ children: true, texture: true, baseTexture: true });
            model = null;
            if (renderer) {
                renderer.view.removeEventListener('webglcontextlost', onLost);
                renderer.destroy(false);
                renderer = null;
            }
            canvas.remove();
            for (const url of urls.values()) URL.revokeObjectURL(url);
            urls.clear();
        }
        const canvas = document.createElement('canvas');
        canvas.className = 'uvu-pet-live2d';
        canvas.setAttribute('aria-hidden', 'true');
        try {
            settings.replaceFiles(reference => {
                const key = base + reference;
                if (!safePath(reference) || !Object.hasOwn(contents, key)) throw new Error('模型包缺少文件或引用路径无效。');
                if (!urls.has(key)) {
                    const type = /\.png$/i.test(key) ? 'image/png' : /\.webp$/i.test(key) ? 'image/webp' :
                        /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'application/octet-stream';
                    urls.set(key, URL.createObjectURL(new Blob([contents[key]], { type })));
                }
                return urls.get(key);
            });
            settings.resolveURL = reference => reference;
            renderer = new PIXI.Renderer({ view: canvas, width: 96, height: 96, backgroundAlpha: 0,
                resolution: Math.min(2, window.devicePixelRatio || 1), autoDensity: true });
            model = await PIXI.live2d.Live2DModel.from(settings, { autoInteract: false, autoUpdate: false, motionPreload: 'NONE' });
            signal.throwIfAborted();
            const bounds = model.getLocalBounds();
            if (!(bounds.width > 0 && bounds.height > 0)) throw new Error('模型尺寸无效。');
            function resize() {
                const { clientWidth: width, clientHeight: height } = art;
                if (!width || !height) return;
                renderer.resize(width, height);
                const scale = Math.min(width / bounds.width, height / bounds.height);
                model.scale.set(scale);
                model.position.set((width - bounds.width * scale) / 2 - bounds.x * scale,
                    (height - bounds.height * scale) / 2 - bounds.y * scale);
            }
            function draw(now) {
                if (now - lastRender >= 32) {
                    model.update(Math.min(100, now - lastRender));
                    renderer.render(model);
                    lastRender = now;
                }
                frame = requestAnimationFrame(draw);
            }
            canvas.addEventListener('webglcontextlost', onLost, { once: true });
            art.prepend(canvas);
            resize();
            observer = new ResizeObserver(resize);
            observer.observe(art);
            frame = requestAnimationFrame(draw);
            return { dispose, name: manifest.split('/').at(-1).replace(/\.model3\.json$/, ''),
                motion(group) {
                    if (Object.hasOwn(settings.motions || {}, group)) model.motion(group).catch(() => {});
                },
                groups: Object.keys(settings.motions || {}) };
        } catch (error) {
            dispose();
            throw error;
        }
    }

    return { mount };
})();
