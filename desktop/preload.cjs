const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atlasDesktop', {
  copyMcpConfig: (text) => ipcRenderer.invoke('atlas:copy-mcp-config', text)
});
