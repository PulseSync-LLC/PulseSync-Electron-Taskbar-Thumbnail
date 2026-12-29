'use strict';

// A square sample makes it easy to compare fitting modes before opening a file.
function sampleImage(nativeImage) {
    const width = 512;
    const height = 512;
    const pixels = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const u = x / width;
            const v = y / height;
            const sky = Math.min(1, v * 1.55);
            let r = 46 + 206 * sky;
            let g = 68 + 115 * sky;
            let b = 128 + 12 * sky;
            if ((u - 0.64) ** 2 + (v - 0.39) ** 2 < 0.022) [r, g, b] = [255, 235, 190];
            for (let i = 0; i < 5; i++) {
                const ridge =
                    0.48 +
                    i * 0.102 +
                    0.065 * Math.sin(6 * u + i * 1.7) +
                    0.023 * Math.sin(19 * u + i * 2) +
                    0.006 * Math.sin(49 * u - i);
                if (v > ridge) [r, g, b] = [123 - i * 27, 105 - i * 17, 146 - i * 21];
            }
            const n = (((x * 17 + y * 59 + (x ^ y) * 11) % 13) - 6) * 0.65;
            const offset = (y * width + x) * 4;
            pixels[offset] = b + n;
            pixels[offset + 1] = g + n;
            pixels[offset + 2] = Math.min(255, r + n);
            pixels[offset + 3] = 255;
        }
    }
    return nativeImage.createFromBitmap(pixels, { width, height });
}

module.exports = { sampleImage };
