'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');

const REQUEST = 0x0323;
const COMPOSITION = 0x031e;
const BUTTON_CREATED = 0xc123;
const SET_TEXT = 0x000c;
const app = new EventEmitter();
let shell;

// node:test isolates this file in its own process. Replace only the OS boundaries.
// The actual compiled controller and TaskbarTab still own every hook and transition.
class Window extends EventEmitter {
    hooks = new Map();
    destroyed = false;
    visible = true;
    buttons = [];
    tooltip = '';

    constructor(options = {}) {
        super();
        this.title = options.title ?? 'Example';
        this.handle = Buffer.alloc(8);
        this.handle.writeUInt32LE(shell.windows.push(this));
    }

    getTitle() {
        return this.title;
    }
    setTitle(title) {
        this.title = title;
    }
    getNativeWindowHandle() {
        return this.handle;
    }
    isDestroyed() {
        return this.destroyed;
    }
    isVisible() {
        return this.visible;
    }
    isMinimized() {
        return false;
    }
    isWindowMessageHooked(id) {
        return this.hooks.has(id);
    }
    hookWindowMessage(id, fn) {
        assert.ok(!this.hooks.has(id), 'overwriting an existing hook');
        this.hooks.set(id, fn);
    }
    unhookWindowMessage(id) {
        this.hooks.delete(id);
    }
    setThumbarButtons(buttons) {
        this.buttons = buttons;
        return true;
    }
    setThumbnailToolTip(tooltip) {
        this.tooltip = tooltip;
    }
    destroy() {
        this.destroyed = true;
        this.hooks.clear();
        this.emit('closed');
    }
    request(width, height) {
        const size = Buffer.alloc(8);
        size.writeUInt16LE(height);
        size.writeUInt16LE(width, 2);
        this.hooks.get(REQUEST)(Buffer.alloc(8), size);
    }
}

require.cache[require.resolve('electron')] = { exports: { app, BaseWindow: Window } };
require.cache[require.resolve('../dist/native')] = { exports: { getBinding: () => shell } };
const { TaskbarThumbnail, setThumbnail } = require('../dist');

function setup(t, mode) {
    shell = {
        windows: [],
        taskbarButtonCreatedMessage: () => BUTTON_CREATED,
        enable: t.mock.fn(),
        invalidate: t.mock.fn(),
        registerTab: t.mock.fn(),
        unregisterTab: t.mock.fn(),
        setRaw: t.mock.fn(),
        clear: t.mock.fn(),
        release: t.mock.fn(),
    };
    const win = new Window();
    const preview = new TaskbarThumbnail(win, { mode });
    const errors = [];
    preview.on('error', (error) => errors.push(error));
    t.after(() => {
        preview.dispose();
        assert.equal(app.listenerCount('before-quit'), 0);
        assert.deepEqual(errors, []);
    });
    return { win, preview, errors };
}

const size = { width: 3, height: 2 };
const frame = Buffer.alloc(24, 127);

test('default tab caches pixels until Windows requests a size and restores toolbar after Explorer restarts', async (t) => {
    const { win, preview } = setup(t);
    const buttons = [{ tooltip: 'Back' }, { tooltip: 'Next' }];
    preview.setRaw(frame, size);
    preview.setThumbarButtons(buttons);
    preview.setThumbnailToolTip('Playlist');
    const tab = shell.windows[1];
    assert.equal(preview.mode, 'tab');
    assert.equal(preview.size, null);
    assert.deepEqual(shell.registerTab.mock.calls[0].arguments, [tab.handle, win.handle]);
    assert.equal(shell.setRaw.mock.callCount(), 0);
    tab.request(200, 109);
    assert.deepEqual(preview.size, { width: 200, height: 109 });
    assert.deepEqual(shell.setRaw.mock.calls[0].arguments, [tab.handle, frame, 3, 2, true]);
    assert.deepEqual(win.buttons, []);
    tab.buttons = [];
    tab.tooltip = '';
    win.hooks.get(BUTTON_CREATED)();
    await nextTurn();
    assert.equal(shell.unregisterTab.mock.callCount(), 1);
    assert.equal(shell.registerTab.mock.callCount(), 2);
    assert.deepEqual(tab.buttons, buttons);
    assert.equal(tab.tooltip, 'Playlist');
});

test('hidden windows defer registration and restore controls after hide/show', async (t) => {
    const { win, preview } = setup(t);
    win.visible = false;
    const buttons = [{ tooltip: 'Open' }];
    assert.equal(preview.setThumbarButtons(buttons), true);
    const tab = shell.windows[1];
    assert.equal(shell.registerTab.mock.callCount(), 0);
    assert.deepEqual(tab.buttons, []);
    for (let i = 0; i < 2; i++) {
        win.visible = true;
        win.emit('show');
        await nextTurn();
        assert.deepEqual(tab.buttons, buttons);
        win.visible = false;
        win.emit('hide');
        tab.buttons = [];
    }
    assert.equal(shell.unregisterTab.mock.callCount(), 2);
});

