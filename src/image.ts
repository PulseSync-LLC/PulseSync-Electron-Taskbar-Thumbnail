import { resolve } from 'node:path';
import type { NativeImage } from 'electron';

export type ThumbnailImage = string | Buffer | NativeImage;

export interface ThumbnailSize {
    readonly width: number;
    readonly height: number;
}

export interface ImageOptions {
    /** Preserve aspect ratio by default. */
    fit?: 'contain' | 'cover' | 'fill';
    /** Opaque #RRGGBB background. Defaults to transparent. */
    background?: string;
}

export interface RawOptions extends ThumbnailSize {
    /** Channel order of the tightly packed, top-down pixels. Defaults to RGBA. */
    format?: 'rgba' | 'bgra';
}

export interface Frame extends ThumbnailSize {
    pixels: Buffer;
    rgba: boolean;
}

export function rawFrame(data: Uint8Array, { width, height, format = 'rgba' }: RawOptions): Frame {
    if (!(data instanceof Uint8Array)) throw new TypeError('Expected a Buffer or Uint8Array.');
    if (format !== 'rgba' && format !== 'bgra') throw new TypeError('Expected rgba or bgra.');
    for (const dimension of [width, height]) {
        if (!Number.isInteger(dimension) || dimension < 1 || dimension > 65535) {
            throw new RangeError('Frame dimensions must be integers between 1 and 65535.');
        }
    }
    if (data.byteLength !== width * height * 4 || data.byteLength > 0xffffffff) {
        throw new RangeError('Expected width × height × 4 bytes within the GDI bitmap size limit.');
    }
    const pixels = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    return { width, height, pixels, rgba: format === 'rgba' };
}

export function decodeImage(source: ThumbnailImage): NativeImage {
    const { nativeImage } = require('electron') as typeof import('electron');
    let image: NativeImage;
    if (typeof source === 'string') image = nativeImage.createFromPath(resolve(source));
    else if (Buffer.isBuffer(source)) image = nativeImage.createFromBuffer(source);
    else if (source && typeof source.isEmpty === 'function') image = source;
    else throw new TypeError('Expected an image path, a PNG/JPEG Buffer or a NativeImage.');
    if (image.isEmpty()) throw new Error('Cannot load an empty, missing or invalid thumbnail image.');
    return image;
}

function fitImage(image: NativeImage, { width, height }: ThumbnailSize, fit: ImageOptions['fit']): NativeImage {
    const original = image.getSize();
    if (fit === 'cover') {
        // Crop first to avoid allocating a very wide or tall intermediate bitmap.
        const ratio = Math.min(original.width / width, original.height / height);
        const w = Math.max(1, Math.round(width * ratio));
        const h = Math.max(1, Math.round(height * ratio));
        image = image.crop({
            x: Math.floor((original.width - w) / 2),
            y: Math.floor((original.height - h) / 2),
            width: w,
            height: h,
        });
    } else if (fit === 'contain') {
        const scale = Math.min(width / original.width, height / original.height);
        width = Math.max(1, Math.round(original.width * scale));
        height = Math.max(1, Math.round(original.height * scale));
    }
    return image.resize({ width, height, quality: 'best' });
}

function render(image: NativeImage, size: ThumbnailSize, fit: ImageOptions['fit'], color?: number): Frame {
    const resized = fitImage(image, size, fit);
    const { width, height } = resized.getSize();
    const source = resized.toBitmap({ scaleFactor: 1 });
    if (width < 1 || height < 1 || width > size.width || height > size.height || source.length !== width * height * 4) {
        throw new Error('Electron returned an invalid thumbnail bitmap.');
    }
    if (width === size.width && height === size.height && color === undefined) {
        return { ...size, pixels: source, rgba: false };
    }

    const pixels = Buffer.alloc(size.width * size.height * 4);
    const x = Math.floor((size.width - width) / 2);
    const y = Math.floor((size.height - height) / 2);
    for (let row = 0; row < height; row++) {
        source.copy(pixels, ((y + row) * size.width + x) * 4, row * width * 4, (row + 1) * width * 4);
    }
    if (color !== undefined) {
        // Electron returns premultiplied BGRA on Windows.
        const blue = color & 255;
        const green = (color >> 8) & 255;
        const red = color >> 16;
        for (let i = 0; i < pixels.length; i += 4) {
            const alpha = 1 - pixels[i + 3]! / 255;
            pixels[i] = Math.min(255, pixels[i]! + Math.round(blue * alpha));
            pixels[i + 1] = Math.min(255, pixels[i + 1]! + Math.round(green * alpha));
            pixels[i + 2] = Math.min(255, pixels[i + 2]! + Math.round(red * alpha));
            pixels[i + 3] = 255;
        }
    }
    return { ...size, pixels, rgba: false };
}

export function imageRenderer(source: ThumbnailImage, { fit = 'contain', background }: ImageOptions) {
    if (fit !== 'contain' && fit !== 'cover' && fit !== 'fill') throw new TypeError('Expected contain, cover or fill.');
    if (background !== undefined && !/^#[0-9a-f]{6}$/i.test(background)) {
        throw new TypeError('Expected a #RRGGBB background color.');
    }
    const color = background === undefined ? undefined : Number.parseInt(background.slice(1), 16);
    const image = decodeImage(source);
    let cached: Frame | undefined;
    return (size: ThumbnailSize): Frame => {
        if (cached?.width !== size.width || cached.height !== size.height) cached = render(image, size, fit, color);
        return cached;
    };
}
