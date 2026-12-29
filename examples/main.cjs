'use strict';

const { app, BrowserWindow, dialog, ipcMain, nativeImage } = require('electron');
const { mkdirSync } = require('node:fs');
const { join, basename } = require('node:path');
const { pathToFileURL } = require('node:url');
const { TaskbarThumbnail, getSupportInfo } = require('@pulsesync/electron-taskbar-thumbnail');
const { loadImage } = require('./image.cjs');
const { toolbarButtons } = require('./toolbar.cjs');
const { drawWaveform } = require('./waveform.js');
const { sampleImage } = require('./sample.cjs');
const { release } = require('node:os');

// Use fine-grained timers only on systems with per-process timer resolution.
const support = getSupportInfo();
const koffi = support.supported ? require('koffi') : null;
const timers = Number(release().split('.')[2]) >= 19041 ? koffi?.load('winmm.dll') : null;
const beginPeriod = timers?.func('uint32_t timeBeginPeriod(uint32_t)');
const endPeriod = timers?.func('uint32_t timeEndPeriod(uint32_t)');
const getGuiResources = koffi?.load('user32.dll').func('uint32_t GetGuiResources(intptr_t, uint32_t)');
const processHandle = koffi?.load('kernel32.dll').func('intptr_t GetCurrentProcess()')();

app.setName('PulseSync Thumbnail Example');
app.setAppUserModelId('PulseSync.TaskbarThumbnail.Example');
const icon = join(__dirname, 'assets', 'pulsesync.png');
const profile = app.isPackaged ? app.getPath('userData') : join(__dirname, '..', 'artifacts', 'example-profile');
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);

function validate({
    mode,
    source,
    fit,
    format,
    fps,
    background,
    system,
    playing,
    frozenAt,
    buttons,
    tabIcon,
    tooltip,
}) {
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
        !Number.isFinite(frozenAt) ||
        ![0, 5, 7].includes(buttons) ||
        !['brand', 'artwork'].includes(tabIcon) ||
        typeof tooltip !== 'string' ||
        tooltip.length > 96 ||
        /[\0\r\n]/.test(tooltip)
    ) {
        throw new TypeError('Invalid preview settings.');
    }
    return { mode, source, fit, format, fps, background, system, playing, frozenAt, buttons, tabIcon, tooltip };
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

function artworkIcon(image) {
    const { width, height } = image.getSize();
    const side = Math.min(width, height);
    return image
        .crop({
            x: Math.floor((width - side) / 2),
            y: Math.floor((height - side) / 2),
            width: side,
            height: side,
        })
        .resize({ width: 64, height: 64 });
}

