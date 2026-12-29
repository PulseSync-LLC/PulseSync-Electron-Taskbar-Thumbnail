'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('preview', {
    start: () => ipcRenderer.invoke('preview:start'),
    configure: (settings) => ipcRenderer.invoke('preview:configure', settings),
    openImage: () => ipcRenderer.invoke('preview:open'),
    onStats: (callback) => {
        ipcRenderer.on('preview:stats', (_, stats) => callback(stats));
    },
    onError: (callback) => {
        ipcRenderer.on('preview:error', (_, message) => callback(message));
    },
});
