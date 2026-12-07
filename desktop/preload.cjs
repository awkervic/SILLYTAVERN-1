const { contextBridge, ipcRenderer } = require('electron');
const invoke = name => (...args) => ipcRenderer.invoke(name, ...args);
contextBridge.exposeInMainWorld('tavern', {
  load: invoke('load'), chooseDirectory: invoke('directory:choose'), openDirectory: invoke('directory:open'),
  save: invoke('library:save'), remove: invoke('library:remove'),
  pick: invoke('file:pick'), exportFile: invoke('file:export'),
  saveProfile: invoke('profiles:save'), removeProfile: invoke('profiles:remove'), models: invoke('profiles:models'),
  complete: invoke('model:complete'), stop: invoke('model:stop'), image: invoke('model:image'),
  confirmClose: invoke('window:confirm-close'), cancelClose: invoke('window:cancel-close'),
  onClosing: callback => ipcRenderer.on('window:closing', () => callback()),
  deltas: callback => ipcRenderer.on('model:delta', (_event, id, delta) => callback(id, delta))
});
