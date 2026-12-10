const { app, BrowserWindow, session } = require("electron");
const path = require("path");
const { startLocalServer } = require("./local_server");

let mainWin = null;
let serverHandle = null;

async function createAppWindow() {
  const rootDir = path.resolve(__dirname, "..");
  serverHandle = await startLocalServer({
    rootDir,
    userDataDir: app.getPath("userData"),
  });

  // Only camera/microphone (MediaPipe hand tracking) are granted; everything else is denied.
  const ALLOWED_PERMISSIONS = new Set(["media", "audioCapture", "videoCapture"]);
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });

  mainWin = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#050811",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.ico"),
    title: "FAIRY 结印防线 · 3D",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWin.loadURL(serverHandle.url);
  mainWin.on("closed", () => {
    mainWin = null;
  });
}

app.whenReady().then(createAppWindow);

app.on("window-all-closed", () => {
  if (serverHandle?.server) {
    try {
      serverHandle.server.close();
    } catch (_) {}
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});
