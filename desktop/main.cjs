/**
 * 砚田独立版桌面壳（P3 · Electron）。
 *
 * 主进程直接复用独立宿主 bundle（dist/standalone/host.js）：
 * 本地 HTTP/SSE 服务跑在 Electron 的 Node 里，渲染窗口加载回环地址。
 * 领域代码零改动；壳只负责窗口、单实例、生命周期与外链处理。
 *
 * 用 CJS 主进程：require("electron") 在 Electron 里稳定解析到内置模块；
 * ESM 宿主 bundle 通过动态 import 加载。
 *
 * 运行：npm run desktop（先构建 standalone 产物再启动壳）。
 */
const { app, BrowserWindow, shell } = require("electron")

let mainWindow = null
let serverHandle = null
let startStandalone = null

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

  mainWindow.once("ready-to-show", () => mainWindow.show())
  mainWindow.on("closed", () => {
    mainWindow = null
  })
  await mainWindow.loadURL(serverHandle.url)
  console.log("[yanfield-desktop] 窗口已加载, pid", process.pid)
  const probe = await mainWindow.webContents.executeJavaScript(
    "({ mounted: !!document.querySelector('.yf-app'), text: document.body.innerText.slice(0, 40) })",
  )
  console.log("[yanfield-desktop] 渲染探针:", JSON.stringify(probe))
}

async function main() {
  ;({ startStandalone } = await import("../dist/standalone/host.js"))

  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    // 已有实例在跑：把窗口唤到前台，自己退出。
    app.quit()
    return
  }

  app.on("second-instance", () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(createWindow).catch((error) => {
    console.error("[yanfield-desktop] 启动失败：", error)
    app.quit()
  })

  app.on("window-all-closed", () => {
    app.quit()
  })

  // 退出前关服务并做 WAL checkpoint，避免 -wal/-shm 残留。
  app.on("before-quit", (event) => {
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