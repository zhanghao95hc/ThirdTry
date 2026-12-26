const path = require('node:path');
const { app, BrowserWindow, Menu, ipcMain, screen } = require('electron');
const { startLocalServer, closeLocalServer, hasLocalServer } = require('./host.cjs');

const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
let closing = false;

ipcMain.handle('duel:start-server', async event => {
  const expected = require('node:url').pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href;
  if (event.senderFrame?.url !== expected) throw new Error('只能从游戏窗口启动服务。');
  return startLocalServer();
});

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.min(1440, width),
    height: Math.min(960, height),
    minWidth: 960,
    minHeight: 640,
    title: '双人卡牌对决',
    icon: iconPath,
    backgroundColor: '#071018',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs')
    }
  });

  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', event => {
  if (!hasLocalServer() || closing) return;
  event.preventDefault(); closing = true;
  closeLocalServer().catch(() => {}).finally(() => app.quit());
});
