interface Binding {
    registerTab(tab: Buffer, main: Buffer): void;
    unregisterTab(tab: Buffer): void;
    taskbarButtonCreatedMessage(): number;
    enable(handle: Buffer): void;
    invalidate(handle: Buffer): void;
    setRaw(handle: Buffer, pixels: Buffer, width: number, height: number, rgba: boolean): void;
    clear(handle: Buffer): void;
    release(handle: Buffer): void;
}

let binding: Binding | undefined;

const failures = {
    UNSUPPORTED_PLATFORM: 'Taskbar thumbnails require Windows.',
    UNSUPPORTED_ARCHITECTURE: 'Taskbar thumbnails require an x64 process.',
    NOT_ELECTRON_MAIN: 'Taskbar thumbnails require the Electron main process.',
    NATIVE_BINDING_UNAVAILABLE:
        'Cannot load taskbar_thumbnail.node. Check that the addon is included and unpacked from ASAR.',
} as const;

export type SupportInfo = {
    readonly platform: NodeJS.Platform;
    readonly arch: NodeJS.Architecture;
    readonly message: string;
} & (
    | { readonly supported: true; readonly reason: null }
    | { readonly supported: false; readonly reason: keyof typeof failures }
);

function unsupportedEnvironment() {
    if (process.platform !== 'win32') return 'UNSUPPORTED_PLATFORM';
    if (process.arch !== 'x64') return 'UNSUPPORTED_ARCHITECTURE';
    if (process.type !== 'browser') return 'NOT_ELECTRON_MAIN';
    return null;
}

function loadBinding(): Binding {
    try {
        return (binding ??= require('../prebuilds/win32-x64/taskbar_thumbnail.node') as Binding);
    } catch (cause) {
        throw new Error(failures.NATIVE_BINDING_UNAVAILABLE, { cause });
    }
}

export function getBinding(): Binding {
    const reason = unsupportedEnvironment();
    if (reason) throw new Error(failures[reason]);
    return loadBinding();
}

/** Check the runtime and addon without creating a window or registering a tab. */
export function getSupportInfo(): SupportInfo {
    const { platform, arch } = process;
    const reason = unsupportedEnvironment();
    if (reason) return { platform, arch, supported: false, reason, message: failures[reason] };
    try {
        loadBinding();
        return { platform, arch, supported: true, reason: null, message: 'Windows taskbar thumbnails are supported.' };
    } catch {
        return {
            platform,
            arch,
            supported: false,
            reason: 'NATIVE_BINDING_UNAVAILABLE',
            message: failures.NATIVE_BINDING_UNAVAILABLE,
        };
    }
}

/** Whether the current Electron process can load the Windows addon. */
export function isSupported(): boolean {
    return getSupportInfo().supported;
}
