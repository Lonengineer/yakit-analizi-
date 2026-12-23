const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  dialog,
  session,
} = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const isSmokeTest = process.env.FUEL_DESKTOP_SMOKE_TEST === "1";
if (isSmokeTest) {
  app.setPath(
    "userData",
    path.join(require("node:os").tmpdir(), `fuel-desktop-smoke-${process.pid}`),
  );
} else {
  const gotSingleLock = app.requestSingleInstanceLock();
  if (!gotSingleLock) {
    app.exit(0);
  }
}

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

const SESSION_TOKEN = crypto.randomBytes(32).toString("hex");

let mainWindow = null;
let splashWindow = null;
let mainReadyToShow = false;
let splashClosed = false;
let isBootstrapping = true;
let studioWindow = null;
let backendProc = null;
let studioProc = null;
let backendPort = null;
let studioPort = null;
let isQuitting = false;

function resolvePaths() {
  const bundledBackendExe = path.join(
    process.resourcesPath || "",
    "backend",
    "fuel-backend.exe",
  );
  const isStandalone = fs.existsSync(bundledBackendExe);

  let saved = null;
  if (!isStandalone) {
    const cfgPath = path.join(__dirname, "workspace-paths.json");
    if (fs.existsSync(cfgPath)) {
      saved = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
    }
  }

  const packagedFrontend = path.join(
    process.resourcesPath || "",
    "frontend-dist",
    "index.html",
  );
  const devFrontend = saved
    ? path.join(saved.frontendDistDir, "index.html")
    : path.resolve(__dirname, "..", "frontend", "dist", "index.html");

  const frontendIndex = fs.existsSync(packagedFrontend)
    ? packagedFrontend
    : devFrontend;
  const backendDir = isStandalone
    ? path.dirname(bundledBackendExe)
    : saved?.backendDir || path.resolve(__dirname, "..", "backend");
  const pythonExe = isStandalone
    ? bundledBackendExe
    : saved?.pythonExe || path.join(backendDir, ".venv", "Scripts", "python.exe");
  const testStudioDir = isStandalone
    ? ""
    : saved?.testStudioDir || path.resolve(__dirname, "..", "test-studio");

  return {
    isStandalone,
    bundledBackendExe,
    frontendIndex,
    backendDir,
    pythonExe,
    testStudioDir,
  };
}

function getFreeLocalPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function waitForHttpReady(url, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          reject(new Error(`Servis zaman aşımına uğradı: ${url}`));
        } else {
          setTimeout(check, 150);
        }
      });
      req.on("error", () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Servis başlatılamadı: ${url}`));
        } else {
          setTimeout(check, 150);
        }
      });
    };
    check();
  });
}

function fetchJsonLocal(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      let raw = "";
      res.setEncoding("utf-8");
      res.on("data", (chunk) => {
        raw += chunk;
      });
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode || 0, data: JSON.parse(raw || "{}") });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("error", reject);
  });
}

function checkpointBackendBeforeExit(timeoutMs = 1200) {
  if (!backendProc || !backendPort) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const req = http.request(
      `http://127.0.0.1:${backendPort}/api/v1/system/checkpoint`,
      {
        method: "POST",
        headers: {
          "X-Desktop-Token": SESSION_TOKEN,
          "Content-Length": "0",
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          clearTimeout(timer);
          finish();
        });
      },
    );
    req.on("error", () => {
      clearTimeout(timer);
      finish();
    });
    req.end();
  });
}

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // Süreç zaten kapanmış olabilir
  }
}

