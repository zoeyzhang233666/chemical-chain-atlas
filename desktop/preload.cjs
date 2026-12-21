const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atlasDesktop', {
  chainModel: (cmd,data) => ipcRenderer.invoke('atlas:model',cmd,data),
  copyLibrary: (text) => ipcRenderer.invoke('atlas:copy-library',text),
  exportLibrary: (kind,id,node) => ipcRenderer.invoke('atlas:export-library',kind,id,node),
  libraryBusy: (flag) => ipcRenderer.send('atlas:books-active',Boolean(flag)),
  setWriting: (busy) => ipcRenderer.send('atlas:writing', Boolean(busy)),
  copyMcpConfig: (text) => ipcRenderer.invoke('atlas:copy-mcp-config', text)
});