function attachDemo(win, page) {
    const thumbnail = support.supported ? new TaskbarThumbnail(win, { tabIcon: icon }) : null;
    let image = sampleImage(nativeImage);
    let imageName = 'Dusk';
    let imageChanged = false;
    let tooltip;
    let buttons = [];
    const submissions = [];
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

    function stats(reset = false) {
        const now = performance.now();
        const size = thumbnail?.size;
        const running = config?.source === 'wave' && config.playing;
        send('preview:stats', {
            size,
            fps: running && size && !reset ? (1000 * frames) / (now - lastUpdate) : null,
            ms: size ? (frames ? elapsed / frames : lastCost) : null,
            state: thumbnail?.state ?? 'inactive',
            samples: submissions,
            gdi: getGuiResources?.(processHandle, 0),
            rss: process.memoryUsage.rss(),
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
        const submitted = performance.now();
        thumbnail.setRaw(frame, { width, height, format });
        const end = performance.now();
        submissions.push(end - submitted);
        if (submissions.length > 120) submissions.shift();
        lastCost = end - start;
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
            stop();
            fail(error);
        }
    }

    function presentImage() {
        const start = performance.now();
        thumbnail.setImage(image, { fit: config.fit, background: config.background });
        imageChanged = false;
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
        stats(true);
    }

    thumbnail?.on('error', fail);
    thumbnail?.on('stateChange', ({ state, mode }) => {
        send('preview:state', { state, mode });
    });
    thumbnail?.on('request', () => {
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
            if (
                win.isDestroyed() ||
                event.sender !== win.webContents ||
                !event.senderFrame ||
                event.senderFrame !== win.webContents.mainFrame ||
                event.senderFrame.url !== page
            ) {
                throw new Error('Unexpected demo frame.');
            }
            return action(value);
        });
    };
    function updateToolbar(previous) {
        const changed =
            !previous ||
            previous.system ||
            ['buttons', 'source', 'playing', 'mode', 'format', 'fit', 'fps', 'background'].some(
                (key) => previous[key] !== config[key],
            );
        if (changed) {
            buttons = toolbarButtons(config);
            send(
                'preview:toolbar',
                buttons.map(({ action, icon, tooltip }) => ({ action, icon, tooltip })),
            );
            if (!config.system && thumbnail) {
                thumbnail.setThumbarButtons(
                    buttons.map(({ action, image, tooltip }) => ({
                        icon: image,
                        tooltip,
                        click: () => runAction(action),
                    })),
                );
            }
        }
        if (!thumbnail || config.system) return;
        if (previous?.system || config.tabIcon !== previous?.tabIcon) {
            thumbnail.setTabIcon(config.tabIcon === 'brand' ? icon : artworkIcon(image));
        }
        const text =
            config.tooltip.trim() ||
            (config.source === 'wave'
                ? config.playing
                    ? 'Waveform · ' + config.fps + ' FPS'
                    : 'Waveform paused'
                : imageName + ' · ' + config.fit);
        if (previous?.system || text !== tooltip) {
            thumbnail.setThumbnailToolTip(text.slice(0, 96));
            tooltip = text;
        }
    }

    function configure(value) {
        const previous = config;
        const next = validate(value);
        config = next;
        const changed =
            !previous ||
            (imageChanged && next.source === 'image') ||
            (next.playing && next.fps !== previous.fps) ||
            ['mode', 'source', 'fit', 'format', 'background', 'system', 'playing', 'frozenAt'].some(
                (key) => previous[key] !== next[key],
            );
        try {
            if (thumbnail && changed) {
                stop();
                if (next.mode !== thumbnail.mode) thumbnail.setMode(next.mode);
                display(previous);
            }
            updateToolbar(previous);
        } catch (error) {
            config.mode = thumbnail?.mode ?? next.mode;
            fail(error);
        }
        return config.mode;
    }

    function refresh() {
        if (!thumbnail || config?.system) return;
        try {
            thumbnail.refresh();
            if (config.source === 'wave' && !timer && thumbnail.size) {
                deadline = performance.now();
                animate();
            }
            send('preview:state', { state: thumbnail.state, mode: thumbnail.mode });
        } catch (error) {
            fail(error);
        }
    }

    function runAction(action) {
        if (!config || config.system) return;
        const button = buttons.find((item) => item.action === action);
        if (!button) return;
        if (action === 'refresh') return refresh();
        const frozenAt = action === 'toggle' ? Date.now() : config.frozenAt;
        configure({ ...config, ...button.patch, frozenAt });
        send('preview:change', config);
    }

    async function selectImage(path) {
        const candidate = await loadImage(path);
        if (win.isDestroyed()) return null;
        const name = basename(path);
        const preview = localPreview(candidate, name);
        if (config?.tabIcon === 'artwork' && !config.system) thumbnail?.setTabIcon(artworkIcon(candidate));
        image = candidate;
        imageName = name;
        imageChanged = true;
        return preview;
    }

    handle('preview:start', () => ({ ...localPreview(image, imageName), support }));
    handle('preview:configure', configure);
    handle('preview:action', runAction);
    handle('preview:refresh', refresh);
    handle('preview:drop', selectImage);
    handle('preview:open', async () => {
        const { filePaths } = await dialog.showOpenDialog(win, {
            filters: [{ name: 'Images', extensions: ['png', 'jpeg', 'jpg'] }],
            properties: ['openFile'],
        });
        if (!filePaths[0] || win.isDestroyed()) return null;
        return selectImage(filePaths[0]);
    });
    win.once('closed', () => {
        stop();
        clearInterval(ticker);
        for (const name of ['start', 'configure', 'open', 'drop', 'refresh', 'action']) {
            ipcMain.removeHandler('preview:' + name);
        }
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
            icon,
            backgroundColor: '#040404',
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
