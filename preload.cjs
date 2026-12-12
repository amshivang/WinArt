const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wintermas', {
  settings: () => ipcRenderer.invoke('settings:get'),
  update: (patch) => ipcRenderer.invoke('settings:set', patch),
  onSettings: (callback) => {
    const handler = (_, settings) => callback(settings);
    ipcRenderer.on('settings:changed', handler);
    return () => ipcRenderer.removeListener('settings:changed', handler);
  },
  onDesktop: (callback) => {
    const handler = (_, frame) => callback(frame);
    ipcRenderer.on('desktop', handler);
    return () => ipcRenderer.removeListener('desktop', handler);
  },
  onAction: (callback) => {
    const handler = (_, action) => callback(action);
    ipcRenderer.on('effect:action', handler);
    return () => ipcRenderer.removeListener('effect:action', handler);
  },
  snowballPointer: capture => ipcRenderer.send('snowball:pointer', capture),
  action: (action, color) => ipcRenderer.invoke('effect:action', action, color),
  widget: (open, contentHeight) => ipcRenderer.invoke('widget:open', open, contentHeight),
  hideWidget: () => ipcRenderer.invoke('widget:hide'),
  log: entry => ipcRenderer.send('diag:log', entry),
  pinWidget: pinned => ipcRenderer.send('widget:pin', pinned),
  panelGesture: (phase, payload) => ipcRenderer.send('panel:gesture', phase, payload),
});

