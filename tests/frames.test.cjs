'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { rawFrame, imageRenderer } = require('../dist/image');

test('plain Node can import the library without loading Electron or the native binary', async () => {
    const api = require('..');
    const esm = await import('@pulsesync/electron-taskbar-thumbnail');
    assert.equal(api.isSupported(), false);
    assert.equal(esm.TaskbarThumbnail, api.TaskbarThumbnail);
    assert.equal(esm.setThumbnail, api.setThumbnail);
    assert.equal(require.cache[require.resolve('electron')], undefined);
    assert.ok(!Object.keys(require.cache).some((file) => file.endsWith('taskbar_thumbnail.node')));
});

test('RGBA buffers and offset BGRA views keep the original backing storage', () => {
    const pixels = Buffer.alloc(8);
    const size = { width: 1, height: 2 };
    const rgba = rawFrame(pixels, size);
    assert.equal(rgba.pixels, pixels);
    assert.equal(rgba.rgba, true);
    const view = new Uint8Array(16).subarray(3, 11);
    const bgra = rawFrame(view, { ...size, format: 'bgra' });
    assert.equal(bgra.rgba, false);
    assert.equal(bgra.pixels.buffer, view.buffer);
    assert.equal(bgra.pixels.byteOffset, view.byteOffset);
    assert.equal(bgra.pixels.length, 8);
});

test('rejects invalid raw inputs before forwarding them to Windows', () => {
    const pixel = Buffer.alloc(4);
    const size = { width: 1, height: 1 };
    for (const invalid of [0, -1, 0.1, NaN, Infinity, 65536, '1']) {
        for (const key of ['width', 'height']) {
            assert.throws(() => rawFrame(pixel, { ...size, [key]: invalid }), /dimensions/);
        }
    }
    for (const length of [0, 3, 5, 8]) {
        assert.throws(() => rawFrame(Buffer.alloc(length), size), /bytes/);
    }
    assert.throws(() => rawFrame(pixel, { ...size, format: 'rgb' }), TypeError);
    assert.throws(() => rawFrame(new Uint16Array(2), size), TypeError);
});

test('rejects invalid fit and background before decoding an image', () => {
    assert.throws(() => imageRenderer('', { fit: 'stretch' }), /contain, cover or fill/);
    for (const background of ['red', 'ffffff', '#fff', '#FFFFFF80', '#gggggg']) {
        assert.throws(() => imageRenderer('', { background }), /background/);
    }
});
