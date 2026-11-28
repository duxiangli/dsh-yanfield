/**
 * 独立版冒烟测试：临时数据库 + 随机端口启动 dist/standalone/host.js，
 * 验证首页种 Cookie、无凭据 401、核心 API 可用、演示服务存在、作品增删闭环。
 * 与 scripts/smoke.mjs（插件版）并列，互不影响。
 */
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import assert from "node:assert/strict"
import http from "node:http"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-standalone-"))
process.env.YANFIELD_DB_PATH = path.join(dir, "smoke.db")
delete process.env.DEEPSEEK_API_KEY

const mod = await import(pathToFileURL(path.join(root, "dist", "standalone", "host.js")).href)
assert.equal(typeof mod.startStandalone, "function", "独立宿主没有导出 startStandalone")

const handle = await mod.startStandalone({ port: 0, open: false })
const api = (p) => `${handle.url}yanfield${p}`

try {
  // 首页：200 + 种会话 Cookie
  const home = await fetch(handle.url)
  assert.equal(home.status, 200)
  const html = await home.text()
  assert.ok(html.includes("/app.js"), "首页没有引用前端 bundle")
  const setCookie = home.headers.get("set-cookie") || ""
  const cookie = setCookie.split(";")[0]
  assert.ok(cookie.startsWith("yf_session="), "首页没有种会话 Cookie")
  const auth = { headers: { cookie } }

  // 静态产物
  const appJs = await fetch(`${handle.url}app.js`, auth)
  assert.equal(appJs.status, 200)

  // 无凭据 → 401；错误 Host → 403（fetch 禁止自定义 Host 头，用原始 http 请求验证）
  const denied = await fetch(api("/api/system"))
  assert.equal(denied.status, 401)
  const rebindingStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port: handle.port, path: "/yanfield/api/system", headers: { cookie, host: "evil.example.com" } },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
    req.on("error", reject)
    req.end()
  })
  assert.equal(rebindingStatus, 403)

  // 系统信息
  const system = await fetch(api("/api/system"), auth)
  assert.equal(system.status, 200)

  // 模型服务：无 DSH 桥时 harness 路由为空，演示服务必须在
  const harness = await (await fetch(api("/api/providers/harness"), auth)).json()
  assert.deepEqual(harness.routes, [])
  const providers = await (await fetch(api("/api/providers"), auth)).json()
  assert.ok(providers.items.some((item) => item.kind === "demo"), "缺少离线演示服务")

  // 作品增删闭环
  const created = await fetch(api("/api/novels"), {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ title: "冒烟测试作品" }),
  })
  assert.equal(created.status, 201)
  const novel = await created.json()
  assert.ok(novel.id)
  const list = await (await fetch(api("/api/novels"), auth)).json()
  assert.ok(list.items.some((item) => item.id === novel.id))
  const removed = await fetch(api(`/api/novels/${novel.id}`), { method: "DELETE", headers: { cookie } })
  assert.equal(removed.status, 200)

  // 设置可读
  const settings = await fetch(api("/api/settings"), auth)
  assert.equal(settings.status, 200)

  console.log("[yanfield-standalone] smoke OK")
} finally {
  await handle.close()
  await rm(dir, { recursive: true, force: true })
}