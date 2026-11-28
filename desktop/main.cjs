/**
 * 砚田独立版桌面壳（P3 · Electron）。
 *
 * 主进程直接复用独立宿主 bundle（dist/standalone/host.js）：
 * 本地 HTTP/SSE 服务跑在 Electron 的 Node 里，渲染窗口加载回环地址。
 * 领域代码零改动；壳负责窗口、托盘、单实例、更新检查、生命周期与外链处理。
 *
 * 用 CJS 主进程：require("electron") 在 Electron 里稳定解析到内置模块；
 * ESM 宿主 bundle 通过动态 import 加载。
 *
 * 运行：npm run desktop（开发）；安装包由 npm run dist 产出（electron-builder）。
 */
const { app, BrowserWindow, shell, Tray, Menu, dialog, nativeImage } = require("electron")
const path = require("node:path")

let mainWindow = null
let serverHandle = null
let startStandalone = null
let tray = null
let isQuitting = false
let trayHintShown = false
let autoUpdater = null

function showWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function setupTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "tray.png"))
  tray = new Tray(icon)
  tray.setToolTip("砚田 Yanfield")
  tray.on("click", showWindow)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开砚田", click: showWindow },
    { label: "检查更新", click: () => void checkForUpdates(true) },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ]))
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) {
      await dialog.showMessageBox(mainWindow ?? undefined, {
        type: "info",
        title: "砚田",
        message: "开发模式没有更新通道",
        detail: "安装包版本会自动检查 GitHub Releases 更新。",
      })
    }
    return
  }
  try {
    const result = await autoUpdater.checkForUpdates()
    if (manual && result?.updateInfo && result.updateInfo.version === app.getVersion()) {
      await dialog.showMessageBox(mainWindow ?? undefined, {
        type: "info",
        title: "砚田",
        message: `已是最新版本（${app.getVersion()}）`,
      })
    }
  } catch (error) {
    console.log("[yanfield-desktop] 更新检查失败：", error?.message ?? error)
    if (manual) {
      await dialog.showMessageBox(mainWindow ?? undefined, {
        type: "warning",
        title: "砚田",
        message: "更新检查失败",
        detail: String(error?.message ?? error),
      })
    }
  }
}

function setupUpdates() {
  if (!app.isPackaged) {
    console.log("[yanfield-desktop] 开发模式跳过自动更新")
    return
  }
  ;({ autoUpdater } = require("electron-updater"))
  autoUpdater.autoDownload = true
  autoUpdater.on("error", (error) => {
    console.log("[yanfield-desktop] 更新通道：", error?.message ?? error)
  })
  autoUpdater.on("update-downloaded", () => {
    void dialog.showMessageBox(mainWindow ?? undefined, {
      type: "info",
      title: "砚田更新",
      message: "新版本已下载完成",
      detail: "重启应用后自动安装；也可以稍后在托盘菜单退出时安装。",
      buttons: ["立即重启", "稍后"],
      defaultId: 0,
    }).then(({ response }) => {
      if (response === 0) {
        isQuitting = true
        autoUpdater.quitAndInstall()
      }
    })
  })
  void autoUpdater.checkForUpdatesAndNotify().catch(() => undefined)
}

async function createWindow() {
  console.log(`[yanfield-desktop] Electron ${process.versions.electron} / Node ${process.versions.node}`)
  serverHandle = await startStandalone({ open: false })
  console.log(`[yanfield-desktop] 本地服务 ${serverHandle.url}`)

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: "砚田 Yanfield",
    backgroundColor: "#f5f1e8",
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  // 应用内导航只允许回环地址；外部链接交给系统浏览器。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(serverHandle.url)) return { action: "allow" }
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(serverHandle.url)) return
    event.preventDefault()
    if (/^https?:/i.test(url)) void shell.openExternal(url)
  })

  // 关闭按钮 = 最小化到托盘（写作应用常驻）；真正退出走托盘菜单。
  mainWindow.on("close", (event) => {
    if (isQuitting || !tray) return
    event.preventDefault()
    mainWindow.hide()
    if (!trayHintShown) {
      trayHintShown = true
      try {
        tray.displayBalloon({ title: "砚田", content: "已最小化到托盘。单击图标恢复窗口，右键菜单退出。" })
      } catch {
        /* 部分系统不支持气泡提示 */
      }
    }
  })

  mainWindow.once("ready-to-show", () => mainWindow.show())
  mainWindow.on("closed", () => {
    mainWindow = null
  })
  await mainWindow.loadURL(serverHandle.url)
  console.log("[yanfield-desktop] 窗口已加载, pid", process.pid)
}

async function main() {
  ;({ startStandalone } = await import("../dist/standalone/host.js"))

  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    // 已有实例在跑：把窗口唤到前台，自己退出。
    app.quit()
    return
  }

  app.on("second-instance", showWindow)

  app.whenReady().then(async () => {
    setupTray()
    setupUpdates()
    await createWindow()
  }).catch((error) => {
    console.error("[yanfield-desktop] 启动失败：", error)
    app.quit()
  })

  app.on("window-all-closed", () => {
    // 有托盘时不随窗口关闭退出（close 已被拦截，这里兜底）。
    if (!tray) app.quit()
  })

  // 退出前关服务并做 WAL checkpoint，避免 -wal/-shm 残留。
  app.on("before-quit", (event) => {
    isQuitting = true
    if (!serverHandle) return
    event.preventDefault()
    const handle = serverHandle
    serverHandle = null
    void handle.close().finally(() => app.quit())
  })
}

void main().catch((error) => {
  console.error("[yanfield-desktop] 初始化失败：", error)
  app.quit()
})