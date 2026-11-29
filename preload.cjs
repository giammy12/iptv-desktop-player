const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('iptv', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  fetchText: (url) => ipcRenderer.invoke('source:fetch-text', url),
  probeStream: (url, options) => ipcRenderer.invoke('stream:probe', url, options),
  setStreamHeaders: (url, headers) => ipcRenderer.invoke('stream:set-headers', url, headers),
  pickM3u: () => ipcRenderer.invoke('source:pick-m3u'),
  pickEpg: () => ipcRenderer.invoke('source:pick-epg'),
})
