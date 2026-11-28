/**
 * 用 Electron 把 icon.svg 栅格化：build/icon.png（512，安装包图标）+ desktop/tray.png（32，托盘）。
 * 以干净环境启动 Electron（剔除 ELECTRON_RUN_AS_NODE）。
 */
import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const electronPath = require("electron")
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(electronPath, [path.join(root, "scripts", "icon-render.cjs")], { env, stdio: "inherit", cwd: root })
child.on("exit", (code) => process.exit(code ?? 0))