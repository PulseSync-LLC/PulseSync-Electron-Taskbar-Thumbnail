'use strict';

const { app, BrowserWindow, nativeImage, screen } = require('electron');
const { writeFileSync } = require('node:fs');
const { release } = require('node:os');
const { setImmediate: nextTurn, setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { TaskbarThumbnail } = require('@pulsesync/electron-taskbar-thumbnail');
const koffi = require(process.env.BENCHMARK_KOFFI);
const user32 = koffi.load('user32.dll');
const sendMessage = promisify(user32.func('intptr_t SendMessageW(uintptr_t, uint32_t, uintptr_t, intptr_t)').async);
const getGuiResources = user32.func('uint32_t GetGuiResources(intptr_t, uint32_t)');
const getDpiForWindow = user32.func('uint32_t GetDpiForWindow(uintptr_t)');
const getCurrentProcess = koffi.load('kernel32.dll').func('intptr_t GetCurrentProcess()');
const processHandle = getCurrentProcess();
const WM_DWMSENDICONICTHUMBNAIL = 0x0323;
const size = { width: 192, height: 108 };
const smaller = { width: 128, height: 72 };
const warmup = 48;
const rounds = 3;
const batch = 400;
const resizeCycles = 500;
const passes = Number(process.env.BENCHMARK_PASSES);
function trace(stage) {
    if (process.env.BENCHMARK_TRACE) console.error(process.uptime().toFixed(3), stage);
}

app.setPath('userData', process.env.BENCHMARK_PROFILE);
app.setPath('sessionData', process.env.BENCHMARK_PROFILE);
app.on('window-all-closed', (event) => event?.preventDefault());

function resources() {
    const { rss, heapUsed, external } = process.memoryUsage();
    return { gdi: getGuiResources(processHandle, 0), rssBytes: rss, heapUsedBytes: heapUsed, externalBytes: external };
}

function checkSize(target, { width, height }) {
    const { thumbnail } = target;
    if (target.error) throw target.error;
    if (thumbnail.size?.width !== width || thumbnail.size.height !== height) {
        throw new Error('The active Windows thumbnail size differs from the benchmark workload.');
    }
}

async function request(target, { width, height }) {
    // Send from a worker so Windows dispatches the hook on the UI thread outside the FFI call stack.
    const previous = target.thumbnail.size;
    await sendMessage(target.hwnd, WM_DWMSENDICONICTHUMBNAIL, 0, width * 65536 + height);
    if (previous === target.thumbnail.size) throw new Error('The thumbnail hook did not receive the size request.');
    checkSize(target, { width, height });
}

async function attach(win) {
    // The benchmark sends DWM size messages directly to a hidden window with no taskbar button.
    const thumbnail = new TaskbarThumbnail(win, { mode: 'direct' });
    const target = { thumbnail, hwnd: win.getNativeWindowHandle().readBigUInt64LE() };
    thumbnail.on('error', (error) => {
        target.error = error;
    });
    thumbnail.refresh();
    await request(target, size);
    return target;
}

// Generate the same opaque waveform in three formats. Encoding and frame generation are outside the timer.
function frame(phase) {
    const bgra = Buffer.alloc(size.width * size.height * 4);
    for (let x = 0; x < size.width; x++) {
        const amplitude = 5 + 32 * Math.sin(x / 16 + phase) ** 2 * Math.cos(x / 6) ** 2;
        for (let y = 0; y < size.height; y++) {
            const active = Math.abs(y - size.height / 2) < amplitude && x % 4 < 2;
            bgra.writeUInt32BE(active ? 0xcaf768ff : 0x392313ff, (y * size.width + x) * 4);
        }
    }
    const rgba = Buffer.from(bgra);
    for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = bgra[i + 2];
        rgba[i + 2] = bgra[i];
    }
    return { bgra, rgba, png: nativeImage.createFromBitmap(bgra, size).toPNG() };
}

function summarize(samples) {
    samples.sort((a, b) => a - b);
    const percentile = (p) => Math.round((samples[Math.ceil(samples.length * p) - 1] / 1000) * 100) / 100;
    return { updates: samples.length, medianUs: percentile(0.5), p95Us: percentile(0.95) };
}

