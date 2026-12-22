const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atlasDesktop', {
  onModelProgress: (callback) => {
    const handler=(_event,update)=>callback(update);
    ipcRenderer.on('atlas:model-progress',handler);
    return ()=>ipcRenderer.removeListener('atlas:model-progress',handler);
  },
  chainModel: (cmd,data) => ipcRenderer.invoke('atlas:model',cmd,data),
  transferMaps: (action) => ipcRenderer.invoke('atlas:transfer-maps',action),
  copyLibrary: (text) => ipcRenderer.invoke('atlas:copy-library',text),
  exportLibrary: (kind,id,node) => ipcRenderer.invoke('atlas:export-library',kind,id,node),
  libraryBusy: (flag) => ipcRenderer.send('atlas:books-active',Boolean(flag)),
  setWriting: (busy) => ipcRenderer.send('atlas:writing', Boolean(busy)),
  copyMcpConfig: (text) => ipcRenderer.invoke('atlas:copy-mcp-config', text)
});
