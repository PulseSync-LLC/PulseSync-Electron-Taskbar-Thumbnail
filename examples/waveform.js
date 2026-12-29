'use strict';

// Both the local canvas and DWM render from the same clock, without per-frame IPC.
function drawWaveform(bytes, width, height, time, background, format) {
    const pixels = new Uint32Array(bytes.buffer, bytes.byteOffset, width * height);
    const pack =
        format === 'rgba'
            ? (r, g, b) => 0xff000000 | (b << 16) | (g << 8) | r
            : (r, g, b) => 0xff000000 | (r << 16) | (g << 8) | b;
    const rgb = Number.parseInt(background.slice(1), 16);
    const r = rgb >> 16;
    const g = (rgb >> 8) & 255;
    const b = rgb & 255;
    const dark = r * 3 + g * 6 + b < 1540;
    pixels.fill(pack(r, g, b));
    const middle = Math.floor(height / 2);
    const bars = Math.min(87, Math.floor(width / 2));
    const step = (width * 0.9) / bars;
    const thickness = Math.max(1, Math.round(step * 0.61));
    const phase = time / 1000;
    for (let i = 0; i < bars; i++) {
        const t = (i + 0.5) / bars;
        const x = Math.floor(width * 0.05 + (i + 0.5) * step - thickness / 2);
        const envelope = Math.sin(Math.PI * t) ** 1.15;
        const wave = 0.55 + 0.31 * Math.sin(15 * t - phase * 2.4) + 0.14 * Math.sin(31 * t + phase * 3.1);
        const grain = 0.71 + 0.29 * Math.sin(113 * t + phase * 4);
        const length = Math.max(1, Math.round(height * (0.008 + 0.43 * envelope * wave * grain)));
        const color = dark
            ? pack(57 + 80 * t, 204 + 45 * Math.sin(t * Math.PI), 245 - 95 * t)
            : pack(12, 72 + 55 * t, 149 - 62 * t);
        for (let y = middle - length; y <= middle + length; y++) {
            const start = y * width + x;
            pixels.fill(color, start, start + thickness);
        }
    }
}

if (typeof module !== 'undefined') module.exports = { drawWaveform };
