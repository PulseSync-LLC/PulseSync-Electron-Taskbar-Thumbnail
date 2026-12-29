# PulseSync Electron Taskbar Thumbnail

## Scope

- This repository owns `@pulsesync/electron-taskbar-thumbnail`, a standalone
  Electron main-process package. Keep it independent of PulseSync-mod, media
  players and application-specific animation or scheduling.
- Check the Git root, branch and working tree before editing. Preserve existing
  changes. Stay in this project unless a cross-project change was requested.
- Use Conventional Commits. Commit, push or publish only when requested.
  Use SSH for Git operations, with system OpenSSH and the Windows ssh-agent on Windows.
- Do not add, modify or expand tests without an explicit request. Run existing checks.
- Keep public docs and API comments in English. Reply to the user in their language.

## Ownership

- `src/index.ts` owns the public API, per-window lifecycle, DWM message hooks
  and asynchronous request cancellation. Never silently replace another hook.
  Validate images before switching targets. Account for reentrant state and
  abort listeners when changing modes, clearing controls or disposing.
- `src/tab.ts` owns the hidden frameless `BaseWindow`, shell registration,
  retry timing and toolbar routing. Keep `tab` as the default. Preserve native
  Alt+Tab and Peek on the owner. Report `fallback` without silently switching
  to `direct`. Keep `setTabIcon()` independent of the owner icon.
- `src/image.ts` handles image fitting and raw input validation. Keep raw RGBA
  and BGRA frames free of codec round trips and implicit resizing.
- `src/native.ts` loads the addon lazily. Keep `getSupportInfo()` and
  `isSupported()` consistent. Imports must be safe outside Electron and on
  unsupported platforms.
- `native/src/` owns the Rust Node-API bridge and the GDI bitmap cache.
  Validate sizes before pointer access, document unsafe blocks and never hold
  cache borrows across reentrant Windows calls. Release native resources on close.
- `scripts/build-native.cjs` builds the prebuilt Windows x64 addon.
  Edit sources only. Keep `dist/`, `prebuilds/`, `artifacts/` and `native/target/`
  out of Git. The npm file allowlist includes the compiled addon.
- `examples/` owns the interactive demo, toolbar actions, file drops and
  performance counters. Keep the renderer sandboxed and validate IPC senders
  and image inputs. Use the bundled PulseSync icon and Nunito font. Keep raw
  desktop captures and local profiles under `artifacts/`. Review anything
  copied to `docs/assets/` for unrelated windows, taskbar icons and user data.

## Development

- Use Node 24 and Corepack with Yarn 4.18.1 in node-modules mode.
  Run `yarn install --immutable` from the repository root.
- Use rustup with the pinned `native/rust-toolchain.toml`, MSVC and Windows SDK.
  Run Cargo from `native/` to pick up the toolchain and static CRT settings.
- `yarn format` formats JS and TypeScript. `yarn check` runs TypeScript, Oxlint,
  Oxfmt, rustfmt, Cargo check and Clippy. `yarn build` emits JS, declarations
  and the release addon. For JS-only work use `yarn build:js`.

## Verification

- Run `yarn check`, `yarn test`, `yarn test:native` and `yarn build` on
  Windows x64. Node tests simulate shell events. Rust tests inspect GDI pixels.
- For packaging changes inspect `npm pack --dry-run --foreground-scripts`.
  After building, pack one candidate and reuse it for all archive checks.
  Use the minimum Electron version from `peerDependencies` and the pinned
  version from `devDependencies`. For the commands below, set `$minimumElectron`
  to the minimum version's executable. See [RELEASING.md](RELEASING.md) for setup.

```powershell
$out = New-Item -ItemType Directory -Path "artifacts/release/$(Get-Date -Format yyyyMMdd-HHmmss)" -ErrorAction Stop
$filename = npm pack --ignore-scripts --silent --pack-destination $out.FullName
if ($LASTEXITCODE) { throw 'npm pack failed' }
$archive = Join-Path $out.FullName $filename
yarn test:electron "--archive=$archive"
yarn test:electron "--archive=$archive" "--electron=$minimumElectron"
yarn demo:portable "--archive=$archive"
```

- Add `--desktop` to both Electron checks on an interactive Windows desktop.
  They send size requests to real windows. Report these separately from visual
  checks of the Explorer flyout, Alt+Tab and Peek.
- `yarn example` runs the source demo with a local profile. Check both modes,
  button counts, icon, tooltip, image drops and system preview when affected.
  The portable EXE under `artifacts/portable/` must work outside the checkout.
  Close test instances after checks. Never start another PulseSync project
  to validate this library. See [docs/benchmark.md](docs/benchmark.md) for
  repeatable measurements.

## Releases

- Follow [RELEASING.md](RELEASING.md). Keep the npm version, Rust manifest
  and the local crate entry in `native/Cargo.lock` in sync. Preview the changelog
  with `node scripts/release.mjs`, review the versioned entry in `CHANGELOG.md`
  and inspect `node scripts/release.mjs --notes` before tagging.
- For an authorized release, wait for the Windows workflow on `main` to pass,
  then push a signed `vX.Y.Z` tag on that exact commit. Use `publish.yml` and
  npm Trusted Publishing. Keep publication credentials out of local builds.
- Verify the registry version, integrity and provenance, then check the GitHub
  Release, portable EXE and `SHA256SUMS`. If a later job fails, inspect the
  registry and retry only the failed jobs. Published versions are immutable.
