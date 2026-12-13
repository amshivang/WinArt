const { contextBridge, ipcRenderer } = require('electron');

const winartApi = {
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
  // Main tells the panel when the flyout is shown/hidden so ambient
  // sound can suspend/resume with it (renderer visibility alone does
  // not cover a window hidden by its owner).
  onPanelVisibility: (callback) => {
    const handler = (_, visible) => callback(visible === true);
    ipcRenderer.on('panel:visibility', handler);
    return () => ipcRenderer.removeListener('panel:visibility', handler);
  },
  panelGesture: (phase, payload) => ipcRenderer.send('panel:gesture', phase, payload),
  // v1.1: wallpaper rendering happens in the panel (it owns the canvas);
  // main only caches the PNG and asks Windows to use it.
  wallpaperScreen: () => ipcRenderer.invoke('wallpaper:screen'),
  applyWallpaper: payload => ipcRenderer.invoke('wallpaper:apply', payload),
  onWallpaperTick: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('wallpaper:tick', handler);
    return () => ipcRenderer.removeListener('wallpaper:tick', handler);
  },
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  applyFolderTheme: payload => ipcRenderer.invoke('folder:apply', payload),
  restoreFolderTheme: payload => ipcRenderer.invoke('folder:restore', payload),
  startScreensaver: () => ipcRenderer.invoke('screensaver:start'),
  exitScreensaver: () => ipcRenderer.send('screensaver:exit'),
  onScreensaverConfig: (callback) => {
    const handler = (_, config) => callback(config);
    ipcRenderer.on('screensaver:config', handler);
    return () => ipcRenderer.removeListener('screensaver:config', handler);
  },
};

// The bridge is exposed under the app name; the pre-rename global remains
// as an internal alias so existing renderer code keeps working unchanged.
contextBridge.exposeInMainWorld('winart', winartApi);
contextBridge.exposeInMainWorld('wintermas', winartApi);

