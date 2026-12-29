import type { BaseWindow, BrowserWindow, NativeImage } from 'electron';
import { getBinding } from './native';

const WM_ACTIVATE = 0x0006;
const WM_SYSCOMMAND = 0x0112;
const WM_SETTEXT = 0x000c;
const SC_RESTORE = 0xf120;
const SC_MAXIMIZE = 0xf030;
const SC_MINIMIZE = 0xf020;

// A hidden shell tab has its own iconic bitmap. The application HWND remains a
// normal DWM source for Alt+Tab and Peek. No renderer or page capture is needed.
export class TaskbarTab {
    readonly window: BaseWindow;
    readonly #main: BrowserWindow;
    readonly #native = getBinding();
    readonly #created = this.#native.taskbarButtonCreatedMessage();
    readonly #onChange: () => void;
    readonly #report: (error: unknown) => void;
    readonly #ownedHooks = new Set<number>();
    #registered = false;
    #failed = false;
    #quitting = false;
    #disposed = false;
    #timer: NodeJS.Timeout | undefined;

    constructor(
        main: BrowserWindow,
        icon: NativeImage | string | undefined,
        onChange: () => void,
        report: (error: unknown) => void,
    ) {
        this.#main = main;
        this.#onChange = onChange;
        this.#report = report;
        const { BaseWindow } = require('electron') as typeof import('electron');
        this.window = new BaseWindow({
            show: false,
            title: main.getTitle(),
            ...(icon ? { icon } : {}),
            width: 320,
            height: 180,
            frame: false,
            thickFrame: false,
            resizable: false,
        });
    }

    get toolbarTarget(): BaseWindow | BrowserWindow | undefined {
        if (this.#registered) return this.window;
        return this.#failed ? this.#main : undefined;
    }

    get state(): 'registering' | 'active' | 'fallback' {
        if (this.#registered) return 'active';
        return this.#failed ? 'fallback' : 'registering';
    }

    retry(): void {
        // Repeated refreshes must not restart a pending backoff.
        if (this.#failed) this.#register(0);
    }

    attach(): void {
        const tab = this.window;
        const { app } = require('electron') as typeof import('electron');
        app.on('before-quit', this.#beforeQuit);
        tab.on('close', (event) => {
            if (this.#disposed) return;
            if (this.#quitting) {
                this.#unregister();
                return;
            }
            event.preventDefault();
            this.#defer(() => this.#main.close());
        });
        // Electron forwards window messages to its own window procedure too.
        // Never allow a shell restore command to expose the empty tab.
        tab.on('show', () => {
            if (!this.#disposed) tab.hide();
        });
        tab.hookWindowMessage(WM_ACTIVATE, (w) => {
            if (w.readUInt16LE(0) !== 0) this.#defer(this.#activate);
        });
        tab.hookWindowMessage(WM_SYSCOMMAND, (w) => {
            const command = w.readUInt16LE(0) & 0xfff0;
            if (command === SC_RESTORE) this.#defer(this.#activate);
            if (command === SC_MINIMIZE) this.#defer(() => this.#main.minimize());
            if (command === SC_MAXIMIZE) this.#defer(() => this.#main.maximize());
        });

        const main = this.#main;
        main.on('show', this.#show);
        main.on('hide', this.#hide);
        if (!main.isWindowMessageHooked(this.#created)) {
            main.hookWindowMessage(this.#created, this.#recreate);
            this.#ownedHooks.add(this.#created);
        }
        if (!main.isWindowMessageHooked(WM_SETTEXT)) {
            main.hookWindowMessage(WM_SETTEXT, () => this.#defer(() => tab.setTitle(main.getTitle())));
            this.#ownedHooks.add(WM_SETTEXT);
        }
        // The controller handles the initial toolbar setup and reports its
        // state only after DWM accepts the first invalidation.
        this.#register(0, true);
    }

    #defer(action: () => void): void {
        setImmediate(() => {
            if (!this.#disposed && !this.#main.isDestroyed()) action();
        });
    }

    readonly #activate = (): void => {
        if (this.#main.isMinimized()) this.#main.restore();
        this.#main.show();
        this.#main.focus();
    };

    readonly #show = (): void => this.#defer(() => this.#register(0));

    readonly #beforeQuit = (): void => {
        // A taskbar close belongs to the owner, but a close issued by Electron
        // while quitting must not veto application shutdown.
        this.#quitting = true;
        this.#defer(() => {
            this.#quitting = false;
        });
    };

    readonly #hide = (): void => {
        clearTimeout(this.#timer);
        this.#unregister();
        this.#notify();
    };

    readonly #recreate = (): void => {
        // The taskbar button can be recreated after Explorer restarts. Work
        // outside the message callback to avoid reentering the shell.
        this.#defer(() => {
            this.#unregister();
            this.#register(0);
        });
    };

    #register(attempt: number, initial = false): void {
        if (this.#disposed || this.#registered || this.#main.isDestroyed() || this.window.isDestroyed()) return;
        if (!this.#main.isVisible() && !this.#main.isMinimized()) return;
        clearTimeout(this.#timer);
        this.#failed = false;
        try {
            this.#native.registerTab(this.window.getNativeWindowHandle(), this.#main.getNativeWindowHandle());
            if (this.#disposed || this.window.isDestroyed()) return;
            this.#registered = true;
            if (this.#main.isDestroyed() || (!this.#main.isVisible() && !this.#main.isMinimized())) {
                this.#unregister();
                if (!initial) this.#notify();
                return;
            }
        } catch (error) {
            if (this.#disposed) return;
            // An already-visible window can be between ShowWindow and TaskbarButtonCreated.
            if (attempt < 4) {
                this.#timer = setTimeout(() => this.#register(attempt + 1), 75 * 2 ** attempt);
                if (!initial && attempt === 0) this.#notify();
                return;
            }
            // Keep playback controls usable on the system thumbnail without
            // silently enabling direct mode on the application's HWND.
            this.#failed = true;
            this.#notify();
            this.#report(error);
            return;
        }
        if (!initial) this.#notify();
    }

    #notify(): void {
        if (this.#disposed) return;
        try {
            this.#onChange();
        } catch (error) {
            this.#report(error);
        }
    }

    #unregister(): void {
        if (!this.#registered) return;
        this.#registered = false;
        if (this.window.isDestroyed()) return;
        try {
            this.#native.unregisterTab(this.window.getNativeWindowHandle());
        } catch (error) {
            if (!this.#main.isDestroyed()) this.#report(error);
        }
    }

    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        clearTimeout(this.#timer);
        const { app } = require('electron') as typeof import('electron');
        app.removeListener('before-quit', this.#beforeQuit);
        this.#main.removeListener('show', this.#show);
        this.#main.removeListener('hide', this.#hide);
        try {
            if (!this.#main.isDestroyed()) {
                for (const id of this.#ownedHooks) this.#main.unhookWindowMessage(id);
            }
        } finally {
            try {
                this.#unregister();
            } finally {
                if (!this.window.isDestroyed()) this.window.destroy();
            }
        }
    }
}
