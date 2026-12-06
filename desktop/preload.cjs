const { contextBridge, ipcRenderer } = require('electron');

const backendPort = process.env.FUEL_BACKEND_PORT || '8000';
const desktopToken = process.env.FUEL_DESKTOP_TOKEN || '';

contextBridge.exposeInMainWorld('desktopBridge', {
  isDesktop: true,
  isStandalone: process.env.FUEL_DESKTOP_STANDALONE === '1',
  apiBaseUrl: `http://127.0.0.1:${backendPort}/api/v1`,
  desktopToken,
  openTestStudio: () => ipcRenderer.invoke('desktop:open-test-studio'),
});
