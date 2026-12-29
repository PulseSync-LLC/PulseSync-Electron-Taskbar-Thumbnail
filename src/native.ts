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

export function getBinding(): Binding {
    if (process.platform !== 'win32' || process.arch !== 'x64' || process.type !== 'browser') {
        throw new Error('Taskbar thumbnails require the Electron main process on Windows x64.');
    }

    try {
        return (binding ??= require('../prebuilds/win32-x64/taskbar_thumbnail.node') as Binding);
    } catch (cause) {
        throw new Error(
            'Cannot load taskbar_thumbnail.node. Check that the addon is included and unpacked from ASAR.',
            {
                cause,
            },
        );
    }
}

/** Whether the current Electron process can load the Windows addon. */
export function isSupported(): boolean {
    try {
        getBinding();
        return true;
    } catch {
        return false;
    }
}
