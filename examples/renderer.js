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
const artwork = new Image(18, 18);
artwork.id = 'artwork';
artwork.alt = '';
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
    buttons: 5,
    tabIcon: 'brand',
    tooltip: '',
    background: element('background').value,
};
let content;
let lastStats = {};
let frame;
let raf;
let nextDraw = 0;
let message = '';
const chart = element('chart');
const plot = chart.getContext('2d');
let support;
let state = 'inactive';

function drawChart() {
    if (element('taskbarView').hidden) return;
    const samples = lastStats.samples ?? [];
    const empty = element('emptyChart');
    empty.hidden = samples.length > 0;
    if (!samples.length) {
        empty.textContent =
            config.system || config.source !== 'wave'
                ? 'Select Waveform to measure setRaw() calls.'
                : 'Hover over the taskbar to start measuring.';
    }
    element('gdi').textContent = lastStats.gdi ?? '—';
    element('memory').textContent = lastStats.rss ? (lastStats.rss / 1048576).toFixed(1) + ' MiB' : '—';
    const ratio = window.devicePixelRatio;
    const width = chart.clientWidth;
    const height = chart.clientHeight;
    chart.width = width * ratio;
    chart.height = height * ratio;
    if (!samples.length) return;
    const peak = Math.max(...samples);
    const mean = samples.reduce((sum, ms) => sum + ms, 0) / samples.length;
    element('average').textContent = mean.toFixed(3) + ' ms';
    element('peak').textContent = 'Peak ' + peak.toFixed(3) + ' ms · ' + samples.length + ' calls';
    plot.scale(ratio, ratio);
    const top = 18;
    const bottom = height - 18;
    const left = 18;
    const right = width - 18;
    plot.strokeStyle = '#292929';
    plot.beginPath();
    for (const y of [top, height / 2, bottom]) {
        plot.moveTo(left, y);
        plot.lineTo(right, y);
    }
    plot.stroke();
    plot.strokeStyle = '#fff';
    plot.lineWidth = 1.5;
    plot.lineJoin = 'round';
    plot.beginPath();
    samples.forEach((value, i) => {
        const x = right - ((samples.length - 1 - i) / 119) * (right - left);
        const y = bottom - (value / Math.max(peak, 0.001)) * (bottom - top);
        plot.lineTo(x, y);
    });
    plot.stroke();
    plot.fillStyle = '#fff';
    plot.beginPath();
    plot.arc(right, bottom - (samples.at(-1) / Math.max(peak, 0.001)) * (bottom - top), 3, 0, Math.PI * 2);
    plot.fill();
}

function updateState() {
    const fallback = state === 'fallback';
    const unavailable = support?.supported === false;
    element('state').dataset.state = state;
    element('state').textContent = unavailable ? 'Unavailable' : state[0].toUpperCase() + state.slice(1);
    element('stateLabel').textContent = config.mode === 'tab' ? 'Taskbar tab' : 'Direct preview';
    element('recover').hidden = !fallback || config.system;
    element('retry').disabled = unavailable || config.system || state === 'disposed';
    element('retry').querySelector('span').textContent = fallback ? 'Retry registration' : 'Refresh';
}

