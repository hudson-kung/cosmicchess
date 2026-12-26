// Electron entry point: opens Cosmic Chess in its own desktop window.
const { app, BrowserWindow, Menu, shell, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { createStockfishTeam } = require('./stockfish');

// Stockfish sits next to the app's own files when installed, or in the project folder.
const exe = [process.resourcesPath, __dirname].map(dir => path.join(dir, 'stockfish', 'stockfish.exe'));
const stockfish = createStockfishTeam(exe.find(f => fs.existsSync(f)) || exe[0]);
const ours = e => !!e.senderFrame && e.senderFrame.url.startsWith('file://');
ipcMain.handle('stockfish:go', (e, req) => (ours(e) ? stockfish.player.go(req) : null));
ipcMain.on('stockfish:stop', e => { if (ours(e)) stockfish.player.stop(); });
ipcMain.handle('stockfish:rate', (e, who, req) => (ours(e) && stockfish.rater(who) ? stockfish.rater(who).go(req) : null));
ipcMain.on('stockfish:stopRating', (e, who, close) => {
  const s = ours(e) && stockfish.rater(who);
  if (s) { if (close) s.quit(); else s.stop(); }
});
app.on('will-quit', () => stockfish.quit());

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 840,
    minWidth: 420,
    minHeight: 600,
    title: 'Cosmic Chess',
    backgroundColor: '#0b0d1f',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Any outside link opens in the normal browser, never inside the game window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

Menu.setApplicationMenu(null);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