async function startBackendSidecar(paths) {
  backendPort = await getFreeLocalPort();
  process.env.FUEL_BACKEND_PORT = String(backendPort);
  process.env.FUEL_DESKTOP_TOKEN = SESSION_TOKEN;
  process.env.FUEL_DESKTOP_STANDALONE = paths.isStandalone ? "1" : "0";

  if (paths.isStandalone) {
    const dataDir = path.join(app.getPath("userData"), "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbFile = path.join(dataDir, "fuel_analytics.db").replace(/\\/g, "/");
    const env = {
      ...process.env,
      FUEL_DESKTOP_TOKEN: SESSION_TOKEN,
      FUEL_ENVIRONMENT: "production",
      FUEL_DATABASE_URL:
        process.env.FUEL_DATABASE_URL || `sqlite+aiosqlite:///${dbFile}`,
      PYTHONUTF8: "1",
    };

    backendProc = spawn(
      paths.bundledBackendExe,
      ["--host", "127.0.0.1", "--port", String(backendPort)],
      {
        cwd: dataDir,
        env,
        windowsHide: true,
        stdio: "ignore",
      },
    );

    await waitForHttpReady(
      `http://127.0.0.1:${backendPort}/api/v1/health`,
      45000,
    );
    return;
  }

  const env = {
    ...process.env,
    FUEL_DESKTOP_TOKEN: SESSION_TOKEN,
    PYTHONUTF8: "1",
  };

  backendProc = spawn(
    paths.pythonExe,
    [
      "-m",
      "uvicorn",
      "fuel_analytics.api.main:app",
      "--host",
      "127.0.0.1",
      "--port",
      String(backendPort),
    ],
    {
      cwd: paths.backendDir,
      env,
      windowsHide: true,
      stdio: "ignore",
    },
  );

  await waitForHttpReady(
    `http://127.0.0.1:${backendPort}/api/v1/health`,
    25000,
  );
}

async function ensureTestStudioSidecar(paths) {
  if (studioProc && studioPort) {
    return `http://127.0.0.1:${studioPort}/`;
  }
  studioPort = await getFreeLocalPort();
  const env = {
    ...process.env,
    FUEL_DESKTOP_TOKEN: SESSION_TOKEN,
    PYTHONUTF8: "1",
  };

  studioProc = spawn(
    paths.pythonExe,
    [
      "-m",
      "uvicorn",
      "app:app",
      "--host",
      "127.0.0.1",
      "--port",
      String(studioPort),
    ],
    {
      cwd: paths.testStudioDir,
      env,
      windowsHide: true,
      stdio: "ignore",
    },
  );

  studioProc.on("exit", () => {
    studioProc = null;
    studioPort = null;
  });

  await waitForHttpReady(`http://127.0.0.1:${studioPort}/api/health`, 20000);
  return `http://127.0.0.1:${studioPort}/`;
}

function configureZeroTrustHeaders() {
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["http://127.0.0.1:*/*"] },
    (details, callback) => {
      details.requestHeaders["X-Desktop-Token"] = SESSION_TOKEN;
      callback({ requestHeaders: details.requestHeaders });
    },
  );
}

function hardenWindowForStandalone(win, isStandalone) {
  if (!isStandalone || !win || win.isDestroyed()) return;
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const key = String(input.key || "").toUpperCase();
    const hasMod = input.control || input.meta;
    const isDevToolsShortcut =
      key === "F12" ||
      (hasMod && input.shift && (key === "I" || key === "J" || key === "C")) ||
      (hasMod && !input.shift && key === "U");
    if (isDevToolsShortcut) {
      event.preventDefault();
    }
  });
}

async function openTestStudioWindow() {
  const paths = resolvePaths();
  if (paths.isStandalone) {
    return { opened: false, url: "" };
  }

  if (studioWindow && !studioWindow.isDestroyed()) {
    if (studioWindow.isMinimized()) studioWindow.restore();
    studioWindow.focus();
    return { opened: true, url: `http://127.0.0.1:${studioPort}/` };
  }

  const url = await ensureTestStudioSidecar(paths);

  studioWindow = new BrowserWindow({
    width: 1300,
    height: 850,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#020617",
    title: "Paralel Test, Matematik ve Ölçeklenebilirlik Analiz Stüdyosu",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  await studioWindow.loadURL(url);
  studioWindow.on("closed", () => {
    studioWindow = null;
  });

  return { opened: true, url };
}

function buildApplicationMenu(isStandalone) {
  const template = [
    {
      label: "Uygulama",
      submenu: [
        {
          label: "Yenile",
          accelerator: "CmdOrCtrl+R",
          click: () => mainWindow?.reload(),
        },
        { type: "separator" },
        {
          label: "Güvenli Çıkış",
          accelerator: "Alt+F4",
          click: () => app.quit(),
        },
      ],
    },
    ...(isStandalone
      ? []
      : [
          {
            label: "Doğrulama & Test Stüdyosu",
            submenu: [
              {
                label: "Test & Tutarlılık Stüdyosu Penceresini Aç",
                accelerator: "CmdOrCtrl+Shift+T",
                click: () => {
                  void openTestStudioWindow();
                },
              },
            ],
          },
        ]),
    {
      label: "Görünüm",
      submenu: [
        { label: "Tam Ekran", role: "togglefullscreen" },
        { label: "Yakınlaştır", role: "zoomIn" },
        { label: "Uzaklaştır", role: "zoomOut" },
        { label: "Varsayılan Boyut", role: "resetZoom" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function revealMainAndCloseSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
  }
}

function createSplashWindow(isStandalone = false) {
  splashClosed = false;
  splashWindow = new BrowserWindow({
    width: 1120,
    height: 630,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    center: true,
    backgroundColor: "#000000",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !isStandalone,
    },
  });
  hardenWindowForStandalone(splashWindow, isStandalone);
  splashWindow.on("closed", () => {
    splashWindow = null;
    splashClosed = true;
    if (mainReadyToShow) {
      revealMainAndCloseSplash();
    }
  });
  void splashWindow.loadFile(path.join(__dirname, "splash.html"));
}

async function createMainWindow(paths) {
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: "#020617",
    title: "Belediye Filo Yakıt Analizi ve Karar Destek Sistemi",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: !paths.isStandalone,
    },
  });
  hardenWindowForStandalone(mainWindow, paths.isStandalone);

  mainWindow.once("ready-to-show", () => {
    mainReadyToShow = true;
    if (splashClosed || !splashWindow || splashWindow.isDestroyed()) {
      revealMainAndCloseSplash();
    }
  });

  await mainWindow.loadFile(paths.frontendIndex);

  mainReadyToShow = true;
  if (splashClosed || !splashWindow || splashWindow.isDestroyed()) {
    revealMainAndCloseSplash();
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
    if (studioWindow && !studioWindow.isDestroyed()) {
      studioWindow.close();
    }
  });
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  } else if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.show();
    splashWindow.focus();
  }
});

