'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('preview', {
    start: () => ipcRenderer.invoke('preview:start'),
    configure: (settings) => ipcRenderer.invoke('preview:configure', settings),
    openImage: () => ipcRenderer.invoke('preview:open'),
    refresh: () => ipcRenderer.invoke('preview:refresh'),
    action: (name) => ipcRenderer.invoke('preview:action', name),
    onChange: (callback) => {
        ipcRenderer.on('preview:change', (_, settings) => callback(settings));
    },
    onToolbar: (callback) => {
        ipcRenderer.on('preview:toolbar', (_, buttons) => callback(buttons));
    },
    onState: (callback) => {
        ipcRenderer.on('preview:state', (_, state) => callback(state));
    },
    onDrop: (callback) => {
        // Only accept a real OS drop in this isolated world. The page cannot submit a path.
        window.addEventListener('drop', async (event) => {
            if (!event.isTrusted) return;
            event.preventDefault();
            const files = event.dataTransfer?.files;
            try {
                if (files?.length !== 1) throw new Error('Drop one PNG or JPEG at a time.');
                const path = webUtils.getPathForFile(files[0]);
                callback(await ipcRenderer.invoke('preview:drop', path));
            } catch (error) {
                callback(null, error.message);
            }
        });
    },
    onStats: (callback) => {
        ipcRenderer.on('preview:stats', (_, stats) => callback(stats));
    },
    onError: (callback) => {
        ipcRenderer.on('preview:error', (_, message) => callback(message));
    },
});
