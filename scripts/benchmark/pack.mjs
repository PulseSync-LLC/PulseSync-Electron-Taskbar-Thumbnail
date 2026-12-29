import { createPackageWithOptions } from '@electron/asar';
import { cpSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const output = join(root, 'artifacts', 'benchmark');
mkdirSync(output, { recursive: true });
const temp = mkdtempDisposableSync(join(output, 'app-'));
const staging = temp.path;
const source = resolve(process.argv[2] ?? root);
const destination = join(staging, 'node_modules', '@pulsesync', 'electron-taskbar-thumbnail');
mkdirSync(destination, { recursive: true });
for (const entry of ['package.json', 'dist', 'prebuilds/win32-x64/taskbar_thumbnail.node']) {
    cpSync(join(source, entry), join(destination, entry), { recursive: true });
}
cpSync(join(import.meta.dirname, 'main.cjs'), join(staging, 'main.cjs'));
writeFileSync(join(staging, 'package.json'), JSON.stringify({ name: 'thumbnail-benchmark', main: 'main.cjs' }));
const archive = join(output, 'app.asar');
await createPackageWithOptions(staging, archive, { unpack: '**/*.node' });
temp.remove();
console.log(archive);