test('failed registration preserves system buttons and a later shell notification restores the tab', async (t) => {
    const { win, preview, errors } = setup(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    shell.registerTab.mock.mockImplementation(() => {
        throw new Error('Shell not ready');
    });
    const buttons = [{ tooltip: 'Retry' }];
    preview.setThumbarButtons(buttons);
    preview.setThumbnailToolTip('Fallback');
    for (const ms of [75, 150, 300, 600]) t.mock.timers.tick(ms);
    assert.equal(shell.registerTab.mock.callCount(), 5);
    assert.match(errors.shift().message, /Shell not ready/);
    assert.deepEqual(win.buttons, buttons);
    assert.equal(win.tooltip, 'Fallback');
    assert.ok(!win.hooks.has(REQUEST));
    shell.registerTab.mock.mockImplementation(() => {});
    win.hooks.get(BUTTON_CREATED)();
    await nextTurn();
    assert.deepEqual(win.buttons, []);
    assert.equal(win.tooltip, '');
    assert.deepEqual(shell.windows[1].buttons, buttons);
    assert.equal(shell.windows[1].tooltip, 'Fallback');
});

test('switches targets repeatedly without losing pixels or moving unrelated hooks', (t) => {
    const { win, preview } = setup(t);
    const buttons = [{ tooltip: 'Next' }];
    win.hookWindowMessage(SET_TEXT, assert.fail);
    preview.setRaw(frame, { ...size, format: 'bgra' });
    preview.setThumbarButtons(buttons);
    for (const mode of ['direct', 'tab', 'direct', 'tab']) {
        const oldTab = shell.windows.at(-1);
        preview.setMode(mode);
        assert.equal(preview.size, null);
        const target = mode === 'tab' ? shell.windows.at(-1) : win;
        if (mode === 'direct') assert.equal(oldTab.destroyed, true);
        else assert.deepEqual(win.buttons, []);
        assert.deepEqual(target.buttons, buttons);
        target.request(10, 8);
        assert.deepEqual(shell.setRaw.mock.calls.at(-1).arguments, [target.handle, frame, 3, 2, false]);
    }
    preview.dispose();
    assert.deepEqual([...win.hooks.keys()], [SET_TEXT]);
});

test('a conflicting direct hook rolls back to the tab without replacing the other owner', (t) => {
    const { win, preview } = setup(t);
    win.hookWindowMessage(REQUEST, assert.fail);
    preview.setRaw(frame, size);
    assert.throws(() => preview.setMode('direct'), /Another handler/);
    assert.equal(preview.mode, 'tab');
    assert.equal(win.hooks.get(REQUEST), assert.fail);
    shell.windows.at(-1).request(10, 10);
    assert.equal(shell.setRaw.mock.callCount(), 1);
});

test('only the latest request reaches a producer, undersized requests skip stale pixels', async (t) => {
    const { win, preview, errors } = setup(t, 'direct');
    const signals = [];
    const produce = ({ signal }) => signals.push(signal);
    preview.on('request', produce);
    preview.setRaw(frame, size);
    win.request(20, 10);
    win.request(2, 1);
    await nextTurn();
    assert.equal(signals.length, 1);
    assert.equal(shell.setRaw.mock.callCount(), 1);
    win.request(2, 1);
    assert.equal(signals[0].aborted, true);
    await nextTurn();
    preview.off('request', produce);
    assert.equal(signals[1].aborted, true);
    win.request(2, 1);
    assert.ok(errors.shift() instanceof RangeError);
    assert.throws(() => preview.setRaw(frame, size), RangeError);
});

test('cleanup cancels asynchronous work on mode, composition, clear and close', async (t) => {
    const { win, preview } = setup(t);
    const requests = [];
    preview.on('request', (request) => requests.push(request));
    for (const change of [
        () => preview.setMode('direct'),
        () => win.hooks.get(COMPOSITION)(),
        () => preview.clear(),
        () => win.destroy(),
    ]) {
        preview.refresh();
        const target = preview.mode === 'tab' ? shell.windows.at(-1) : win;
        target.request(160, 90);
        await nextTurn();
        const { signal } = requests.at(-1);
        assert.equal(signal.aborted, false);
        change();
        assert.equal(signal.aborted, true);
        assert.equal(preview.size, null);
    }
    assert.equal(preview.disposed, true);
    assert.throws(() => preview.refresh(), /no longer attached/);
});

test('closing one window releases only its own resources and dispose is idempotent', (t) => {
    const { win, preview } = setup(t, 'direct');
    const other = new Window();
    const second = new TaskbarThumbnail(other, { mode: 'direct' });
    assert.throws(() => new TaskbarThumbnail(win), /already has/);
    preview.setRaw(frame, size);
    second.setRaw(frame, size);
    other.destroy();
    assert.equal(second.disposed, true);
    assert.deepEqual(shell.release.mock.calls[0].arguments, [other.handle]);
    win.request(20, 10);
    assert.equal(preview.disposed, false);
    assert.equal(shell.setRaw.mock.callCount(), 1);
    setThumbnail(win, null);
    preview.dispose();
    assert.equal(shell.clear.mock.callCount(), 1);
    assert.equal(win.hooks.size, 0);
    new TaskbarThumbnail(win).dispose();
});

test('a retry pending at disposal cannot register a destroyed tab', (t) => {
    const { preview } = setup(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    shell.registerTab.mock.mockImplementation(() => {
        throw new Error('Not ready');
    });
    preview.refresh();
    preview.dispose();
    t.mock.timers.tick(2000);
    assert.equal(shell.registerTab.mock.callCount(), 1);
});

test('an asynchronous producer failure is routed to the controller error listener', async (t) => {
    const { win, preview, errors } = setup(t, 'direct');
    const failure = new Error('Image source is offline');
    preview.on('request', async () => {
        throw failure;
    });
    win.request(200, 109);
    await nextTurn();
    assert.equal(errors.shift(), failure);
    assert.equal(shell.setRaw.mock.callCount(), 0);
});
