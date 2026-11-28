/**
 * 砚田独立版宿主入口（本地软件 · 路线 A）。
 *
 * 与 DSH 插件版宿主（src/host.ts）并列的第二个宿主半区：
 * - 不依赖 DeepSeek Harness / cordis，双击脚本或 node 直接运行；
 * - 本地 HTTP + SSE 服务，仅绑定 127.0.0.1；
 * - 静态托管独立前端（dist/standalone/index.html + app.js）；
 * - 会话鉴权：启动时生成随机令牌，首页种 HttpOnly Cookie，API 校验 Cookie 与 Host；
 * - 不注入 HarnessBridge：模型走 provider.ts 既有的 deepseek（OpenAI 兼容直连）/ demo 通道，
 *   DSH 账号登录与余额查询自然降级（相关代码均有 null 兜底）；
 * - 数据库沿用独立版目录约定（lib/db/data-path.mjs），与插件版同 schema，.yanfield 备份互通。
 *
 * 领域代码（src/yanfield/**）零改动复用；初始化链路（建库/迁移/演示数据）与插件版完全一致，
 * 由 api-utils 的 handle() 在首个请求时触发，这里额外在启动时预热一次以便尽早暴露错误。
 */
import { createServer } from "node:http"
import { randomBytes } from "node:crypto"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createRequire } from "node:module"
import { handleHttp } from "./http"
import { getDb, getDbPath } from "./yanfield/lib/db"
import { ensureReady } from "./yanfield/lib/seed"
import { setSecretCodec } from "./yanfield/lib/secret-codec"

const ENC_PREFIX = "enc:v1:"

/**
 * 桌面形态（Electron 主进程）下用 safeStorage 加密 API Key 落盘：
 * Windows DPAPI / macOS Keychain / Linux libsecret。浏览器形态与 DSH 插件版不激活，
 * 行为与上游一致。旧明文 Key 读取时原样兼容，下次写入自动升级为密文。
 */
async function installDesktopSecretCodec(): Promise<void> {
  if (!process.versions.electron || process.type !== "browser") return
  try {
    const nodeRequire = createRequire(import.meta.url)
    const { safeStorage } = nodeRequire("electron") as {
      safeStorage: {
        isEncryptionAvailable?: () => boolean
        isAsyncEncryptionAvailable?: () => Promise<boolean>
        encryptString: (plain: string) => Buffer
        decryptString: (cipher: Buffer) => string
      }
    }
    // Electron 45 弃用了同步 isEncryptionAvailable；有异步版就用异步版。
    const ok = typeof safeStorage.isAsyncEncryptionAvailable === "function"
      ? await safeStorage.isAsyncEncryptionAvailable()
      : (safeStorage.isEncryptionAvailable?.() ?? false)
    if (!ok) return
    setSecretCodec({
      encode: (plain) => ENC_PREFIX + safeStorage.encryptString(plain).toString("base64"),
      decode: (stored) => {
        if (!stored.startsWith(ENC_PREFIX)) return stored
        return safeStorage.decryptString(Buffer.from(stored.slice(ENC_PREFIX.length), "base64"))
      },
    })
    console.log("[yanfield] API Key 已启用系统级加密存储（safeStorage）")
  } catch {
    /* 加密不可用时退回明文（与浏览器形态一致），不阻断启动 */
  }
}

const COOKIE_NAME = "yf_session"
const DEFAULT_PORT = 4760
const PORT_PROBES = 20

export interface StandaloneOptions {
  /** 起始端口；0 表示随机可用端口。默认 4760，被占用时自动向后探测。 */
  port?: number
  /** 启动后是否打开浏览器。 */
  open?: boolean
  /** 静态产物目录（index.html / app.js / icon.svg）。默认取 bundle 所在目录。 */
  staticDir?: string
}

export interface StandaloneHandle {
  port: number
  url: string
  token: string
  close: () => Promise<void>
}

type Headers = Record<string, string | string[] | undefined>

function headerValue(headers: Headers, name: string): string {
  const raw = headers[name]
  return typeof raw === "string" ? raw : Array.isArray(raw) ? raw[0] ?? "" : ""
}

function parseCookies(header: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of header.split(";")) {
    const eq = part.indexOf("=")
    if (eq <= 0) continue
    const key = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (key) out[key] = value
  }
  return out
}

/** 只接受回环 Host，防 DNS rebinding 把本地服务暴露给外部页面。 */
function hostAllowed(headers: Headers): boolean {
  const raw = headerValue(headers, "host").trim().toLowerCase()
  if (!raw) return false
  const hostname = raw.startsWith("[") ? raw.slice(0, raw.indexOf("]") + 1) : raw.split(":")[0]
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]"
}

