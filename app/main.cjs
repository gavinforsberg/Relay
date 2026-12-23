const { app, BrowserWindow, Menu, session, ipcMain, dialog, nativeTheme, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

const isMac = process.platform === 'darwin';
const entry = path.join(__dirname,'index.html');
const localURL = pathToFileURL(entry).href;
let windowRef;

function createWindow() {
  const {width,height} = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    title: 'Relay',
    width: Math.min(1100, width), height: Math.min(822, height),
    minWidth: Math.min(792,width), minHeight: Math.min(635,height),
    backgroundColor: '#090c14', show: false,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: {x:20, y:28} } : {
      titleBarOverlay: { color:'#0e111b', symbolColor:'#c6ccdb', height:70 }
    }),
    webPreferences: {
      preload: path.join(__dirname,'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, backgroundThrottling: false
    }
  });
  windowRef = win;
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { windowRef = null; });
  win.loadFile(entry);
}

app.setName('Relay');
if (!isMac) app.setAppUserModelId('com.relay.speedtest');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (windowRef?.isMinimized()) windowRef.restore();
    windowRef?.focus();
  });
  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark';
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([
      { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
    ]) : null);
    ipcMain.handle('save-csv', async (event, csv) => {
      if (event.sender !== windowRef?.webContents || event.senderFrame !== event.sender.mainFrame ||
          event.senderFrame.url !== localURL || typeof csv !== 'string' || csv.length > 500000) {
        throw new Error('Invalid export');
      }
      const result = await dialog.showSaveDialog(windowRef, {
        title: 'Export Relay results',
        defaultPath: path.join(app.getPath('downloads'), 'Relay-' + new Date().toISOString().slice(0,10) + '.csv'),
        filters: [{name:'CSV spreadsheet', extensions:['csv']}]
      });
      if (result.canceled || !result.filePath) return false;
      const destination = /\.csv$/i.test(result.filePath) ? result.filePath : result.filePath + '.csv';
      await fs.writeFile(destination, csv, {encoding:'utf8', flag: destination === result.filePath ? 'w' : 'wx'});
      return true;
    });
    createWindow();
    app.on('activate', () => { if (!windowRef) createWindow(); });
  });
  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
}
