/** 在 Electron 里渲染 icon.svg 并截图输出 PNG（安装包图标 + 托盘图标）。 */
const { app, BrowserWindow } = require("electron")
const fs = require("node:fs")
const path = require("node:path")

const root = path.resolve(__dirname, "..")

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(root, "icon.svg"), "utf8")
  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    webPreferences: { offscreen: true },
  })
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:512px;height:512px}svg{width:512px;height:512px;display:block}</style></head><body>${svg}</body></html>`
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html))
  await new Promise((resolve) => setTimeout(resolve, 400))
  const image = await win.webContents.capturePage()
  fs.mkdirSync(path.join(root, "build"), { recursive: true })
  fs.writeFileSync(path.join(root, "build", "icon.png"), image.toPNG())
  fs.writeFileSync(path.join(root, "desktop", "tray.png"), image.resize({ width: 32, height: 32 }).toPNG())
  console.log("[icon] build/icon.png (512) + desktop/tray.png (32)")
  app.quit()
}).catch((error) => {
  console.error("[icon] 失败：", error)
  app.exit(1)
})