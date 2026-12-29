'use strict';

const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } = require('node:fs');
const { basename, join, resolve } = require('node:path');
const { parseArgs } = require('node:util');

const { values } = parseArgs({
    options: {
        electron: { type: 'string' },
        passes: { type: 'string', default: '1' },
        scale: { type: 'string', default: '1' },
        app: { type: 'string', default: join(__dirname, 'main.cjs') },
        output: { type: 'string', default: `run-${Date.now()}.json` },
    },
});
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Requires Windows x64.');
const scale = Number(values.scale);
const passes = Number(values.passes);
if (!Number.isSafeInteger(passes) || passes < 1 || passes > 30) throw new Error('Expected 1 to 30 passes.');
if (!Number.isFinite(scale) || scale <= 0) throw new Error('Expected a positive --scale.');
if (basename(values.output) !== values.output || !values.output.endsWith('.json')) {
    throw new Error('Expected a JSON filename for --output.');
}

const directory = join(__dirname, '..', '..', 'artifacts', 'benchmark');
const output = join(directory, values.output);
mkdirSync(directory, { recursive: true });
const profile = mkdtempDisposableSync(join(directory, 'profile-'));
const env = {
    ...process.env,
    BENCHMARK_KOFFI: require.resolve('koffi'),
    BENCHMARK_PASSES: String(passes),
    BENCHMARK_OUTPUT: join(profile.path, 'report.json'),
    BENCHMARK_PROFILE: profile.path,
};
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(
    resolve(values.electron ?? require('electron')),
    [resolve(values.app), `--force-device-scale-factor=${scale}`, '--js-flags=--expose-gc'],
    {
        env,
        stdio: 'inherit',
        windowsHide: true,
        timeout: 120000 + passes * 15000,
    },
);
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Electron exited with status ${result.status}.`);
const data = JSON.parse(readFileSync(env.BENCHMARK_OUTPUT, 'utf8'));
writeFileSync(output, JSON.stringify(data, null, 2));
try {
    profile.remove();
} catch (error) {
    console.warn('Could not remove temporary profile:', error.message);
}
const reports = data.reports ?? [data];
console.table(
    reports.map(({ electron, displayScale, windowDpi, updates, resources }) => ({
        electron,
        displayScale,
        windowDpi,
        'PNG µs': updates.png.medianUs,
        'RGBA µs': updates.rgba.medianUs,
        'BGRA µs': updates.bgra.medianUs,
        'GDI start/active/end': [resources.before.gdi, resources.twoWindows.gdi, resources.settled.gdi].join('/'),
        'Final RSS MiB': (resources.settled.rssBytes / 1048576).toFixed(1),
    })),
);
console.log(output);
