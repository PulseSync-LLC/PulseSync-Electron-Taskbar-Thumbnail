import { extractFile } from '@electron/asar';
import { build, Platform } from 'electron-builder';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempDisposableSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { values } = parseArgs({ options: { archive: { type: 'string' } } });
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Requires Windows x64.');
if (!values.archive) throw new Error('Supply --archive=path/to/candidate.tgz');

const root = resolve(import.meta.dirname, '..');
const library = require('../package.json');
const electronDist = dirname(require('electron'));
const electronVersion = readFileSync(join(electronDist, 'version'), 'utf8').trim();
assert.equal(electronVersion, library.devDependencies.electron);

const output = join(root, 'artifacts', 'portable');
const productName = 'PulseSync-Taskbar-Thumbnail';
const temp = mkdtempDisposableSync(join(tmpdir(), 'thumbnail-portable-'));
try {
    const app = join(temp.path, 'app');
    const modules = join(app, 'node_modules');
    const manifestPath = join(app, 'package.json');
    const manifest = {
        name: 'pulsesync-taskbar-thumbnail-demo',
        version: library.version,
        description: 'PulseSync Electron taskbar thumbnail demo',
        author: library.author,
        private: true,
        main: 'examples/main.cjs',
    };
    mkdirSync(app);
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const candidate = join(temp.path, 'candidate.tgz');
    cpSync(resolve(values.archive), candidate);
    const integrity = 'sha512-' + createHash('sha512').update(readFileSync(candidate)).digest('base64');
    execSync('npm install --offline --ignore-scripts --no-audit --no-fund --package-lock ../candidate.tgz', {
        cwd: app,
        stdio: 'inherit',
        windowsHide: true,
    });
    const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8'));
    const installed = lock.packages['node_modules/' + library.name];
    assert.equal(installed?.integrity, integrity, 'Expected the supplied npm archive.');
    assert.equal(installed.version, library.version);

    // Use the locked Windows runtime from Yarn without fetching Koffi or rebuilding native modules.
    const koffi = require('../node_modules/koffi/package.json');
    const nativeKoffi = '@koromix/koffi-win32-x64';
    for (const name of ['koffi', nativeKoffi]) {
        cpSync(join(root, 'node_modules', name), join(modules, name), { recursive: true });
    }
    manifest.dependencies = { [library.name]: library.version, koffi: koffi.version };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    cpSync(join(root, 'examples'), join(app, 'examples'), { recursive: true });

    const config = {
        appId: 'com.pulsesync.taskbar-thumbnail.demo',
        productName,
        electronDist,
        electronVersion,
        npmRebuild: false,
        asarUnpack: ['**/*.node'],
        directories: { output: join(temp.path, 'dist') },
        win: { icon: join(app, 'examples/assets/pulsesync.png'), signExecutable: false },
        portable: { artifactName: productName + '-${version}-${arch}.exe', useZip: true },
        afterPack({ appOutDir }) {
            // A custom Electron distribution keeps the stock app when copied by electron-builder.
            rmSync(join(appOutDir, 'resources', 'default_app.asar'), { force: true });
            const asar = join(appOutDir, 'resources', 'app.asar');
            for (const file of [
                `node_modules/${library.name}/prebuilds/win32-x64/taskbar_thumbnail.node`,
                `node_modules/${nativeKoffi}/win32_x64/koffi.node`,
            ]) {
                assert.deepEqual(readFileSync(join(asar + '.unpacked', file)), readFileSync(join(app, file)));
            }
            const entry = join('node_modules', library.name, 'dist/index.js');
            assert.deepEqual(extractFile(asar, entry), readFileSync(join(app, entry)));
        },
    };
    const artifacts = await build({
        projectDir: app,
        config,
        targets: Platform.WINDOWS.createTarget('portable'),
        publish: 'never',
    });
    const filename = `${productName}-${library.version}-x64.exe`;
    const executable = join(config.directories.output, filename);
    assert.ok(artifacts.includes(executable), 'Missing portable executable.');
    mkdirSync(output, { recursive: true });
    cpSync(executable, join(output, filename));
    console.log(join(output, filename));
} finally {
    temp.remove();
}
