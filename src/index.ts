import { EventEmitter } from 'node:events';
import type { BrowserWindow, NativeImage, ThumbarButton } from 'electron';
import { decodeImage, imageRenderer, rawFrame } from './image';
import type { Frame, ImageOptions, RawOptions, ThumbnailImage, ThumbnailSize } from './image';
import { getBinding } from './native';
import { TaskbarTab } from './tab';

export { getSupportInfo, isSupported } from './native';
export type { SupportInfo } from './native';
export type { ImageOptions, RawOptions, ThumbnailImage, ThumbnailSize } from './image';

const WM_DWMCOMPOSITIONCHANGED = 0x031e;
const WM_DWMSENDICONICTHUMBNAIL = 0x0323;
const controllers = new WeakMap<BrowserWindow, TaskbarThumbnail>();

export type ThumbnailMode = 'tab' | 'direct';
export type ThumbnailState = 'inactive' | 'registering' | 'active' | 'fallback' | 'disposed';

export interface ThumbnailStateChange {
    readonly mode: ThumbnailMode;
    readonly state: ThumbnailState;
}

export interface ThumbnailOptions {
    /** A taskbar-only tab (default), or a custom DWM representation on the window itself. */
    mode?: ThumbnailMode;
    /** Optional icon for the hidden taskbar tab. */
    tabIcon?: NativeImage | string;
}

function validateMode(mode: ThumbnailMode): ThumbnailMode {
    if (mode !== 'tab' && mode !== 'direct') throw new TypeError('Expected thumbnail mode "tab" or "direct".');
    return mode;
}

export interface ThumbnailRequest extends ThumbnailSize {
    /** Aborted when superseded, detached, cleared or closed. */
    readonly signal: AbortSignal;
}

type Events = {
    request: [request: ThumbnailRequest];
    error: [error: Error];
    stateChange: [change: ThumbnailStateChange];
};
type Source = Frame | ((size: ThumbnailSize) => Frame);

/** Custom Windows taskbar preview for one Electron BrowserWindow. */
export class TaskbarThumbnail {
    readonly #native = getBinding();
    readonly #window: BrowserWindow;
    readonly #mainHandle: Buffer;
    #tabIcon: NativeImage | string | undefined;
    #handle: Buffer;
    #mode: ThumbnailMode;
    #lastChange: ThumbnailStateChange;
    #notifying = false;
    #tab: TaskbarTab | undefined;
    #buttons: ThumbarButton[] | undefined;
    #tooltip: string | undefined;
    #mainToolbar = false;
    readonly #events = new EventEmitter({ captureRejections: true });
    readonly #hooks = new Set<number>();
    #needsClear = false;
    #source: Source | undefined;
    #size: ThumbnailSize | null = null;
    #request: AbortController | undefined;
    #active = false;
    #disposed = false;

    constructor(window: BrowserWindow, { mode = 'tab', tabIcon }: ThumbnailOptions = {}) {
        if (window.isDestroyed()) throw new Error('Cannot attach a thumbnail to a destroyed window.');
        if (controllers.has(window)) throw new Error('This window already has a TaskbarThumbnail.');
        this.#window = window;
        this.#mode = validateMode(mode);
        this.#lastChange = { mode, state: 'inactive' };
        this.#tabIcon = tabIcon;
        this.#mainHandle = this.#handle = window.getNativeWindowHandle();
        this.#events.on('error', (error: Error) => {
            if (this.#events.listenerCount('error') === 1) process.emitWarning(error);
        });
        window.once('closed', this.#closed);
        controllers.set(window, this);
    }

    /** The most recent maximum size requested by Windows, in physical pixels. */
    get size(): ThumbnailSize | null {
        return this.#size;
    }

    get disposed(): boolean {
        return this.#disposed;
    }

    get mode(): ThumbnailMode {
        return this.#mode;
    }

