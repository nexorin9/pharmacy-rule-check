const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pharmacyRuleCheck', {
  scan: (payload) => ipcRenderer.invoke('scan', payload),
  publish: (payload) => ipcRenderer.invoke('publish', payload),
  replay: (payload) => ipcRenderer.invoke('replay', payload),
  doctor: (payload) => ipcRenderer.invoke('doctor', payload),
  decision: (payload) => ipcRenderer.invoke('decision', payload),
});
