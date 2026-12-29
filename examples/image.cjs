'use strict';

const { nativeImage } = require('electron');
const { open } = require('node:fs/promises');
const { extname, isAbsolute } = require('node:path');

const maxBytes = 16 * 1024 * 1024;
const invalid = 'Choose a readable PNG or JPEG file.';
const tooLarge = 'Choose an image up to 16 MB and 16 megapixels.';

function dimensions(bytes) {
    if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
        if (bytes.toString('ascii', 12, 16) === 'IHDR') return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        // Check the JPEG frame header before Electron allocates the decoded pixels.
        let pos = 2;
        while (pos + 4 <= bytes.length && bytes[pos++] === 0xff) {
            while (bytes[pos] === 0xff) pos++;
            const marker = bytes[pos++];
            if (marker === 0xda || pos + 2 > bytes.length) break;
            const length = bytes.readUInt16BE(pos);
            if (length < 2 || pos + length > bytes.length) break;
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
                return [bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3)];
            }
            pos += length;
        }
    }
    throw new Error(invalid);
}

async function loadImage(path) {
    if (
        typeof path !== 'string' ||
        !isAbsolute(path) ||
        !['.png', '.jpeg', '.jpg'].includes(extname(path).toLowerCase())
    ) {
        throw new Error(invalid);
    }
    const file = await open(path, 'r');
    let bytes;
    try {
        const info = await file.stat();
        const { size } = info;
        if (!info.isFile() || !size) throw new Error(invalid);
        if (size > maxBytes) throw new Error(tooLarge);
        bytes = Buffer.alloc(size);
        const { bytesRead } = await file.read(bytes);
        if (bytesRead !== size) throw new Error(invalid);
    } finally {
        await file.close();
    }
    const [width, height] = dimensions(bytes);
    if (!width || !height || width * height > 16_000_000 || Math.max(width, height) > 8192) throw new Error(tooLarge);
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) throw new Error(invalid);
    return image;
}

module.exports = { loadImage };
