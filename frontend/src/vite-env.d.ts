/// <reference types="vite/client" />

interface DesktopBridge {
  isDesktop: boolean;
  apiBaseUrl: string;
  desktopToken: string;
  openTestStudio: () => Promise<{ opened: boolean; url: string }>;
}

interface Window {
  desktopBridge?: DesktopBridge;
}