/** 以 DSH connection 服务的形状提供本地鉴权，http.ts 的 rejection() 无需任何改动。 */
function makeConnection(token: string): { requestRejection: (input: { headers: Headers }) => number | null } {
  return {
    requestRejection({ headers }) {
      if (!hostAllowed(headers)) return 403
      const cookies = parseCookies(headerValue(headers, "cookie"))
      if (cookies[COOKIE_NAME] === token) return null
      if (headerValue(headers, "authorization") === `Bearer ${token}`) return null
      return 401
    },
  }
}

function openBrowser(url: string): void {
  try {
    const command = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open"
    const args = process.platform === "win32" ? ["/c", "start", "", url] : [url]
    const child = spawn(command, args, { detached: true, stdio: "ignore" })
    child.unref()
  } catch {
    /* 打不开浏览器就让用户手动复制地址 */
  }
}

function listen(server: ReturnType<typeof createServer>, port: number): Promise<number> {
  const attempt = (candidate: number) =>
    new Promise<number>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off("error", onError)
        reject(error)
      }
      server.once("error", onError)
      server.listen(candidate, "127.0.0.1", () => {
        server.off("error", onError)
        const address = server.address()
        resolve(typeof address === "object" && address ? address.port : candidate)
      })
    })
  return (async () => {
    if (port === 0) return attempt(0)
    let lastError: unknown = null
    for (let offset = 0; offset < PORT_PROBES; offset++) {
      try {
        return await attempt(port + offset)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error
        lastError = error
      }
    }
    throw lastError ?? new Error("没有可用端口")
  })()
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
}

export async function startStandalone(options: StandaloneOptions = {}): Promise<StandaloneHandle> {
  const staticDir = options.staticDir ?? path.dirname(fileURLToPath(import.meta.url))
  const token = randomBytes(24).toString("base64url")
  const connection = makeConnection(token)
  const ctx = { get: (name: string) => (name === "connection" ? connection : undefined) }

  await installDesktopSecretCodec()
  // 与插件版相同的初始化：建库、迁移、内置预设、演示服务/示例书稿。
  await ensureReady()

  const serveFile = (res: import("node:http").ServerResponse, file: string, extraHeaders: Record<string, string> = {}) => {
    let body: Buffer
    try {
      body = fs.readFileSync(path.join(staticDir, file))
    } catch {
      res.statusCode = 404
      res.end("Not Found")
      return
    }
    res.statusCode = 200
    res.setHeader("content-type", CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream")
    res.setHeader("cache-control", "no-store")
    for (const [key, value] of Object.entries(extraHeaders)) res.setHeader(key, value)
    res.end(body)
  }

  const server = createServer((req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname
    if (pathname === "/yanfield" || pathname.startsWith("/yanfield/")) {
      void handleHttp(ctx, req, res, "/yanfield").catch(() => {
        if (!res.headersSent) {
          res.statusCode = 500
          res.end("Internal Server Error")
        }
      })
      return
    }
    if (!hostAllowed(req.headers)) {
      res.statusCode = 403
      res.end("Forbidden")
      return
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405
      res.end("Method Not Allowed")
      return
    }
    if (pathname === "/" || pathname === "/index.html") {
      serveFile(res, "index.html", {
        "set-cookie": `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict`,
      })
      return
    }
    if (pathname === "/app.js") {
      serveFile(res, "app.js")
      return
    }
    if (pathname === "/icon.svg") {
      serveFile(res, "icon.svg")
      return
    }
    res.statusCode = 302
    res.setHeader("location", "/")
    res.end()
  })

  const startPort = options.port ?? DEFAULT_PORT
  const port = await listen(server, startPort)
  const url = `http://127.0.0.1:${port}/`
  if (options.open) openBrowser(url)

  const close = () =>
    new Promise<void>((resolve) => {
      const finish = () => {
        try {
          const db = getDb()
          db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
          db.close()
        } catch {
          /* 库可能尚未打开或已关闭 */
        }
        resolve()
      }
      server.close(finish)
      server.closeIdleConnections?.()
      setTimeout(() => server.closeAllConnections?.(), 1500).unref()
    })

  return { port, url, token, close }
}

/* ------------------------------ 直接运行时启动 ------------------------------ */

const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  const envPort = Number(process.env.YANFIELD_PORT ?? "")
  const port = Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : DEFAULT_PORT
  const open = process.env.YANFIELD_NO_OPEN !== "1" && !process.argv.includes("--no-open")
  startStandalone({ port, open })
    .then((handle) => {
      console.log("砚田 Yanfield · 独立本地版")
      console.log(`  地址    ${handle.url}`)
      console.log(`  书稿    ${getDbPath()}`)
      console.log("  模型    设置 → 模型服务：DeepSeek API Key / 本地 OpenAI 兼容端点 / 离线演示")
      console.log("  退出    Ctrl+C")
      const shutdown = () => {
        void handle.close().then(() => process.exit(0))
      }
      process.on("SIGINT", shutdown)
      process.on("SIGTERM", shutdown)
    })
    .catch((error) => {
      console.error("启动失败：", error instanceof Error ? error.message : error)
      process.exit(1)
    })
}