async function benchmark() {
    trace('start');
    const frames = Array.from({ length: 16 }, (_, i) => frame(i / 4));
    const first = new BrowserWindow({ show: false });
    const second = new BrowserWindow({ show: false });
    await delay(250);
    const display = screen.getDisplayMatching(first.getBounds());
    const report = {
        electron: process.versions.electron,
        windows: release(),
        module: require.resolve('@pulsesync/electron-taskbar-thumbnail'),
        requestedScale: Number(app.commandLine.getSwitchValue('force-device-scale-factor')),
        displayScale: display.scaleFactor,
        windowDpi: getDpiForWindow(first.getNativeWindowHandle().readBigUInt64LE()),
        size,
        smaller,
        warmup,
        rounds,
        batch,
        resizeCycles,
        updates: {},
        resources: {},
    };
    const snapshots = report.resources;
    global.gc();
    snapshots.before = resources();
    const a = await attach(first);
    const b = await attach(second);
    const submit = {
        png: (data) => a.thumbnail.setImage(data.png),
        rgba: (data) => a.thumbnail.setRaw(data.rgba, { ...size, format: 'rgba' }),
        bgra: (data) => a.thumbnail.setRaw(data.bgra, { ...size, format: 'bgra' }),
    };
    const formats = Object.keys(submit);
    const timings = { png: [], rgba: [], bgra: [] };
    for (const format of formats) {
        for (let i = 0; i < warmup; i++) submit[format](frames[i % frames.length]);
    }
    snapshots.warmed = resources();
    trace('warmed');
    for (let round = 0; round < rounds; round++) {
        // Rotate the order to spread startup and GC effects across formats.
        for (let offset = 0; offset < formats.length; offset++) {
            const format = formats[(round + offset) % formats.length];
            const update = submit[format];
            for (let i = 0; i < batch; i++) {
                const data = frames[i % frames.length];
                const start = process.hrtime.bigint();
                update(data);
                timings[format].push(Number(process.hrtime.bigint() - start));
                if (i % 50 === 49) {
                    await nextTurn();
                    checkSize(a, size);
                }
            }
            snapshots[`${format}Round${round + 1}`] = resources();
            trace(format + ' ' + round);
        }
    }
    for (const format of formats) report.updates[format] = summarize(timings[format]);

    a.thumbnail.setImage(frames[0].png);
    b.thumbnail.setRaw(frames[0].bgra, { ...size, format: 'bgra' });
    snapshots.twoWindows = resources();
    trace('two windows');
    for (let i = 0; i < resizeCycles; i++) {
        await request(a, smaller);
        await request(a, size);
        b.thumbnail.setRaw(frames[i % frames.length].rgba, size);
        if (i % 50 === 49) {
            trace('resize ' + (i + 1));
            await nextTurn();
            checkSize(a, size);
            checkSize(b, size);
        }
    }
    snapshots.resized = resources();
    trace('clear');
    a.thumbnail.clear();
    snapshots.cleared = resources();
    a.thumbnail.dispose();
    const replacement = await attach(first);
    replacement.thumbnail.setImage(frames[0].png);
    snapshots.reattached = resources();
    trace('close');
    second.destroy();
    snapshots.secondClosed = resources();
    replacement.thumbnail.clear();
    snapshots.bothReleased = resources();
    first.destroy();
    snapshots.closed = resources();
    trace('collect');
    global.gc();
    await delay(500);
    trace('settled');
    snapshots.settled = resources();
    for (const target of [a, b, replacement]) {
        if (target.error) throw target.error;
    }
    return report;
}

app.whenReady()
    .then(async () => {
        if (passes === 1) return benchmark();
        const reports = [];
        for (let pass = 0; pass < passes; pass++) reports.push(await benchmark());
        return { passes, reports };
    })
    .then((report) => {
        writeFileSync(process.env.BENCHMARK_OUTPUT, JSON.stringify(report, null, 2));
        app.exit();
    })
    .catch((error) => {
        console.error(error);
        app.exit(1);
    });
