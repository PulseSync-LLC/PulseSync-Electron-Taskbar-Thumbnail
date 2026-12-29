'use strict';

const { app, BrowserWindow, dialog, ipcMain, nativeImage } = require('electron');
const { mkdirSync } = require('node:fs');
const { join, basename } = require('node:path');
const { pathToFileURL } = require('node:url');
const { TaskbarThumbnail } = require('@pulsesync/electron-taskbar-thumbnail');
const { drawWaveform } = require('./waveform.js');
const { sampleImage } = require('./sample.cjs');
const { release } = require('node:os');

// Use fine-grained timers only on systems with per-process timer resolution.
const timers =
    process.platform === 'win32' && Number(release().split('.')[2]) >= 19041
        ? require('koffi').load('winmm.dll')
        : null;
const beginPeriod = timers?.func('uint32_t timeBeginPeriod(uint32_t)');
const endPeriod = timers?.func('uint32_t timeEndPeriod(uint32_t)');

app.setName('PulseSync Thumbnail Example');
const profile = join(__dirname, '..', 'artifacts', 'example-profile');
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);

function validate({ mode, source, fit, format, fps, background, system, playing, frozenAt }) {
    if (
        !['tab', 'direct'].includes(mode) ||
        !['wave', 'image'].includes(source) ||
        !['contain', 'cover', 'fill'].includes(fit) ||
        !['rgba', 'bgra'].includes(format) ||
        !Number.isInteger(fps) ||
        fps < 1 ||
        fps > 120 ||
        typeof background !== 'string' ||
        !/^#[0-9a-f]{6}$/i.test(background) ||
        typeof system !== 'boolean' ||
        typeof playing !== 'boolean' ||
        !Number.isFinite(frozenAt)
    ) {
        throw new TypeError('Invalid preview settings.');
    }
    return { mode, source, fit, format, fps, background, system, playing, frozenAt };
}

function localPreview(image, name) {
    const { width, height } = image.getSize();
    const scale = Math.min(1, 1500 / Math.max(width, height));
    const preview =
        scale === 1
            ? image
            : image.resize({
                  width: Math.max(1, Math.round(width * scale)),
                  height: Math.max(1, Math.round(height * scale)),
              });
    return { url: preview.toDataURL(), name, width, height };
}

function attachDemo(win, page) {
    const thumbnail = new TaskbarThumbnail(win);
    let image = sampleImage(nativeImage);
    let config;
    let timer;
    let fineTimer = false;
    let deadline;
    let frame;
    let frames = 0;
    let elapsed = 0;
    let lastCost = null;
    let lastUpdate = performance.now();

    function send(channel, payload) {
        if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }

    function stats() {
        const now = performance.now();
        const size = thumbnail.size;
        const running = config?.source === 'wave' && config.playing;
        send('preview:stats', {
            size,
            fps: running && size ? (1000 * frames) / (now - lastUpdate) : null,
            ms: size ? (frames ? elapsed / frames : lastCost) : null,
        });
        frames = elapsed = 0;
        lastUpdate = now;
    }

    function stop() {
        clearTimeout(timer);
        timer = undefined;
        if (fineTimer) {
            endPeriod(1);
            fineTimer = false;
        }
    }

    function fail(error) {
        stop();
        console.error(error);
        send('preview:error', error.message);
    }

    function present() {
        const size = thumbnail.size;
        if (!size || !config || config.system || thumbnail.disposed) return;
        const start = performance.now();
        const { width, height } = size;
        if (frame?.length !== width * height * 4) frame = Buffer.alloc(width * height * 4);
        const { playing, frozenAt, format, background } = config;
        drawWaveform(frame, width, height, playing ? Date.now() : frozenAt, background, format);
        thumbnail.setRaw(frame, { width, height, format });
        lastCost = performance.now() - start;
        elapsed += lastCost;
        frames++;
    }

    function animate() {
        timer = undefined;
        if (thumbnail.disposed || !thumbnail.size || config.system || config.source !== 'wave') return stop();
        try {
            present();
            if (!config.playing) return;
            if (!fineTimer && config.fps > 30 && beginPeriod) fineTimer = beginPeriod(1) === 0;
            const interval = 1000 / config.fps;
            // Keep a steady target clock and skip missed deadlines instead of queueing old frames.
            const now = performance.now();
            deadline += interval;
            if (deadline <= now) deadline += (Math.floor((now - deadline) / interval) + 1) * interval;
            timer = setTimeout(animate, Math.max(1, deadline - now));
        } catch (error) {
            fail(error);
        }
    }

    function presentImage() {
        const start = performance.now();
        thumbnail.setImage(image, { fit: config.fit, background: config.background });
        lastCost = performance.now() - start;
    }

    function display(previous) {
        frames = elapsed = 0;
        lastCost = null;
        lastUpdate = performance.now();
        if (config.system) {
            thumbnail.clear();
            frame = undefined;
        } else if (!thumbnail.size) {
            // Wait for a real size so timing includes the first image render, not just registration.
            if (previous?.system) thumbnail.refresh();
        } else if (config.source === 'image') {
            presentImage();
        } else {
            deadline = performance.now();
            animate();
        }
        send('preview:stats', { size: thumbnail.size, fps: null, ms: lastCost });
    }

    thumbnail.on('error', fail);
    thumbnail.on('request', () => {
        if (!config || config.system) return;
        if (config.source === 'image' && lastCost === null) {
            presentImage();
            stats();
        } else if (config.source === 'wave' && !timer) {
            deadline = performance.now();
            animate();
        }
    });
    const ticker = setInterval(stats, 1000);
    const handle = (channel, action) => {
        ipcMain.handle(channel, (event, value) => {
            if (event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== page) {
                throw new Error('Unexpected demo frame.');
            }
            return action(value);
        });
    };
    handle('preview:start', () => localPreview(image, 'Dusk'));
    handle('preview:configure', (value) => {
        const previous = config;
        const next = validate(value);
        stop();
        config = next;
        try {
            if (next.mode !== thumbnail.mode) thumbnail.setMode(next.mode);
            display(previous);
        } catch (error) {
            config.mode = thumbnail.mode;
            fail(error);
        }
        return thumbnail.mode;
    });
    handle('preview:open', async () => {
        const { filePaths } = await dialog.showOpenDialog(win, {
            filters: [{ name: 'Images', extensions: ['png', 'jpeg', 'jpg'] }],
            properties: ['openFile'],
        });
        if (!filePaths[0] || thumbnail.disposed) return null;
        const candidate = nativeImage.createFromPath(filePaths[0]);
        if (candidate.isEmpty()) throw new Error('Choose a readable PNG or JPEG file.');
        const preview = localPreview(candidate, basename(filePaths[0]));
        image = candidate;
        return preview;
    });
    win.once('closed', () => {
        stop();
        clearInterval(ticker);
        for (const name of ['start', 'configure', 'open']) ipcMain.removeHandler('preview:' + name);
    });
}

app.whenReady()
    .then(async () => {
        const win = new BrowserWindow({
            width: 970,
            height: 680,
            minWidth: 740,
            minHeight: 545,
            useContentSize: true,
            backgroundColor: '#f5f7fb',
            webPreferences: {
                preload: join(__dirname, 'preload.cjs'),
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
            },
        });
        win.removeMenu();
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', (event) => event.preventDefault());
        const page = pathToFileURL(join(__dirname, 'index.html')).href;
        attachDemo(win, page);
        await win.loadURL(page);
    })
    .catch((error) => {
        console.error(error);
        app.exit(1);
    });

app.on('window-all-closed', () => app.quit());