function render(now = performance.now()) {
    if (config.system || config.source !== 'wave' || element('previewView').hidden) return;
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

function statusHint(stats) {
    if (support?.supported === false) return support.message;
    if (config.system) return 'Custom updates are stopped. Choose “Use custom preview” to resume.';
    if (state === 'fallback') return 'Windows could not register the tab. Retry to restore the custom preview.';
    if (!element('taskbarView').hidden && stats.samples?.length) {
        return 'The graph measures setRaw() calls in the main process. It excludes drawing time.';
    }
    if (!stats.size) return 'Hover over this window on the taskbar to request a thumbnail.';
    return config.source === 'wave'
        ? 'Frame time includes drawing and submission. Windows decides which frames appear.'
        : 'The image is cached. Choose another fit or color to update the preview.';
}

function showStats(stats) {
    lastStats = stats;
    state = stats.state ?? state;
    updateState();
    drawChart();
    const { size, fps, ms } = stats;
    const wave = config.source === 'wave';
    const info = element('status');
    const waiting = !size && !config.system;
    element('size').textContent = config.system ? '—' : waiting ? 'Waiting' : size.width + ' × ' + size.height;
    element('fps').textContent = !config.system && wave && config.playing && fps != null ? fps.toFixed(1) : '—';
    element('cost').textContent = !config.system && ms != null ? ms.toFixed(3) + ' ms' : '—';
    element('timing').textContent = wave ? 'Frame time' : 'Update time';
    const status = state === 'fallback' && !config.system ? statusHint(stats) : message || statusHint(stats);
    if (info.textContent !== status) info.textContent = status;
    info.parentElement.classList.toggle('error', Boolean(message || state === 'fallback'));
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
    for (const key of ['mode', 'source', 'fit', 'format', 'fps', 'buttons', 'tabIcon']) {
        const attribute = key === 'tabIcon' ? 'tab-icon' : key;
        for (const button of document.querySelectorAll('[data-' + attribute + ']')) {
            button.setAttribute('aria-pressed', String(config[key]) === button.dataset[key]);
        }
    }
    element('modeHint').textContent =
        config.mode === 'tab' ? 'Alt+Tab and Peek show the window.' : 'Alt+Tab may show this preview too.';
    element('system').setAttribute('aria-pressed', system);
    element('system').querySelector('span').textContent = system ? 'Use custom preview' : 'Use system preview';
    element('settings').disabled = system;
    element('taskbarSettings').disabled = system;
    element('iconHint').textContent =
        config.mode === 'tab' ? 'Artwork uses the selected image.' : 'Used in Taskbar only mode.';
    element('tooltip').placeholder = wave
        ? playing
            ? 'Waveform · ' + fps + ' FPS'
            : 'Waveform paused'
        : content.name + ' · ' + fit;
    if (element('tooltip').value !== config.tooltip) element('tooltip').value = config.tooltip;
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
    if ('tooltip' in patch) {
        // Keep typing responsive without restarting local playback.
        element('tooltip').value = config.tooltip;
    } else {
        showSettings();
    }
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

function showTaskbar(visible) {
    element('taskbarView').hidden = !visible;
    element('previewView').hidden = visible;
    element('taskbar').setAttribute('aria-pressed', visible);
    element('taskbar').querySelector('span').textContent = visible ? 'Preview' : 'Taskbar';
    if (!visible) redraw();
    showStats(lastStats);
}

function showToolbar(buttons) {
    const toolbar = element('toolbar');
    const hint = element('toolbarHint');
    const selected = document.activeElement?.dataset.action;
    const label = buttons.length ? 'Try a button here or on the taskbar.' : 'Thumbnail buttons are off.';
    hint.textContent = label;
    toolbar.replaceChildren();
    for (const { action, icon, tooltip } of buttons) {
        const button = document.createElement('button');
        button.dataset.action = action;
        button.title = tooltip;
        button.setAttribute('aria-label', tooltip);
        const symbol = document.createElement('span');
        symbol.style.backgroundPositionX = -icon * 20 + 'px';
        button.append(symbol);
        button.addEventListener('focus', () => {
            hint.textContent = tooltip;
        });
        button.addEventListener('mouseenter', () => {
            hint.textContent = tooltip;
        });
        button.addEventListener('blur', () => {
            hint.textContent = label;
        });
        button.addEventListener('mouseleave', () => {
            hint.textContent = label;
        });
        button.addEventListener('click', () => bridge.action(action).catch(showError));
        toolbar.append(button);
        if (selected === action) button.focus();
    }
}

function setArtwork(result) {
    content = result;
    image.src = result.url;
    artwork.src = result.url;
}

async function useImage(result, error) {
    if (error) return showError(error);
    if (!result) return;
    setArtwork(result);
    showTaskbar(false);
    await change({ system: false, source: 'image' });
}

async function chooseImage() {
    if (element('open').disabled) return;
    element('open').disabled = true;
    try {
        await useImage(await bridge.openImage());
    } catch (error) {
        showError(error);
    } finally {
        element('open').disabled = false;
    }
}

async function start() {
    bridge.onStats(showStats);
    bridge.onError(showError);
    bridge.onToolbar(showToolbar);
    bridge.onState(({ state: next }) => {
        if (next === 'active' && state === 'fallback') message = '';
        showStats({ ...lastStats, state: next });
    });
    bridge.onChange((settings) => {
        Object.assign(config, settings);
        message = '';
        showSettings();
    });
    bridge.onDrop(useImage);
    setArtwork(await bridge.start());
    support = content.support;
    document.querySelector('[data-tab-icon="artwork"]').prepend(artwork);
    viewport.append(image);
    for (const key of ['mode', 'source', 'format', 'fit', 'fps', 'buttons', 'tabIcon']) {
        const attribute = key === 'tabIcon' ? 'tab-icon' : key;
        for (const button of document.querySelectorAll('[data-' + attribute + ']')) {
            button.addEventListener('click', () =>
                change({ [key]: ['fps', 'buttons'].includes(key) ? Number(button.dataset[key]) : button.dataset[key] }),
            );
        }
    }
    element('taskbar').addEventListener('click', () => showTaskbar(element('taskbarView').hidden));
    element('tooltip').addEventListener('input', (e) => change({ tooltip: e.target.value }));
    for (const id of ['retry', 'recover']) {
        element(id).addEventListener('click', () => {
            message = '';
            bridge.refresh().catch(showError);
        });
    }
    window.addEventListener('resize', drawChart);
    window.addEventListener('dragover', (event) => {
        event.preventDefault();
        if (!event.dataTransfer.types.includes('Files')) return;
        event.dataTransfer.dropEffect = 'copy';
        element('dropTarget').hidden = false;
    });
    window.addEventListener('dragleave', (event) => {
        if (!event.relatedTarget) element('dropTarget').hidden = true;
    });
    window.addEventListener('drop', (event) => {
        event.preventDefault();
        element('dropTarget').hidden = true;
    });
    element('rate').addEventListener('input', (e) => change({ fps: Number(e.target.value) }));
    element('background').addEventListener('input', (e) => change({ background: e.target.value }));
    element('system').addEventListener('click', () => change({ system: !config.system }));
    element('play').addEventListener('click', toggle);
    element('open').addEventListener('click', chooseImage);
    document.addEventListener('keydown', (event) => {
        if (event.repeat) return;
        if (event.ctrlKey && event.code === 'KeyO') chooseImage();
        else if (event.ctrlKey && event.code === 'Digit0') change({ system: true });
        else if (event.ctrlKey && event.code === 'KeyR') {
            showTaskbar(false);
            change({ system: false, source: 'wave', playing: true });
        } else if (event.code === 'Escape' && !element('taskbarView').hidden) {
            showTaskbar(false);
            element('taskbar').focus();
        } else if (event.code === 'Space' && event.target === document.body) toggle();
        else return;
        event.preventDefault();
    });
    await change({});
}

start().catch(showError);
