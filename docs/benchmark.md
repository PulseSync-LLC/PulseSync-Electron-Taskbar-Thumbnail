# Taskbar thumbnail performance on Windows

The benchmark uses 'direct' mode because it sends synthetic DWM requests to
hidden application windows. It measures the shared bitmap path. Verify shell
registration, toolbar interaction, Alt+Tab and Peek separately with visible windows.

Use raw buffers for a stream of generated frames. Pass the channel order that
the producer already supplies. For example, Sharp can supply RGBA directly.
BGRA saved a few more microseconds here, but the comparison excludes the cost
of converting an existing RGBA buffer. For a single picture, call `setImage`
once. The controller caches the rendered bitmap for repeated requests of the
same size.

## Reproduce

Run from the checkout with Node 24.22.1 on a Windows x64 desktop with DWM enabled.

```sh
yarn install --immutable
yarn build
yarn benchmark --output=local.json
yarn benchmark:pack
yarn benchmark --app=artifacts/benchmark/app.asar --scale=1.5 --output=scaled.json
yarn benchmark --app=artifacts/benchmark/app.asar --passes=30 --output=stability.json
```

- `--electron=path/to/electron.exe` selects another Windows x64 Electron.
  The default is the checkout's dev dependency.
- `--scale` sets Chromium's device scale factor. The default is 1. Check
  `windowDpi` in the report to see the actual Win32 window DPI.
- `--passes` runs 1–30 passes in one main process. Each pass creates its own
  pair of windows. A single pass produces a report, multiple passes produce a
  `reports` array.
- `--output` takes a JSON filename inside `artifacts/benchmark/`. Each run
  uses an isolated Chromium profile there and removes it after saving the
  report. Failed runs leave their profiles for diagnosis. Use unique filenames
  for comparisons.
- `yarn benchmark:pack` accepts an optional path to the package directory
  installed from an npm tarball. It stages the benchmark, manifest, compiled
  JS and prebuild, then creates `app.asar` with the addon in
  `app.asar.unpacked`. Repack after changing the benchmark or library.
  Koffi is supplied by the development checkout.

## What is measured

A worker sends `WM_DWMSENDICONICTHUMBNAIL` to a hidden Electron window.
This supplies a repeatable size without hovering over the taskbar. The real
window hook, public JS API, Rust addon, GDI bitmap and DWM call all run.
The benchmark verifies the active dimensions and reports controller errors.

Each pass precomputes 16 opaque 192 × 108 frames in all three formats. After
48 warm-up calls per format it rotates the order over three rounds of 400
updates per format. The clock surrounds each synchronous `setImage(png)` or
`setRaw` call. PNG decoding and fitting are included. Drawing, PNG encoding,
event-loop yields, scheduling and screen presentation are outside the timer.

The second phase alternates 128 × 72 and 192 × 108 requests for a static
image on one window while updating raw frames on another. Each pass makes
500 round trips, clears and reattaches the first controller, destroys the
second window with a live controller, clears the replacement and closes the
first window. It samples process-wide GDI counts, RSS, V8 heap usage and
external memory at each stage. The last sample follows an explicit GC and a
500 ms delay. These snapshots cannot isolate every Electron allocation or
capture the true peak.

## Measurements on 2026-12-28

Windows x64 10.0.26300, release addon, local package 0.1.0. The ASAR runs
used the library installed from an npm tarball. Each row is a separate
process. Times are **median / p95 in microseconds** across 1,200 updates
per format. GDI counts show the start, two active previews, after resizing
and after cleanup.

| Electron | Layout | Scale | PNG | RGBA | BGRA | GDI |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 38.2.2 | Dev | 1 | 380.2 / 500.5 | 211.1 / 296.5 | 190.5 / 255.9 | 18 / 21 / 21 / 19 |
| 38.2.2 | Dev | 1.5 | 420.4 / 622.6 | 230.8 / 498.7 | 224.9 / 487.1 | 18 / 21 / 21 / 19 |
| 38.2.2 | ASAR | 1 | 381.1 / 480.1 | 208.1 / 271.3 | 188.7 / 261.2 | 18 / 20 / 20 / 18 |
| 38.2.2 | ASAR | 1.5 | 362.7 / 492.6 | 201.6 / 332.1 | 183.5 / 240.0 | 18 / 21 / 21 / 19 |
| 45.8.2 | Dev | 1 | 346.6 / 566.2 | 202.2 / 350.5 | 187.7 / 292.1 | 20 / 22 / 23 / 21 |
| 45.8.2 | Dev | 1.5 | 330.7 / 435.7 | 203.8 / 351.8 | 186.4 / 314.8 | 21 / 23 / 23 / 21 |
| 45.8.2 | ASAR | 1 | 320.7 / 428.2 | 194.5 / 250.4 | 181.7 / 223.9 | 20 / 22 / 22 / 20 |
| 45.8.2 | ASAR | 1.5 | 316.7 / 400.4 | 195.1 / 244.6 | 182.7 / 229.0 | 20 / 22 / 22 / 20 |

## Repeated ASAR runs at scale 1

Each Electron version completed 30 passes in a single process. Together that
is 216,000 timed updates and 60,000 resize messages, excluding warm-up and
the extra work on the second window. Times below are the median of the 30
per-pass medians, in microseconds. Memory values are in MiB for the main
process. The runner retains all previous pass reports in JS.

| Electron | PNG | RGBA | BGRA | Highest RSS sample | RSS after GC, last 10 passes | JS heap after GC, first → last |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 38.2.2 | 371.45 | 204.90 | 193.45 | 146.75 | 100.07–102.25 | 3.32 → 3.55 |
| 45.8.2 | 339.00 | 203.35 | 191.10 | 156.15 | 104.93–106.42 | 3.77 → 4.02 |

A pair of previews added two GDI objects. Clearing the first, reattaching it,
closing the second and clearing the replacement changed the count by −1, +1,
−1 and −1 respectively. On 38 the process started at 18, gained one extra
object during the first resize series and settled at 19 after every pass.
On 45 it settled at 19 after the first pass and 21 after every subsequent
pass. The latter change happened between passes before attaching controllers.
The process counters do not identify the owner of the startup changes. There
was no continuing increase in GDI counts and no sustained RSS growth in the
last ten passes. Longer sessions and different workloads can behave differently.

## Scope and troubleshooting

An earlier runner intermittently exited on Electron 38 in ASAR during the
resize phase. It called `SendMessageW` synchronously from JS on the window
thread, re-entering the Electron hook on the same call stack. The current
runner sends each request from a worker and awaits its completion. The
library and native binary stayed the same. The failure did not recur in the
eight runs above, the two long series or ten additional cold starts of
Electron 38 in ASAR split evenly between scale 1 and 1.5.
The original cause is unconfirmed. Set `BENCHMARK_TRACE=1` for stage logs.

The demo reported about 60 and 120 submissions per second at those targets
on both Electron versions with a 192 × 108 request. Its frame time includes
the waveform drawing cost. The demo requests finer timer resolution during
playback above 30 FPS on supported Windows builds and releases it on stop.

Both physical displays reported 96 DPI. Chromium reported the requested
1 and 1.5 scale factors, while `GetDpiForWindow` stayed at 96. Larger
synthetic sizes of 240 × 135 and 320 × 180 were rejected by DWM on this host.
Use the dimensions Windows requests in a real app. Before release, inspect
the actual taskbar preview, color order, image fit and restore behavior on
hover, then move the window between monitors with different Windows DPI.
These runs measured submissions only. They cannot establish the visible
taskbar refresh rate.
