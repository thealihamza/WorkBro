const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wb', {
  call: (name, ...args) => ipcRenderer.invoke(name, ...args),
  onState: (fn) => ipcRenderer.on('state', (e, s) => fn(s)),
  onFocusStart: (fn) => ipcRenderer.on('focus-start', () => fn()),
  onOpenPanel: (fn) => ipcRenderer.on('open-panel', (e, name, detail) => fn(name, detail)),
  onClosePanel: (fn) => ipcRenderer.on('close-panel', () => fn()),
  onOpenFind: (fn) => ipcRenderer.on('open-find', () => fn()),
  onChat: (fn) => ipcRenderer.on('chat', (e, v) => fn(v)),
  onAsk: (fn) => ipcRenderer.on('chat-ask', (e, text) => fn(text)),
  onFocusAddress: (fn) => ipcRenderer.on('focus-address', () => fn())
});
