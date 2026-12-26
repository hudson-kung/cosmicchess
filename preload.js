// The only things the page can ask the desktop app to do: have Stockfish pick or rate a move, or stop it.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cosmicNative', {
  stockfish: {
    go: req => ipcRenderer.invoke('stockfish:go', req),
    stop: () => ipcRenderer.send('stockfish:stop'),
    // The Stockfishes that rate moves are told apart by a number.
    rate: (who, req) => ipcRenderer.invoke('stockfish:rate', who, req),
    stopRating: (who, close) => ipcRenderer.send('stockfish:stopRating', who, close),
  },
});
