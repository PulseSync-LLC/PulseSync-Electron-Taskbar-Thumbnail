import { createPackageWithOptions } from '@electron/asar';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { values } = parseArgs({
    options: { archive: { type: 'string' }, electron: { type: 'string' }, desktop: { type: 'boolean' } },
});
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Requires Windows x64.');
if (!values.archive) throw new Error('Supply --archive=path/to/candidate.tgz');
const electron = values.electron ? resolve(values.electron) : require('electron');
const version = readFileSync(join(electron, '..', 'version'), 'utf8').trim();
const name = '@pulsesync/electron-taskbar-thumbnail';
const temp = mkdtempDisposableSync(join(tmpdir(), 'thumbnail-test-'));
try {
    const staging = join(temp.path, 'app');
    const profile = join(temp.path, 'profile');
    mkdirSync(staging);
    mkdirSync(profile);
    const candidate = join(temp.path, 'candidate.tgz');
    copyFileSync(resolve(values.archive), candidate);
    const integrity = 'sha512-' + createHash('sha512').update(readFileSync(candidate)).digest('base64');
    const manifest = { name: 'thumbnail-consumer', version: '0.0.0', private: true, main: 'main.cjs' };
    writeFileSync(join(staging, 'package.json'), JSON.stringify(manifest));
    // Use a fixed command and path outside the source tree. No workspace imports or install scripts.
    const options = { cwd: staging, windowsHide: true, stdio: 'inherit' };
    execSync('npm install --offline --ignore-scripts --no-audit --no-fund --package-lock ../candidate.tgz', options);
    const lock = JSON.parse(readFileSync(join(staging, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/' + name].integrity, integrity);
    const imports = `
        import assert from 'node:assert/strict';
        import { createRequire } from 'node:module';
        import { TaskbarThumbnail, setThumbnail, isSupported } from '${name}';
        const pkg = createRequire(import.meta.url)('${name}');
        assert.equal(pkg.TaskbarThumbnail, TaskbarThumbnail);
        assert.equal(pkg.setThumbnail, setThumbnail);
        assert.equal(isSupported(), false);
    `;
    execFileSync(process.execPath, ['--input-type=module', '--eval', imports], options);

    copyFileSync(join(import.meta.dirname, 'electron.cjs'), join(staging, 'main.cjs'));
    const archive = join(temp.path, 'app.asar');
    await createPackageWithOptions(staging, archive, { unpack: '**/*.node' });
    const binary = join('node_modules', name, 'prebuilds/win32-x64/taskbar_thumbnail.node');
    assert.deepEqual(readFileSync(join(archive + '.unpacked', binary)), readFileSync(join(staging, binary)));
    const report = join(temp.path, 'result.json');
    const env = { ...process.env, THUMBNAIL_TEST_PROFILE: profile, THUMBNAIL_TEST_REPORT: report };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_PATH;
    if (values.desktop) env.THUMBNAIL_TEST_KOFFI = require.resolve('koffi');
    else delete env.THUMBNAIL_TEST_KOFFI;
    execFileSync(electron, [archive, '--force-device-scale-factor=1'], {
        ...options,
        cwd: temp.path,
        timeout: 60000,
        env,
    });
    // An Electron process that exits cleanly before the assertions ran must fail CI.
    const result = JSON.parse(readFileSync(report, 'utf8'));
    assert.equal(result.electron, version);
    assert.equal(result.desktop, Boolean(values.desktop));
    console.log('Verified npm archive in ASAR', result);
} finally {
    temp.remove();
}
