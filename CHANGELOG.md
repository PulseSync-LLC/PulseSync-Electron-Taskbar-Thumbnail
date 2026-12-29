# Changelog

## Unreleased

## [0.2.0](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail/v/0.2.0) · 2026-12-29

Existing integrations can upgrade without code changes. The default `tab` mode
keeps the application window in Alt+Tab and Peek.

### API and reliability

- Use `getSupportInfo()` to identify unsupported runtimes or a missing native addon.
- Read `thumbnail.state` or listen for `stateChange` to distinguish active, pending and failed tab registration.
- Change the tab icon with `setTabIcon()` while keeping the main window icon intact.
- Pass `mode` to `setImage()` to switch targets and replace the image together. Invalid images leave the current preview and pending request intact.
- Call `refresh()` after registration fails to retry and restore the toolbar. Clearing a preview now preserves controls installed by an abort handler.

### Demo and distribution

- Try the portable Windows x64 demo with five or seven buttons, custom tooltips and icons, PNG and JPEG drops, a `setRaw()` timing graph and resource counters.
- See both preview sources side by side in the Windows 11 recording and compare the two modes in the README.
- The Windows workflow checks the controller, raw frames and GDI bitmap, then tests the packed module in Electron 38.0.0 and 45.8.2.
- GitHub Actions verifies the public npm download before creating a GitHub Release with the unsigned demo and SHA-256 checksums.

## [0.1.1](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail/v/0.1.1) · 2026-12-29

- Added repository, issue tracker and documentation links to the npm package.
- Published through GitHub Actions with npm Trusted Publishing and provenance.
- Kept the public API and default preview mode from 0.1.0.

## [0.1.0](https://www.npmjs.com/package/@pulsesync/electron-taskbar-thumbnail/v/0.1.0) · 2026-12-29

- First public release for Electron 38+ on Windows x64, with a prebuilt Node-API addon.
- Set a static image from a path, PNG/JPEG bytes or a native image. Submit packed RGBA or BGRA frames for generated previews.
- Use the default taskbar tab to keep the application window in Alt+Tab and Peek, or choose direct mode.
- Route buttons and tooltips through a per-window controller and cancel obsolete rendering work with an abort signal.
