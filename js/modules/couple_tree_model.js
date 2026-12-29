(function (root) {
    'use strict';

    const TURN = 2 * Math.PI;
    const VIEW_WIDTH = 260;
    const VIEW_HEIGHT = 235;
    const SIDES = 16;

    function treeModel(level) {
        const faces = [];
        const ornaments = [];
        const ring = (height, radius, scallop = 0) => Array.from({ length: SIDES }, (_, i) => {
            const angle = i * TURN / SIDES;
            const edge = i % 2 ? 1 : 0;
            return [Math.cos(angle) * (radius - edge * scallop), height + edge * scallop, Math.sin(angle) * (radius - edge * scallop)];
        });
        function surface(profile, color) {
            const rings = profile.map(point => ring(...point));
            for (let row = 1; row < rings.length; row++) {
                for (let i = 0; i < SIDES; i++) {
                    const next = (i + 1) % SIDES;
                    const a = rings[row - 1][i], b = rings[row][i];
                    const c = rings[row][next], d = rings[row - 1][next];
                    faces.push({ points: [a, b, d], color }, { points: [b, c, d], color });
                }
            }
        }

        surface([[0, 0], [0, 20], [4, 23], [22, 25], [24, 27], [29, 27], [30, 24]], [174, 123, 91]);
        surface([[26, 0], [30, 23], [30, 0]], [95, 67, 57]);
        surface([[27, 8], [63, 6], [65, 0]], [121, 80, 53]);

        const tiers = [
            { bottom: 42, radius: 66, tip: 123, color: [41, 105, 83] },
            { bottom: 72, radius: 55, tip: 148, color: [50, 122, 92] },
            { bottom: 103, radius: 44, tip: 171, color: [57, 132, 100] },
            { bottom: 133, radius: 32, tip: 191, color: [67, 144, 109] }
        ];
        const colors = ['#d67b78', '#edc075', '#bbdce0', '#e8a7ad'];
        tiers.forEach(({ bottom, radius, tip, color }, tier) => {
            surface([[bottom + 8, 6], [bottom, radius * .91, 3], [bottom + 6, radius, 4],
                [bottom + 23, radius * .62, 2], [tip, 0]], color);
            const count = 5 + tier;
            for (let i = 0; i < count; i++) {
                const angle = (i / count + tier * .13) * TURN;
                const y = bottom + 10 + (i % 3) * 2;
                const r = radius * (1 - (y - bottom - 6) * .38 / 17) + 1;
                ornaments.push({ position: [Math.cos(angle) * r, y, Math.sin(angle) * r],
                    radius: 3.2 + (i % 3) * .5, color: colors[(tier + i) % colors.length] });
            }
        });

        // The topper has front, back and side faces so it still has depth edge-on.
        const star = (z) => Array.from({ length: 10 }, (_, i) => {
            const angle = i * TURN / 10;
            const radius = i % 2 ? 5.5 : 12;
            return [Math.sin(angle) * radius, 194 + Math.cos(angle) * radius, z];
        });
        const front = star(2.2), back = star(-2.2);
        for (let i = 0; i < front.length; i++) {
            const next = (i + 1) % front.length;
            faces.push(
                { points: [[0, 194, 2.2], front[next], front[i]], color: [240, 191, 89] },
                { points: [[0, 194, -2.2], back[i], back[next]], color: [224, 162, 69] },
                { points: [front[i], front[next], back[next]], color: [181, 120, 55] },
                { points: [front[i], back[next], back[i]], color: [181, 120, 55] }
            );
        }
        return { faces, ornaments, scale: Math.min(.94, .86 + Math.max(0, level - 1) * .02) };
    }

    function mount(canvas, angle = .45) {
        const context = canvas.getContext('2d');
        if (!context) return false;
        const model = treeModel(Number(canvas.dataset.csTreeModel) || 1);
        const pixelRatio = Math.min(2, root.devicePixelRatio || 1);
        canvas.width = Math.round(VIEW_WIDTH * pixelRatio);
        canvas.height = Math.round(VIEW_HEIGHT * pixelRatio);
        context.setTransform(canvas.width / VIEW_WIDTH, 0, 0, canvas.height / VIEW_HEIGHT, 0, 0);

        function draw() {
            const sin = Math.sin(angle), cos = Math.cos(angle);
            const tilt = .20, elevationSin = Math.sin(tilt), elevationCos = Math.cos(tilt);
            function project([x, y, z]) {
                const side = x * cos + z * sin;
                const front = z * cos - x * sin;
                const up = y * elevationCos - front * elevationSin;
                const depth = y * elevationSin + front * elevationCos;
                return [VIEW_WIDTH / 2 + side * model.scale, 210 - up * model.scale, depth];
            }

            const visible = [];
            for (const { points, color } of model.faces) {
                const [a, b, c] = points.map(project);
                const ux = b[0] - a[0], uy = a[1] - b[1], uz = (b[2] - a[2]) * model.scale;
                const vx = c[0] - a[0], vy = a[1] - c[1], vz = (c[2] - a[2]) * model.scale;
                const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
                if (nz <= 0) continue;
                const light = .67 + .44 * Math.max(0, (-.52 * nx + .67 * ny + .53 * nz) / Math.hypot(nx, ny, nz));
                visible.push({ triangle: [a, b, c], depth: (a[2] + b[2] + c[2]) / 3,
                    fill: 'rgb(' + color.map(channel => Math.round(channel * light)).join(',') + ')' });
            }
            for (const ornament of model.ornaments) {
                const [x, y, depth] = project(ornament.position);
                visible.push({ ornament, x, y, depth });
            }

            visible.sort((a, b) => a.depth - b.depth);
            context.clearRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
            for (const item of visible) {
                context.beginPath();
                if (item.triangle) {
                    const [a, b, c] = item.triangle;
                    context.moveTo(a[0], a[1]);
                    context.lineTo(b[0], b[1]);
                    context.lineTo(c[0], c[1]);
                    context.closePath();
                    context.fillStyle = context.strokeStyle = item.fill;
                    context.lineWidth = .55;
                    context.stroke();
                    context.fill();
                } else {
                    const radius = item.ornament.radius * model.scale;
                    context.arc(item.x, item.y, radius, 0, TURN);
                    context.fillStyle = item.ornament.color;
                    context.fill();
                    context.beginPath();
                    context.arc(item.x - radius * .28, item.y - radius * .32, radius * .28, 0, TURN);
                    context.fillStyle = 'rgba(255,255,255,.62)';
                    context.fill();
                }
            }
            canvas.dataset.angle = String(angle);
        }

        function rotate(delta) {
            angle = (angle + delta) % TURN;
            draw();
        }

        let pointer, startX, startAngle, dragged, previousX, lastMove, velocity = 0, frame;
        function stop() {
            if (frame) root.cancelAnimationFrame(frame);
            frame = 0;
            velocity = 0;
        }
        function coast(now) {
            if (!canvas.isConnected || !canvas.getClientRects().length || document.hidden ||
                root.matchMedia?.('(prefers-reduced-motion: reduce)').matches || now - lastMove > 150 || Math.abs(velocity) < .00015) return stop();
            const dt = Math.max(0, now - lastMove);
            lastMove = now;
            velocity *= Math.pow(.94, dt / 16.67);
            rotate(velocity * dt);
            frame = root.requestAnimationFrame(coast);
        }
        canvas.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.button !== 0 || pointer !== undefined) return;
            stop();
            previousX = event.clientX;
            lastMove = performance.now();
            pointer = event.pointerId;
            startX = event.clientX;
            startAngle = angle;
            dragged = false;
            canvas.setPointerCapture(pointer);
        });
        canvas.addEventListener('pointermove', event => {
            if (event.pointerId !== pointer || (!dragged && Math.abs(event.clientX - startX) < 4)) return;
            const now = performance.now();
            velocity = Math.max(-.008, Math.min(.008, (event.clientX - previousX) * .02 / Math.max(8, now - lastMove)));
            previousX = event.clientX;
            lastMove = now;
            dragged = true;
            canvas.classList.add('is-dragging');
            rotate(startAngle + (event.clientX - startX) * .02 - angle);
        });
        canvas.addEventListener('pointerup', event => {
            if (event.pointerId !== pointer) return;
            if (!dragged) rotate(TURN / 12);
            else if (performance.now() - lastMove < 90 && root.requestAnimationFrame) {
                lastMove = performance.now();
                frame = root.requestAnimationFrame(coast);
            }
        });
        canvas.addEventListener('lostpointercapture', () => {
            pointer = undefined;
            canvas.classList.remove('is-dragging');
        });
        canvas.addEventListener('click', event => {
            if (event.detail === 0) rotate(TURN / 12);
        });
        canvas.addEventListener('keydown', event => {
            const direction = { ArrowLeft: -1, ArrowRight: 1, Enter: 1, ' ': 1 }[event.key];
            if (!direction) return;
            event.preventDefault();
            stop();
            rotate(direction * TURN / 12);
        });

        canvas.tabIndex = 0;
        canvas.hidden = false;
        draw();
        return true;
    }

    root.UvUCoupleTreeModel = { mount };
})(window);
