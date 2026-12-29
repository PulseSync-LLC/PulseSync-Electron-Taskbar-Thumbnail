'use strict';

const { nativeImage } = require('electron');
const { join } = require('node:path');

const sprite = nativeImage.createFromPath(join(__dirname, 'assets', 'toolbar.png'));
const icons = Array.from({ length: 9 }, (_, i) => sprite.crop({ x: i * 32, y: 0, width: 32, height: 32 }));

function toolbarButtons({ buttons, source, mode, fit, format, fps, playing, background }) {
    const wave = source === 'wave';
    const fits = ['contain', 'cover', 'fill'];
    function adjust(step) {
        return wave
            ? { fps: Math.max(1, Math.min(120, fps + step * 5)) }
            : { fit: fits[(fits.indexOf(fit) + step + fits.length) % fits.length] };
    }

    return [
        ['slower', 0, wave ? 'Decrease by 5 FPS' : 'Previous image fit', adjust(-1)],
        [
            'toggle',
            playing && wave ? 1 : 2,
            playing && wave ? 'Pause waveform' : 'Play waveform',
            {
                source: 'wave',
                playing: !wave || !playing,
            },
        ],
        ['faster', 3, wave ? 'Increase by 5 FPS' : 'Next image fit', adjust(1)],
        ['source', wave ? 4 : 5, wave ? 'Show image' : 'Show waveform', { source: wave ? 'image' : 'wave' }],
        ['refresh', 6, 'Refresh preview'],
        [
            'mode',
            7,
            mode === 'tab' ? 'Switch to Direct' : 'Switch to Taskbar only',
            {
                mode: mode === 'tab' ? 'direct' : 'tab',
            },
        ],
        [
            'format',
            8,
            wave ? 'Switch pixel format' : 'Invert background color',
            wave
                ? { format: format === 'rgba' ? 'bgra' : 'rgba' }
                : {
                      background:
                          '#' + (0xffffff ^ Number.parseInt(background.slice(1), 16)).toString(16).padStart(6, '0'),
                  },
        ],
    ]
        .slice(0, buttons)
        .map(([action, icon, tooltip, patch]) => ({
            action,
            icon,
            tooltip,
            patch,
            image: icons[icon],
        }));
}

module.exports = { toolbarButtons };