    /** Actual target status. A failed tab registration leaves the requested mode unchanged. */
    get state(): ThumbnailState {
        if (this.#disposed) return 'disposed';
        if (!this.#active) return 'inactive';
        return this.#tab?.state ?? 'active';
    }

    #notifyState(): void {
        // A listener can clear, change modes or dispose. Finish the current
        // delivery before reporting the resulting state to all subscribers.
        if (this.#notifying) return;
        this.#notifying = true;
        try {
            while (this.#lastChange.state !== this.state || this.#lastChange.mode !== this.#mode) {
                this.#lastChange = Object.freeze({ state: this.state, mode: this.#mode });
                try {
                    this.#events.emit('stateChange', this.#lastChange);
                } catch (error) {
                    this.#report(error);
                }
            }
        } finally {
            this.#notifying = false;
            if (this.#disposed) {
                this.#events.removeAllListeners();
                // A request listener may still reject after the window has closed.
                this.#events.on('error', (error: Error) => process.emitWarning(error));
            }
        }
    }

    /** Update the hidden tab now or cache the icon for the next tab. Leaves the owner icon intact. */
    setTabIcon(icon: NativeImage | string): void {
        this.#assertOpen();
        const image = decodeImage(icon);
        this.#tab?.window.setIcon(image);
        this.#tabIcon = image;
    }

    /** Move the current image and toolbar to a new target. Windows renegotiates the size. */
    setMode(mode: ThumbnailMode): void {
        this.#assertOpen();
        if (validateMode(mode) === this.#mode) return;
        this.#switchMode(mode, this.#source);
    }

    #switchMode(mode: ThumbnailMode, source: Source | undefined): void {
        const previous = this.#mode;
        const previousSource = this.#source;
        const wasActive = this.#active;
        // Abort listeners can synchronously publish a new image. Run them only
        // after the target, its mode and its hooks agree again.
        const pending = this.#request;
        this.#request = undefined;
        try {
            if (wasActive) this.#reset();
            this.#mode = mode;
            try {
                if (wasActive || source) this.#activate(source);
            } catch (error) {
                this.#mode = previous;
                try {
                    if (wasActive) this.#activate(previousSource);
                } catch (rollback) {
                    throw new AggregateError([error, rollback], 'Could not switch or restore the thumbnail mode.');
                }
                throw error;
            }
        } finally {
            pending?.abort();
            this.#notifyState();
        }
    }

    /** Route Electron toolbar buttons to the visible thumbnail, including after a mode switch. */
    setThumbarButtons(buttons: ThumbarButton[]): boolean {
        this.#assertOpen();
        this.#activate();
        if (!this.#active) return false;
        this.#buttons = buttons.slice();
        const target = this.#tab ? this.#tab.toolbarTarget : this.#window;
        if (target === this.#window) this.#mainToolbar = true;
        return target ? target.setThumbarButtons(this.#buttons) : true;
    }

    setThumbnailToolTip(text: string): void {
        this.#assertOpen();
        this.#activate();
        if (!this.#active) return;
        this.#tooltip = text;
        const target = this.#tab ? this.#tab.toolbarTarget : this.#window;
        if (target === this.#window) this.#mainToolbar = true;
        target?.setThumbnailToolTip(text);
    }

    readonly #tabChanged = (): void => {
        try {
            this.#restoreToolbar();
        } finally {
            this.#notifyState();
        }
    };

    #restoreToolbar(): void {
        const target = this.#tab ? this.#tab.toolbarTarget : this.#window;
        if (!target || target.isDestroyed() || (!this.#buttons && this.#tooltip === undefined)) return;
        if (target === this.#window) this.#mainToolbar = true;
        else this.#clearToolbar();
        if (this.#buttons && !target.setThumbarButtons(this.#buttons)) {
            this.#report(new Error('Could not restore the thumbnail toolbar.'));
        }
        if (this.#tooltip !== undefined) target.setThumbnailToolTip(this.#tooltip);
    }

    /** Subscribing to request also enables custom thumbnails for a raw-only producer. */
    on<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): this {
        this.#assertOpen();
        this.#events.on(event, listener);
        try {
            if (event === 'request') this.#activate();
        } catch (error) {
            this.#events.off(event, listener);
            throw error;
        }
        return this;
    }

    off<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): this {
        this.#events.off(event, listener);
        if (event === 'request' && !this.#events.listenerCount('request')) this.#abortRequest();
        return this;
    }

    setImage(image: ThumbnailImage, options: ImageOptions & Pick<ThumbnailOptions, 'mode'> = {}): void {
        this.#assertOpen();
        // Validate and decode once before changing hooks or aborting the current producer.
        const mode = options.mode === undefined ? this.#mode : validateMode(options.mode);
        const source = imageRenderer(image, options);
        if (mode !== this.#mode) return this.#switchMode(mode, source);
        const pending = this.#request;
        this.#set(source);
        if (pending && pending === this.#request) this.#abortRequest();
    }

    /** Keep the supplied pixel storage alive for subsequent Windows requests. */
    setRaw(pixels: Uint8Array, options: RawOptions): void {
        this.#assertOpen();
        this.#set(rawFrame(pixels, options));
    }

    /** Retry a failed tab registration and ask Windows to request fresh content. */
    refresh(): void {
        this.#assertOpen();
        if (!this.#active) return this.#activate();
        this.#tab?.retry();
        if (this.#active) this.#native.invalidate(this.#handle);
    }

    /** Restore the system thumbnail. Listeners can be reused after refresh or another update. */
    clear(): void {
        this.#assertOpen();
        // A producer can install a new source or toolbar while handling abort.
        // Finish dropping the old controls before running that listener.
        const pending = this.#request;
        this.#request = undefined;
        try {
            this.#reset();
            this.#buttons = undefined;
            this.#tooltip = undefined;
        } finally {
            pending?.abort();
            this.#notifyState();
        }
    }

    /** Restore the system thumbnail and detach this instance permanently. */
    dispose(): void {
        if (!this.#disposed) this.#dispose(this.#window.isDestroyed());
    }

    #dispose(closed: boolean): void {
        if (this.#disposed) return;
        this.#disposed = true;
        try {
            this.#reset(closed);
        } catch (error) {
            // Keep ownership so a live window can retry incomplete cleanup.
            if (!closed) {
                this.#disposed = false;
                this.#notifyState();
                throw error;
            }
            this.#report(error);
        }
        controllers.delete(this.#window);
        this.#buttons = undefined;
        this.#tooltip = undefined;
        this.#window.removeListener('closed', this.#closed);
        this.#notifyState();
    }

    #assertOpen(): void {
        if (this.#disposed || this.#window.isDestroyed())
            throw new Error('This TaskbarThumbnail is no longer attached.');
    }

    #set(source: Source): void {
        if (!this.#active) return this.#activate(source);
        // A DWM call can reenter our hooks and change the source or close the window.
        const previous = this.#source;
        this.#source = source;
        try {
            if (this.#size) this.#present(source, this.#size);
        } catch (error) {
            if (this.#source === source) this.#source = previous;
            throw error;
        }
    }

    #present(source: Source, size: ThumbnailSize): void {
        const frame = typeof source === 'function' ? source(size) : source;
        if (frame.width > size.width || frame.height > size.height) {
            throw new RangeError(
                `The raw frame exceeds the Windows thumbnail limit of ${size.width} × ${size.height}.`,
            );
        }
        this.#native.setRaw(this.#handle, frame.pixels, frame.width, frame.height, frame.rgba);
    }

    #activate(source?: Source): void {
        if (this.#active) return;
        if (this.#hooks.size || this.#needsClear) this.#reset();
        this.#assertOpen();
        if (this.#mode === 'tab') {
            this.#tab = new TaskbarTab(this.#window, this.#tabIcon, this.#tabChanged, (error) => this.#report(error));
            this.#handle = this.#tab.window.getNativeWindowHandle();
        }
        const tab = this.#tab;
        const win = tab?.window ?? this.#window;
        try {
            for (const id of [WM_DWMSENDICONICTHUMBNAIL, WM_DWMCOMPOSITIONCHANGED]) {
                if (win.isWindowMessageHooked(id)) {
                    throw new Error(`Another handler owns Windows message 0x${id.toString(16)}.`);
                }
            }

            win.hookWindowMessage(WM_DWMSENDICONICTHUMBNAIL, this.#requested);
            this.#hooks.add(WM_DWMSENDICONICTHUMBNAIL);
            win.hookWindowMessage(WM_DWMCOMPOSITIONCHANGED, this.#compositionChanged);
            this.#hooks.add(WM_DWMCOMPOSITIONCHANGED);
            this.#source = source;
            this.#active = true;
            this.#needsClear = true;
            this.#native.enable(this.#handle);
            if (!this.#active || this.#tab !== tab) return;
            tab?.attach();
            if (!this.#active || this.#tab !== tab) return;
            this.#restoreToolbar();
            if (this.#active && this.#tab === tab) this.#native.invalidate(this.#handle);
        } catch (error) {
            // A reentrant native call may already have replaced this target.
            if (this.#tab !== tab || this.#disposed) throw error;
            try {
                this.#reset(win.isDestroyed());
            } catch (cleanupError) {
                throw new AggregateError([error, cleanupError], 'Failed to enable and restore the taskbar thumbnail.');
            }
            throw error;
        }
        this.#notifyState();
    }

    #abortRequest(): void {
        const pending = this.#request;
        this.#request = undefined;
        pending?.abort();
    }

    #reset(closed = false): void {
        this.#source = undefined;
        this.#size = null;
        this.#active = false;
        const errors = [];
        try {
            if (!closed) {
                try {
                    this.#clearToolbar();
                } catch (error) {
                    errors.push(error);
                }
            }
            if (this.#tab) {
                const tab = this.#tab;
                this.#tab = undefined;
                this.#hooks.clear();
                this.#needsClear = false;
                try {
                    this.#native.release(this.#handle);
                } finally {
                    this.#handle = this.#mainHandle;
                    tab.dispose();
                }
            } else if (closed) {
                this.#hooks.clear();
                this.#needsClear = false;
                this.#native.release(this.#handle);
            } else {
                for (const id of this.#hooks) {
                    try {
                        if (this.#window.isWindowMessageHooked(id)) this.#window.unhookWindowMessage(id);
                        this.#hooks.delete(id);
                    } catch (error) {
                        errors.push(error);
                    }
                }
                if (this.#needsClear) {
                    try {
                        this.#native.clear(this.#handle);
                        this.#needsClear = false;
                    } catch (error) {
                        errors.push(error);
                    }
                }
            }
        } finally {
            this.#abortRequest();
        }
        if (errors.length) throw new AggregateError(errors, 'Could not fully restore the system thumbnail.');
    }

    #clearToolbar(): void {
        if (!this.#mainToolbar) return;
        if (this.#buttons) this.#window.setThumbarButtons([]);
        if (this.#tooltip !== undefined) this.#window.setThumbnailToolTip('');
        this.#mainToolbar = false;
    }

    readonly #closed = (): void => this.#dispose(true);

    readonly #compositionChanged = (): void => {
        if (!this.#active) return;
        this.#size = null;
        this.#abortRequest();
        if (!this.#active || this.#window.isDestroyed()) return;
        try {
            this.#native.enable(this.#handle);
            if (this.#active) this.#native.invalidate(this.#handle);
        } catch (error) {
            this.#report(error);
        }
    };

    readonly #requested = (_wParam: Buffer, lParam: Buffer): void => {
        if (!this.#active) return;
        const width = lParam.readUInt16LE(2);
        const height = lParam.readUInt16LE(0);
        if (!width || !height) return;
        const size = Object.freeze({ width, height });
        this.#size = size;
        this.#abortRequest();
        if (this.#size !== size) return;
        const source = this.#source;
        const hasProducer = this.#events.listenerCount('request') > 0;
        const tooLarge = source && typeof source !== 'function' && (source.width > width || source.height > height);
        // Serve the cache synchronously. A producer can supply a replacement after the window message returns.
        if (source && !(tooLarge && hasProducer)) {
            try {
                this.#present(source, size);
            } catch (error) {
                this.#report(error);
            }
        }
        if (!hasProducer || this.#size !== size || !this.#events.listenerCount('request')) return;
        this.#request = new AbortController();
        const { signal } = this.#request;
        queueMicrotask(() => {
            if (signal.aborted) return;
            try {
                this.#events.emit('request', { width, height, signal });
            } catch (error) {
                this.#report(error);
            }
        });
    };

    #report(error: unknown): void {
        this.#events.emit('error', error instanceof Error ? error : new Error(String(error)));
    }
}

/** Set or replace a static thumbnail, or pass null to detach it. */
export function setThumbnail(
    window: BrowserWindow,
    image: ThumbnailImage | null,
    options?: ImageOptions & ThumbnailOptions,
): void {
    const current = controllers.get(window);
    if (image === null) {
        current?.dispose();
        return;
    }
    const thumbnail = current ?? new TaskbarThumbnail(window, options);
    try {
        thumbnail.setImage(image, options);
    } catch (error) {
        if (!current) thumbnail.dispose();
        throw error;
    }
}
