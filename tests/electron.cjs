'use strict';

const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { app, BaseWindow, BrowserWindow, nativeImage } = require('electron');
const { isSupported, TaskbarThumbnail } = require('@pulsesync/electron-taskbar-thumbnail');

const root = dirname(require.resolve('@pulsesync/electron-taskbar-thumbnail/package.json'));
const { imageRenderer } = require(join(root, 'dist/image.js'));
const { getBinding } = require(join(root, 'dist/native.js'));
const { TaskbarTab } = require(join(root, 'dist/tab.js'));
const profile = process.env.THUMBNAIL_TEST_PROFILE;
const desktop = Boolean(process.env.THUMBNAIL_TEST_KOFFI);
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.disableHardwareAcceleration();

function images() {
    // Opaque BGRA columns, repeated vertically to make the crop and padding exact.
    const row = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const image = nativeImage.createFromBitmap(Buffer.concat([row, row]), { width: 4, height: 2 });
    const png = image.toPNG();
    const square = { width: 4, height: 4 };
    const contain = imageRenderer(png, {});
    const frame = contain(square);
    assert.deepEqual(frame.pixels, Buffer.concat([Buffer.alloc(16), row, row, Buffer.alloc(16)]));
    assert.equal(frame.rgba, false);
    assert.equal(contain(square), frame);
    const cover = imageRenderer(image, { fit: 'cover' })({ width: 2, height: 2 });
    assert.deepEqual(cover.pixels, Buffer.concat([row.subarray(4, 12), row.subarray(4, 12)]));
    const fill = imageRenderer(image, { fit: 'fill' })(square);
    assert.deepEqual(fill.pixels, Buffer.concat([row, row, row, row]));
    const alpha = nativeImage.createFromBitmap(Buffer.from([0, 0, 64, 128]), { width: 1, height: 1 });
    const opaque = imageRenderer(alpha, { background: '#204060' })({ width: 1, height: 1 });
    assert.deepEqual([...opaque.pixels], [48, 32, 80, 255]);
    const path = join(profile, 'cover.png');
    writeFileSync(path, png);
    assert.deepEqual(imageRenderer(path, {})(square).pixels, frame.pixels);
    assert.throws(() => imageRenderer(join(profile, 'missing.png'), {}), /missing/);
    return png;
}

// A hidden owner exercises Electron's real window and message hooks without
// registering a visible Explorer tab on a non-interactive runner.
function checkHiddenTab(win) {
    const message = getBinding().taskbarButtonCreatedMessage();
    const alreadyHooked = win.isWindowMessageHooked(message);
    const tab = new TaskbarTab(win, undefined, assert.fail, assert.fail);
    try {
        tab.attach();
        assert.equal(tab.window.isVisible(), false);
        assert.equal(tab.toolbarTarget, undefined);
        assert.equal(win.isWindowMessageHooked(message), true);
        assert.equal(typeof tab.window.setThumbarButtons, 'function');
    } finally {
        tab.dispose();
    }
    assert.equal(tab.window.isDestroyed(), true);
    assert.equal(win.isWindowMessageHooked(message), alreadyHooked);
}

async function exerciseDesktop(preview, win, png) {
    // Send from a worker, as in the benchmark. This requires a desktop with DWM.
    const user32 = require(process.env.THUMBNAIL_TEST_KOFFI).load('user32.dll');
    const send = promisify(user32.func('intptr_t SendMessageW(uintptr_t, uint32_t, uintptr_t, intptr_t)').async);
    const errors = [];
    preview.on('error', (err) => errors.push(err));
    preview.setImage(png);
    for (const mode of ['tab', 'direct', 'tab']) {
        preview.setMode(mode);
        const target = mode === 'tab' ? BaseWindow.getAllWindows().find((w) => w !== win) : win;
        assert.ok(target.isWindowMessageHooked(0x0323));
        const hwnd = target.getNativeWindowHandle().readBigUInt64LE();
        await send(hwnd, 0x0323, 0, 128 * 65536 + 72);
        assert.deepEqual(preview.size, { width: 128, height: 72 });
        for (const format of ['rgba', 'bgra']) {
            preview.setRaw(Buffer.alloc(128 * 72 * 4, 255), { ...preview.size, format });
        }
        assert.throws(() => preview.setRaw(Buffer.alloc(129 * 72 * 4), { width: 129, height: 72 }), RangeError);
        preview.setImage(png);
    }
    preview.clear();
    assert.equal(BaseWindow.getAllWindows().length, 1);
    assert.deepEqual(errors, []);
}

async function run() {
    assert.equal(root, join(app.getAppPath(), 'node_modules/@pulsesync/electron-taskbar-thumbnail'));
    assert.equal(isSupported(), true);
    const png = images();
    const win = new BrowserWindow({ show: false });
    checkHiddenTab(win);
    const handle = win.getNativeWindowHandle();
    const binding = getBinding();
    assert.ok(binding.taskbarButtonCreatedMessage() > 0);
    assert.throws(() => binding.setRaw(handle, Buffer.alloc(3), 1, 1, true), /bytes/);
    assert.throws(() => binding.setRaw(handle, Buffer.alloc(4), 1.5, 1, true), /integers/);
    const preview = new TaskbarThumbnail(win);
    assert.equal(preview.mode, 'tab');
    assert.throws(() => new TaskbarThumbnail(win), /already has/);
    if (desktop) await exerciseDesktop(preview, win, png);
    win.destroy();
    assert.equal(preview.disposed, true);
    writeFileSync(process.env.THUMBNAIL_TEST_REPORT, JSON.stringify({ electron: process.versions.electron, desktop }));
}

app.whenReady()
    .then(run)
    .then(() => app.exit(0))
    .catch((error) => {
        console.error(error);
        app.exit(1);
    });
