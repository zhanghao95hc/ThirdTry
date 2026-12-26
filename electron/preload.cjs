const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('duelDesktop', Object.freeze({
  startServer: () => ipcRenderer.invoke('duel:start-server')
}));
