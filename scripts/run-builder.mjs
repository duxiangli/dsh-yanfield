/**
 * 以干净环境运行 electron-builder CLI。
 * 两个宿主环境坑：
 * 1. ELECTRON_RUN_AS_NODE 注入会让 Electron 系运行时退化/错乱，显式剔除；
 * 2. PATH 里第一个 node 可能是宿主 shim（LobsterAI.exe），从 PATH 中找真正的 node.exe。
 * 用法：node scripts/run-builder.mjs --win
 */
import { spawn, execFileSync } from "node:child_process"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const builderCli = require.resolve("electron-builder/cli.js")

function realNode() {
  try {
    const candidates = execFileSync("where.exe", ["node"], { encoding: "utf8" }).trim().split(/\r?\n/)
    const exe = candidates.find((p) => p.toLowerCase().endsWith("node.exe") && !/lobsterai/i.test(p))
    if (exe) return exe
  } catch {
    /* where 不可用时退回 execPath */
  }
  return process.execPath
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(realNode(), [builderCli, ...process.argv.slice(2)], { env, stdio: "inherit" })
child.on("exit", (code) => process.exit(code ?? 0))