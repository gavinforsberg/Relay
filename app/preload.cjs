const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  checkForUpdates: () => ipcRenderer.send('relay-update'),
  platform: process.platform,
  readHistory: () => ipcRenderer.sendSync('relay-history'),
  writeHistory: rows => ipcRenderer.sendSync('relay-history',rows),
  probe: () => ipcRenderer.invoke('relay-probe'),
  stopProbe: () => ipcRenderer.send('relay-stop'),
  exportCSV: csv => ipcRenderer.invoke('save-csv', csv)
});