ipcMain.handle("desktop:open-test-studio", async () => {
  return openTestStudioWindow();
});

app.whenReady().then(async () => {
  const paths = resolvePaths();
  if (paths.isStandalone) {
    if (!fs.existsSync(paths.bundledBackendExe)) {
      dialog.showErrorBox(
        "Analitik Motor Bulunamadı",
        `Beklenen arka uç yürütülebilir dosyası bulunamadı:\n${paths.bundledBackendExe}`,
      );
      app.quit();
      return;
    }
  } else if (!fs.existsSync(paths.pythonExe)) {
    dialog.showErrorBox(
      "Python Motoru Bulunamadı",
      `Beklenen Python ortamı bulunamadı:\n${paths.pythonExe}`,
    );
    app.quit();
    return;
  }

  configureZeroTrustHeaders();
  buildApplicationMenu(paths.isStandalone);

  if (isSmokeTest) {
    const smokeLogPath = process.env.FUEL_DESKTOP_SMOKE_LOG;
    const smokeLog = (msg) => {
      if (smokeLogPath) {
        fs.appendFileSync(smokeLogPath, `${new Date().toISOString()} ${msg}\n`);
      }
    };
    try {
      smokeLog("smoke_start");
      smokeLog(`mode=${paths.isStandalone ? "standalone" : "dev"}`);
      createSplashWindow(paths.isStandalone);
      smokeLog("splash_created");
      await startBackendSidecar(paths);
      smokeLog(`backend_ready port=${backendPort}`);
      const overviewRes = await fetchJsonLocal(
        `http://127.0.0.1:${backendPort}/api/v1/overview`,
        { "X-Desktop-Token": SESSION_TOKEN },
      );
      if (overviewRes.status !== 200) {
        throw new Error(`Overview HTTP ${overviewRes.status}`);
      }
      const totalVehicles = Number(overviewRes.data?.total_vehicles ?? -1);
      smokeLog(`overview_ok total_vehicles=${totalVehicles}`);
      if (paths.isStandalone && totalVehicles !== 0) {
        throw new Error(
          `Bağımsız kurulum temiz boş veritabanı ile başlamalı (total_vehicles=${totalVehicles}).`,
        );
      }
      await createMainWindow(paths);
      isBootstrapping = false;
      smokeLog("main_created");
      if (!paths.isStandalone) {
        await ensureTestStudioSidecar(paths);
        smokeLog(`studio_ready port=${studioPort}`);
      }
      revealMainAndCloseSplash();
      await new Promise((r) => setTimeout(r, 250));
      const vis = Boolean(
        mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible(),
      );
      smokeLog(`main_visible=${vis}`);
      if (!vis) {
        throw new Error("Ana pencere splash kapandıktan sonra görünür olmadı.");
      }
      smokeLog("DESKTOP_EXE_SMOKE_TEST_PASSED");
      console.log("DESKTOP_EXE_SMOKE_TEST_PASSED");
      killProcessTree(studioProc);
      killProcessTree(backendProc);
      app.exit(0);
    } catch (err) {
      smokeLog(
        `DESKTOP_EXE_SMOKE_TEST_FAILED: ${err instanceof Error ? err.message : String(err)}`,
      );
      console.error("DESKTOP_EXE_SMOKE_TEST_FAILED", err);
      killProcessTree(studioProc);
      killProcessTree(backendProc);
      app.exit(1);
    }
    return;
  }

  createSplashWindow(paths.isStandalone);

  try {
    await startBackendSidecar(paths);
    await createMainWindow(paths);
    isBootstrapping = false;
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        revealMainAndCloseSplash();
      }
    }, 12000);
  } catch (err) {
    isBootstrapping = false;
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
    }
    dialog.showErrorBox(
      "Başlatma Hatası",
      `Analitik servis başlatılırken hata oluştu:\n${err instanceof Error ? err.message : String(err)}`,
    );
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  Promise.race([
    checkpointBackendBeforeExit(1200),
    new Promise((resolve) => setTimeout(resolve, 1300)),
  ]).finally(() => {
    killProcessTree(studioProc);
    killProcessTree(backendProc);
    app.exit(0);
  });
});

app.on("window-all-closed", () => {
  if (isBootstrapping) return;
  app.quit();
});
