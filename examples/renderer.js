'use strict';

/* global drawWaveform */
const element = (id) => document.getElementById(id);
const canvas = element('wave');
const ctx = canvas.getContext('2d', { alpha: false });
const viewport = element('viewport');
const image = new Image();
image.id = 'image';
image.alt = 'Selected image';
image.hidden = true;
const bridge = window.preview;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const config = {
    mode: 'tab',
    source: 'wave',
    format: 'rgba',
    fps: 30,
    playing: !reduced.matches,
    frozenAt: Date.now(),
    system: false,
    fit: 'contain',
    background: '#132339',
};
let content;
let lastStats = {};
let frame;
let raf;
let nextDraw = 0;
let message = '';

function render(now = performance.now()) {
    if (config.system || config.source !== 'wave') return;
    if (now >= nextDraw) {
        const { width, height } = canvas;
        if (frame?.width !== width || frame.height !== height) frame = ctx.createImageData(width, height);
        drawWaveform(
            frame.data,
            width,
            height,
            config.playing ? Date.now() : config.frozenAt,
            config.background,
            'rgba',
        );
        ctx.putImageData(frame, 0, 0);
        const interval = 1000 / config.fps;
        nextDraw = nextDraw && now - nextDraw < interval ? nextDraw + interval : now + interval;
    }
    if (config.playing) raf = requestAnimationFrame(render);
}

function redraw() {
    cancelAnimationFrame(raf);
    nextDraw = 0;
    render();
}

function showStats(stats) {
    lastStats = stats;
    const { size, fps, ms } = stats;
    const wave = config.source === 'wave';
    const info = element('status');
    const waiting = !size && !config.system;
    element('size').textContent = config.system ? '—' : waiting ? 'Waiting' : size.width + ' × ' + size.height;
    element('fps').textContent = !config.system && wave && config.playing && fps != null ? fps.toFixed(1) : '—';
    element('cost').textContent = !config.system && ms != null ? ms.toFixed(3) + ' ms' : '—';
    element('timing').textContent = wave ? 'Frame time' : 'Update time';
    const hint = config.system
        ? 'Custom updates are stopped. Choose “Use custom preview” to resume.'
        : waiting
          ? 'Hover over this window on the taskbar to request a thumbnail.'
          : wave
            ? 'Frame time includes drawing and submission. Windows decides which frames appear.'
            : 'The image is cached. Choose another fit or color to update the preview.';
    if (info.textContent !== (message || hint)) info.textContent = message || hint;
    info.parentElement.classList.toggle('error', Boolean(message));
    const aspect = size ? size.width / size.height : 16 / 9;
    if (canvas.width !== 960 || canvas.height !== Math.round(960 / aspect)) {
        canvas.width = 960;
        canvas.height = Math.max(1, Math.min(1920, Math.round(960 / aspect)));
        redraw();
    }
    viewport.style.width = 'min(100cqw, ' + 100 * aspect + 'cqh)';
    viewport.style.height = 'min(100cqh, ' + 100 / aspect + 'cqw)';
}

function showError(error) {
    message = String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    showStats(lastStats);
}

function showSettings() {
    const { system, playing, source, fit, format, fps, background } = config;
    const wave = source === 'wave';
    for (const key of ['mode', 'source', 'fit', 'format', 'fps']) {
        for (const button of document.querySelectorAll('[data-' + key + ']')) {
            button.setAttribute('aria-pressed', String(config[key]) === button.dataset[key]);
        }
    }
    element('modeHint').textContent =
        config.mode === 'tab' ? 'Alt+Tab and Peek show the window.' : 'Alt+Tab may also show the custom preview.';
    element('system').setAttribute('aria-pressed', system);
    element('system').querySelector('span').textContent = system ? 'Use custom preview' : 'Use system preview';
    element('settings').disabled = system;
    element('restored').hidden = !system;
    viewport.hidden = system;
    viewport.style.backgroundColor = background;
    element('background').value = background;
    element('hex').textContent = background.toUpperCase();
    element('rate').value = fps;
    element('rateValue').value = fps + ' FPS';
    element('waveOptions').hidden = !wave;
    element('imageOptions').hidden = wave;
    element('play').hidden = !wave || system;
    element('play').disabled = system;
    const action = playing ? 'Pause waveform' : 'Play waveform';
    element('play').title = action + ' (Space)';
    element('play').setAttribute('aria-label', action);
    element('pauseIcon').toggleAttribute('hidden', !playing);
    element('playIcon').toggleAttribute('hidden', playing);
    element('caption').textContent = system
        ? 'Custom preview off'
        : wave
          ? playing
              ? 'Waveform'
              : 'Waveform paused'
          : content?.name;
    element('detail').textContent = system ? '' : wave ? format.toUpperCase() : content.width + ' × ' + content.height;
    canvas.hidden = !wave;
    image.hidden = wave;
    image.style.objectFit = fit;
    showStats(lastStats);
    redraw();
}

async function change(patch) {
    Object.assign(config, patch);
    message = '';
    showSettings();
    const requestedMode = config.mode;
    try {
        const mode = await bridge.configure(config);
        if (requestedMode === config.mode && mode !== requestedMode) {
            config.mode = mode;
            showSettings();
        }
    } catch (error) {
        showError(error);
    }
}

function toggle() {
    if (config.system || config.source !== 'wave') return;
    change({ playing: !config.playing, frozenAt: Date.now() });
}

async function chooseImage() {
    if (config.system || element('open').disabled) return;
    element('open').disabled = true;
    try {
        const result = await bridge.openImage();
        if (result) {
            content = result;
            image.src = result.url;
            await change({ source: 'image' });
        }
    } catch (error) {
        showError(error);
    } finally {
        element('open').disabled = false;
    }
}

async function start() {
    bridge.onStats(showStats);
    bridge.onError(showError);
    content = await bridge.start();
    image.src = content.url;
    viewport.append(image);
    for (const key of ['mode', 'source', 'format', 'fit', 'fps']) {
        for (const button of document.querySelectorAll('[data-' + key + ']')) {
            button.addEventListener('click', () =>
                change({ [key]: key === 'fps' ? Number(button.dataset[key]) : button.dataset[key] }),
            );
        }
    }
    element('rate').addEventListener('input', (e) => change({ fps: Number(e.target.value) }));
    element('background').addEventListener('input', (e) => change({ background: e.target.value }));
    element('system').addEventListener('click', () => change({ system: !config.system }));
    element('play').addEventListener('click', toggle);
    element('open').addEventListener('click', chooseImage);
    document.addEventListener('keydown', (event) => {
        if (event.repeat) return;
        if (event.ctrlKey && event.code === 'KeyO') chooseImage();
        else if (event.ctrlKey && event.code === 'Digit0') change({ system: true });
        else if (event.ctrlKey && event.code === 'KeyR') change({ system: false, source: 'wave', playing: true });
        else if (event.code === 'Space' && event.target === document.body) toggle();
        else return;
        event.preventDefault();
    });
    await change({});
}

start().catch(showError);
