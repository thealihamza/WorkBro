const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wb', {
  call: (name, ...args) => ipcRenderer.invoke(name, ...args),
  onState: (fn) => ipcRenderer.on('state', (e, s) => fn(s)),
  onFocusStart: (fn) => ipcRenderer.on('focus-start', () => fn()),
  onFocusAddress: (fn) => ipcRenderer.on('focus-address', () => fn())
});
