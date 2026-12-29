'use strict';

const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');

if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Building the native addon requires Windows x64 and the MSVC Rust toolchain.');
}

const target = 'x86_64-pc-windows-msvc';
const cwd = join(__dirname, '..', 'native');
const out = join(__dirname, '..', 'prebuilds', 'win32-x64');
// Rust panic locations can embed the build machine's username in the distributed DLL.
// Merge these flags with the static CRT setting in native/.cargo/config.toml.
const cargoHome = resolve(cwd, process.env.CARGO_HOME || join(homedir(), '.cargo'));
const remap = [`--remap-path-prefix=${cwd}=/native`, `--remap-path-prefix=${cargoHome}=/cargo`];
const config = `target.${target}.rustflags=${JSON.stringify(remap)}`;
const args = ['build', '--locked', '--release', '--target', target, '--target-dir', 'target', '--config', config];
execFileSync('cargo', args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true,
});
mkdirSync(out, { recursive: true });
copyFileSync(join(cwd, 'target', target, 'release', 'taskbar_thumbnail.dll'), join(out, 'taskbar_thumbnail.node'));
