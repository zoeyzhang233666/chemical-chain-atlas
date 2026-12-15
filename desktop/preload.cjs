const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atlasDesktop', {
  setWriting: (busy) => ipcRenderer.send('atlas:writing', Boolean(busy)),
  copyMcpConfig: (text) => ipcRenderer.invoke('atlas:copy-mcp-config', text)
});
