# @pulsesync/electron-taskbar-thumbnail

[![npm](https://img.shields.io/npm/v/@pulsesync/electron-taskbar-thumbnail)](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail)
[![Windows package](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/actions/workflows/ci.yml)

Show a custom picture when someone hovers over an Electron window on the Windows
taskbar. Supply an image file, PNG/JPEG bytes, an Electron `NativeImage`, or a
raw RGBA/BGRA buffer. Each window can have its own preview.

Requires the **main process of Electron 38 or later on Windows x64**. The npm
package includes the compiled Node-API addon. Your app supplies Electron.
You can import the module on other platforms and check `isSupported()` before
creating a thumbnail.

## Install

```sh
npm install @pulsesync/electron-taskbar-thumbnail
```

For a local build, [pack the source](#build-from-source) and install the
resulting archive with `npm install /path/to/package.tgz`.

## Set a picture

Use the main process. The package supports both CommonJS and named ESM imports.

```js
const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { isSupported, setThumbnail } = require('@pulsesync/electron-taskbar-thumbnail');

app.whenReady().then(() => {
    const win = new BrowserWindow();
    if (isSupported()) {
        setThumbnail(win, join(app.getAppPath(), 'assets', 'cover.png'), {
            fit: 'contain',
            background: '#132339',
        });
    }
    win.loadFile('index.html');
});
```

Call `setThumbnail(win, anotherImage)` to replace the picture, or
`setThumbnail(win, null)` to restore the normal Windows preview and detach.
Closing the window releases its resources automatically.

| Input or option | Behavior |
| --- | --- |
| Path string | Reads a local file. Relative paths resolve from `process.cwd()`. |
| `Buffer` | Decodes PNG or JPEG with Electron. |
| `NativeImage` | Uses the existing image directly. |
| `fit: 'contain'` | Centers the complete image and keeps its aspect ratio. This is the default. |
| `fit: 'cover'` | Crops the center to fill the preview. |
| `fit: 'fill'` | Stretches to the requested dimensions. |
| `background` | Optional opaque `#RRGGBB` behind the image. Defaults to transparent. |

Image loading is synchronous. For a large file, read it asynchronously before
passing its bytes. The controller caches the rendered bitmap for repeated
requests at the same size.

## Choose where the picture appears

The default `'tab'` mode registers a hidden, frameless Electron `BaseWindow`
as a taskbar tab. The tab receives the custom bitmap. Alt+Tab can still show
the application window and Windows uses that window for full-size Peek.
The tab has no renderer. No screenshot or second image stream is required.

Use `'direct'` for compatibility with shells that do not support taskbar tabs
or when you want the bitmap attached to the application window itself.
Windows may then show that bitmap in Alt+Tab too. Applications that need
a custom live preview in this mode must handle the live preview request.

```js
const { TaskbarThumbnail } = require('@pulsesync/electron-taskbar-thumbnail');

const preview = new TaskbarThumbnail(win, { mode: 'tab', tabIcon: appIcon });
preview.on('error', console.error);
preview.setImage(cover);
preview.setThumbarButtons([{ icon: playIcon, click: play }]);
preview.setThumbnailToolTip('Play');

// Keep the picture and controls, and let Windows request a new size.
preview.setMode('direct');
```

For static images, `setThumbnail(win, cover, { mode: 'direct' })` also works.
Omitting `mode` on later calls keeps the current choice. The optional `tabIcon`
is a path or a `NativeImage` supplied when creating the controller.
Use the controller for buttons and tooltips so they follow the active target.
While a window is hidden, the controller queues updates until registration.
If registration keeps failing, the controller emits an error and puts the
controls on the system preview. Select `'direct'` explicitly to switch modes.

## Stream raw pixels

For generated graphics, create a controller and subscribe to `request`. Windows
chooses the maximum width and height in physical pixels. The first request
can arrive only when the preview is needed. The example uses Sharp as an
optional image producer in the application.

```js
import sharp from 'sharp';
import { TaskbarThumbnail } from '@pulsesync/electron-taskbar-thumbnail';

const thumbnail = new TaskbarThumbnail(win);
thumbnail.on('error', console.error);
thumbnail.on('request', async ({ width, height, signal }) => {
    const pixels = await sharp('cover.jpg')
        .resize(width, height)
        .toColourspace('srgb')
        .ensureAlpha()
        .raw()
        .toBuffer();

    if (!signal.aborted) thumbnail.setRaw(pixels, { width, height, format: 'rgba' });
});
```

For subsequent frames, call `setRaw` directly in the main process. For example,
`thumbnail.setRaw(bgra, { width, height, format: 'bgra' })`. The library leaves
timing and animation to your application.

- Use a `Buffer` or `Uint8Array` containing exactly `width × height × 4` bytes,
  top row first, with no row padding. Each dimension must be an integer from
  1 to 65,535 and the buffer must fit the 32-bit GDI byte limit.
- RGBA is the default. Rust swaps red and blue while copying into the Windows
  bitmap. BGRA is copied directly. The bitmap is reused while its size stays
  the same. Neither path encodes, decodes or resizes a raw frame.
- The controller retains the last buffer to answer Windows again. Keep its
  backing storage intact until you replace or clear it.
- Frames must fit the current maximum. A frame supplied before the first
  request is held until Windows supplies that limit. If a cached frame is too
  large, the controller asks your `request` listener for a replacement or
  reports a range error when there is no listener.
- A new request, a mode change, a composition change, a static image, removal of the last
  request listener, clearing or closing the window aborts the previous signal.
  Check it after asynchronous work to avoid stale frames.

## Controller lifecycle

Use one controller per `BrowserWindow`. The convenience function shares that
controller, so clearing with `setThumbnail(win, null)` also disposes a manually
created controller for that window.

| Member | Purpose |
| --- | --- |
| `mode`, `setMode(mode)` | Read or change the target (`'tab'` or `'direct'`) without recreating the application window. |
| `setThumbarButtons(buttons)` | Apply Electron buttons. Returns true if applied or queued. |
| `setThumbnailToolTip(text)` | Set the tooltip for the current thumbnail. |
| `setImage(image, options?)` | Display an image with optional `fit` and `background`. |
| `setRaw(pixels, { width, height, format? })` | Submit a packed frame. |
| `size` | Last requested maximum dimensions, or `null` before the first request or after clearing. |
| `on('request', listener)` | Enable previews and receive `{ width, height, signal }` on Windows requests. |
| `on('error', listener)` | Handle errors raised during window messages or by request listeners. Otherwise a process warning is emitted. |
| `off(event, listener)` | Remove a listener. |
| `refresh()` | Ask Windows to request fresh content when needed. Use sparingly. |
| `clear()` | Restore the system preview and release hooks. Reuse the controller with another update or `refresh()`. |
| `dispose()`, `disposed` | Detach permanently and inspect whether the controller has been disposed. |

Invalid inputs and synchronous native failures throw. `isSupported()` checks
the platform, process and addon loadability. It returns false in ordinary Node.js
and on unsupported platforms. It cannot predict Windows taskbar policy.

## Windows and packaging details

- The package uses [DWM iconic thumbnails](https://learn.microsoft.com/windows/win32/api/dwmapi/nf-dwmapi-dwmseticonicthumbnail).
  Windows controls when it requests and displays them. It may also use this
  representation in other window switchers. Do not rely on thumbnails to hide
  sensitive content. The library never calls `capturePage()`.
- The controller needs the `WM_DWMSENDICONICTHUMBNAIL` and
  `WM_DWMCOMPOSITIONCHANGED` message hooks on the selected target. It rejects
  an existing hook there. Tab mode also listens for `WM_SETTEXT` and
  `TaskbarButtonCreated` on the application window when those hooks are free.
  Avoid replacing these handlers while the controller is active.
- Keep this module external in the main-process bundler. Ship its
  `prebuilds/win32-x64/taskbar_thumbnail.node` alongside the JS package.
  If using ASAR, unpack the addon. For electron-builder, an explicit
  `asarUnpack` pattern is `**/@pulsesync/electron-taskbar-thumbnail/prebuilds/**/*.node`.

## Build from source

Use Windows x64, Node 24, Corepack, the MSVC C++ build tools, Windows SDK and
rustup. Yarn and the Rust toolchain are pinned in the repository.

```sh
corepack enable
yarn install --immutable
yarn check
yarn build
yarn example
```

The example in `examples/main.cjs` uses its own profile under `artifacts/`.
Hover over the demo on the taskbar to request a thumbnail. The canvas shows
a local preview even before Windows supplies the dimensions.

- Switch between **Taskbar only** and **Direct** while the demo runs.
  Compare the taskbar thumbnail, Alt+Tab and full-size Peek in each mode.
- **Waveform** draws raw RGBA or BGRA pixels at a target of 1–120 FPS. Pause
  with the play button or Space. Pause or select **Use system preview** to stop
  sending frames after closing the taskbar flyout.
- **Image** starts with a square sample. Open a PNG or JPEG with Ctrl+O,
  compare Contain, Cover and Fill, and choose a background color.
- **Use system preview** (Ctrl+0) restores the default thumbnail. Return to the
  current settings with **Use custom preview** or restart the waveform with Ctrl+R.
- **Windows size** is the last size requested by DWM. **Submitted FPS** counts
  successful updates by the demo. **Frame time** includes waveform drawing and
  submission. **Update time** measures a static image update from a decoded
  NativeImage. The display rate of the taskbar itself is unknown.

Run `yarn benchmark` after building for a Windows-only comparison of PNG, RGBA
and BGRA with two hidden Electron windows. The source checkout includes
[benchmark instructions and measurements](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/blob/main/docs/benchmark.md).

Run `npm pack` to rebuild and create a local archive. See
[the release checklist](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/blob/main/RELEASING.md)
for the GitHub Actions workflow and npm provenance.

## License

ISC © PulseSync. The package includes `LICENSE`, `NOTICE` for the original
PulseSync-mod code and `THIRD_PARTY_NOTICES.txt` for native dependencies.
