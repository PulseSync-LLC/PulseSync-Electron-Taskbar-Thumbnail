![Windows 11 shows two previews above the PulseSync icon. The landscape on the left uses setImage() and the moving waveform on the right uses setRaw().](docs/assets/preview.gif)

# @pulsesync/electron-taskbar-thumbnail

[![npm](https://img.shields.io/npm/v/@pulsesync/electron-taskbar-thumbnail?labelColor=111111&color=333333)](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail)
[![Windows package](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/actions/workflows/ci.yml)
[![View download statistics on npm](https://img.shields.io/badge/downloads-npm_stats-333333?labelColor=111111)](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail)
[![Unpacked size](https://img.shields.io/npm/unpacked-size/@pulsesync/electron-taskbar-thumbnail?labelColor=111111&color=333333)](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail?activeTab=code)
[![Electron 38+](https://img.shields.io/badge/Electron-38%2B-333333?labelColor=111111)](#compatibility)
[![License ISC](https://img.shields.io/badge/license-ISC-333333?labelColor=111111)](LICENSE)

Show a custom preview when someone hovers over your app on the Windows taskbar.
By default, **Alt+Tab and Peek keep showing the app window**. Each window can
have its own image, tooltip and buttons.

Use a file, PNG/JPEG bytes or an Electron `NativeImage` for a picture. For live
graphics, send RGBA or BGRA frames directly from the main process.
The package ships a compiled Windows x64 addon. End users need no Rust toolchain.

[Quick start](#set-a-picture) · [Preview modes](#choose-where-the-picture-appears) ·
[Raw pixels](#stream-raw-pixels) · [Diagnostics](#diagnose-a-missing-preview) · [Demo](#interactive-demo) ·
[Changelog](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/blob/main/CHANGELOG.md)

## Install

```sh
npm install @pulsesync/electron-taskbar-thumbnail
```

Use the **Electron main process on Windows x64**. Your application supplies Electron 38 or later.

## Set a picture

Put a cover in `assets/cover.png` next to your app's `index.html`. This example
uses CommonJS. Named ESM imports work too.

```js
const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { isSupported, setThumbnail } = require('@pulsesync/electron-taskbar-thumbnail');

app.whenReady().then(() => {
    const win = new BrowserWindow();
    if (isSupported()) {
        setThumbnail(win, join(app.getAppPath(), 'assets', 'cover.png'), {
            fit: 'contain',
            background: '#111111',
        });
    }
    win.loadFile('index.html');
});
```

Call `setThumbnail(win, anotherImage)` to replace the picture, or
`setThumbnail(win, null)` to restore the normal Windows preview and detach.
Closing the window releases its resources automatically. When changing the mode
and image together, the controller validates the options and decodes the image
before switching targets. An invalid image leaves the previous preview in place.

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

![Comparison of tab and direct modes. Both show a custom taskbar preview. Tab keeps the app window in Alt+Tab and Peek. Direct can also show the preview in Alt+Tab and leaves custom Peek to the app.](docs/assets/modes.png)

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
preview.on('stateChange', ({ state, mode }) => console.log(mode, state));
preview.setImage(cover);
preview.setThumbarButtons([{ icon: playIcon, click: play }]);
preview.setThumbnailToolTip('Play');
preview.setTabIcon(playingIcon);

// Keep the picture and controls, and let Windows request a new size.
preview.setMode('direct');
```

For static images, `setThumbnail(win, cover, { mode: 'direct' })` also works.
Omitting `mode` on later calls keeps the current choice. The optional `tabIcon`
is a path or a `NativeImage` supplied when creating the controller. To change it
later, call `setTabIcon()`. In direct mode the controller saves it for the next
tab. The application window keeps its own icon.
Use the controller for buttons and tooltips so they follow the active target.
While a window is hidden, the controller queues updates until registration.
If registration keeps failing, the controller emits an error and puts the
controls on the system preview. Call `refresh()` to retry registration, or
select `'direct'` explicitly to switch modes.

## Diagnose a missing preview

`isSupported()` gives a quick boolean. Use `getSupportInfo()` for an explanation
when the runtime or native addon is unavailable. Neither function creates a window.

```js
const { getSupportInfo } = require('@pulsesync/electron-taskbar-thumbnail');

const info = getSupportInfo();
if (!info.supported) {
    console.warn(info.platform, info.arch, info.reason, info.message);
}
```

| Reason | What to check |
| --- | --- |
| `UNSUPPORTED_PLATFORM` | Run on Windows. |
| `UNSUPPORTED_ARCHITECTURE` | Use an x64 Electron process. |
| `NOT_ELECTRON_MAIN` | Create the controller in Electron's main process. |
| `NATIVE_BINDING_UNAVAILABLE` | Check the packaged addon and [ASAR settings](#packaging-and-window-hooks). |

When supported, `reason` is `null`. Windows can still delay or reject tab
registration. Read `preview.state` for the current status. The `stateChange`
event reports changes to the status or requested mode. Subscribing to it alone
does not activate the thumbnail.

| State | Meaning |
| --- | --- |
| `inactive` | The controller is new or has been cleared. |
| `registering` | The tab is waiting for its owner to appear or for Windows to accept registration. |
| `active` | The tab is registered or direct mode is enabled. Windows may still be waiting for a hover. |
| `fallback` | Registration attempts ran out. Controls use the system preview while `mode` stays `'tab'`. |
| `disposed` | The controller has detached permanently. |

Offer a retry action that calls `preview.refresh()` after the shell recovers.
Repeated refreshes during a pending retry do not restart its backoff.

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
| `state`, `on('stateChange', listener)` | Inspect the current status or observe `{ state, mode }` changes. |
| `setTabIcon(icon)` | Change the taskbar tab icon using a path or a `NativeImage`. |
| `setThumbarButtons(buttons)` | Apply Electron buttons. Returns true if applied or queued. |
| `setThumbnailToolTip(text)` | Set the tooltip for the current thumbnail. |
| `setImage(image, options?)` | Display an image with optional `fit`, `background` and `mode`. |
| `setRaw(pixels, { width, height, format? })` | Submit a packed frame. |
| `size` | Last requested maximum dimensions, or `null` before the first request or after clearing. |
| `on('request', listener)` | Enable previews and receive `{ width, height, signal }` on Windows requests. |
| `on('error', listener)` | Handle errors raised during window messages or by request listeners. Otherwise a process warning is emitted. |
| `off(event, listener)` | Remove a listener. |
| `refresh()` | Retry a failed registration or ask Windows to request fresh content. Use sparingly. |
| `clear()` | Restore the system preview and release hooks. Reuse the controller with another update or `refresh()`. |
| `dispose()`, `disposed` | Detach permanently and inspect whether the controller has been disposed. |

Invalid inputs and synchronous native failures throw. `isSupported()` checks
the platform, process and addon loadability. It returns false in ordinary Node.js
and on unsupported platforms. It cannot predict Windows taskbar policy.

## Windows and packaging details

### Compatibility

| Environment | Support |
| --- | --- |
| Windows x64, Electron main process | Both modes. The Windows workflow checks Electron 38.0.0 and the version pinned in `devDependencies`. |
| Windows with an interactive desktop | Check taskbar appearance, Alt+Tab and Peek here. The shell decides which previews it displays. |
| Windows ARM64 or x86 processes, macOS and Linux | No native binary for these targets. Guard setup with `isSupported()`. |
| Plain Node.js or Electron renderer | No thumbnail controller. Import the package in the main process for window operations. |

### Packaging and window hooks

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

## Interactive demo

![The PulseSync demo shows a mountain landscape cropped with Cover in Taskbar only mode.](docs/assets/example.png)

The banner is a Windows 11 recording of two taskbar tabs side by side. The
left tab uses `setImage()` and the right tab streams `setRaw()` frames.
The interactive demo lets you switch between these sources in one window.

Run `yarn example` from a [source checkout](#build-from-source), or download
the portable x64 executable from a [GitHub release](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/releases)
that includes it. Hover over the app on the taskbar to request a thumbnail.
The canvas shows a local preview even before Windows supplies the dimensions.
The source build uses a profile under `artifacts/`. The portable build uses
its own Electron user data directory.

- **Taskbar only / Direct** switches the target while the demo runs. Check the
  taskbar, Alt+Tab and full-size Peek after each change.
- **Waveform** draws raw RGBA or BGRA pixels at a target of 1–120 FPS. Press
  Space to pause. Closing the taskbar flyout alone does not stop the demo timer.
- **Image** opens a sample landscape. Press Ctrl+O or drop one PNG or JPEG
  anywhere in the window. The demo accepts files up to 16 MiB and 16 megapixels,
  with each side at most 8,192 pixels. Compare Contain, Cover and Fill.
- **Use system preview** (Ctrl+0) restores the default thumbnail. Return to the
  current settings with **Use custom preview** or restart the waveform with Ctrl+R.

**Windows size** is the last size DWM requested. **Submitted FPS** counts
successful submissions. Windows controls how many frames reach the screen.

### Taskbar controls

![The demo shows a registered taskbar tab, seven buttons, artwork as the tab icon, a custom tooltip and a graph of setRaw timings.](docs/assets/taskbar.png)

Open **Taskbar** to try five or seven buttons, or turn the toolbar off.
The buttons in the demo and the Windows flyout use the same actions. Choose
the PulseSync icon or the current artwork, edit the tooltip and retry a failed
registration. Press Escape to return to the preview.

The graph shows the last 120 calls to `setRaw()` in the main process. The
mean and peak exclude waveform drawing. The other counters show GDI objects
and resident memory for that process. These are local measurements.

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

### Automated checks

Run `yarn test` for controller and frame contracts. The suite simulates the shell,
including failed tab registration and Explorer recreating its taskbar button.
Run `yarn test:native` on Windows x64 to inspect the pixels in a real GDI bitmap.

After `yarn build`, check the packed module in a temporary Electron application
from PowerShell. The runner installs the archive offline, verifies the digest,
then exercises the ASAR with the addon unpacked.

```powershell
$archive = npm pack --ignore-scripts --silent
yarn test:electron "--archive=$archive"
```

To package the demo from the same archive, run
`yarn demo:portable "--archive=$archive"`. The unsigned Windows x64 executable
is written to `artifacts/portable/`. The script never publishes a release.

Pass `--electron=path/to/electron.exe` to choose another runtime. On an interactive
Windows desktop, add `--desktop` to send size requests to real hidden windows and
exercise both DWM targets. The default CI run does not depend on Explorer.
Use the demo to confirm how the shell displays the result.

Run `yarn benchmark` after building for a Windows-only comparison of PNG, RGBA
and BGRA with two hidden Electron windows. The source checkout includes
[benchmark instructions and measurements](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/blob/main/docs/benchmark.md).

Run `npm pack` to rebuild and create a local archive. See
[the release checklist](https://github.com/PulseSync-LLC/PulseSync-Electron-Taskbar-Thumbnail/blob/main/RELEASING.md)
for the GitHub Actions workflow and npm provenance.

## License

ISC © PulseSync. The package includes `LICENSE`, `NOTICE` for the original
PulseSync-mod code and `THIRD_PARTY_NOTICES.txt` for native dependencies.
The demo bundles Nunito under the [SIL Open Font License](examples/assets/OFL.txt).
