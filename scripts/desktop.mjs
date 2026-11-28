/**
 * 桌面壳启动器：以干净环境启动 Electron。
 * 某些宿主环境（如 LobsterAI 的子进程策略）会注入 ELECTRON_RUN_AS_NODE=1，
 * 使 electron.exe 退化成纯 Node；这里显式剔除后再.spawn。
 * 普通终端里该变量本就不存在，行为不受影响。
 */
import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
// 纯 Node 下 require("electron") 返回二进制路径（npm 包装包的用途）。
const electronPath = require("electron")
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronPath, [path.join(root, "desktop", "main.cjs")], {
  env,
  stdio: "inherit",
  cwd: root,
})
child.on("exit", (code) => process.exit(code ?? 0))