const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  exportCSV: csv => ipcRenderer.invoke('save-csv', csv)
});
