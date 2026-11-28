/**
 * 砚田独立版前端入口。与插件入口（client/index.tsx）并列：
 * - 整页挂载，无 Shadow DOM、无 DSH 插槽注册（浏览器原生查找/辅助功能可用）；
 * - 主题自理：本地存储 + 系统配色，不再监听宿主属性；
 * - 语言自理：本地存储优先，其次浏览器语言；window.__yanfieldSetLocale 可切换。
 * 应用本体（YanfieldApp）与样式（styles.generated.css）原样复用。
 */
import { createRoot } from "react-dom/client"
import css from "./styles.generated.css"
import { applyTheme, applyUiFont, getStoredTheme, getStoredUiFont, setThemeRoots, syncSurfaceTheme } from "@/lib/ui/theme"
import { setYanfieldPortal } from "@/lib/ui/portal"
import { installLocaleBridge, normalizeLocale, type YanfieldLocale } from "@/lib/i18n/core"
import { YanfieldApp } from "./app"

const LOCALE_KEY = "yanfield:locale"

function storedLocale(): YanfieldLocale | null {
  try {
    const raw = window.localStorage.getItem(LOCALE_KEY)
    return raw === "zh" || raw === "en" ? raw : null
  } catch {
    return null
  }
}

function detectLocale(): YanfieldLocale {
  return storedLocale() ?? normalizeLocale(typeof navigator !== "undefined" ? navigator.language : "zh")
}

let activeLocale: YanfieldLocale = detectLocale()
const localeListeners = new Set<() => void>()

function notifyLocale(): void {
  for (const listener of [...localeListeners]) {
    try {
      listener()
    } catch {
      /* 一个订阅者抛错不应影响其他组件 */
    }
  }
}

installLocaleBridge({
  getLocale: () => activeLocale,
  subscribe: (listener) => {
    localeListeners.add(listener)
    return () => {
      localeListeners.delete(listener)
    }
  },
})

/** 独立版的语言切换入口（设置 → 外观 → 界面语言调用）。传 "auto" 清除偏好、跟随浏览器。 */
;(window as unknown as Record<string, unknown>).__yanfieldSetLocale = (next: unknown) => {
  if (next === "auto") {
    try {
      window.localStorage.removeItem(LOCALE_KEY)
    } catch {
      /* ignore */
    }
    activeLocale = detectLocale()
    notifyLocale()
    return
  }
  const locale = normalizeLocale(typeof next === "string" ? next : "zh")
  activeLocale = locale
  try {
    window.localStorage.setItem(LOCALE_KEY, locale)
  } catch {
    /* 隐私模式可能没有 localStorage */
  }
  notifyLocale()
}

window.addEventListener("storage", (event) => {
  if (event.key !== LOCALE_KEY) return
  activeLocale = detectLocale()
  notifyLocale()
})

function boot(): void {
  // 独立页面没有宿主样式污染，CSS 直接进 document；
  // Tailwind v4 的 @property 在普通文档里正常注册，无需插件版的提升补丁。
  const style = document.createElement("style")
  style.textContent = css
  document.head.appendChild(style)

  const mount = document.createElement("div")
  mount.className = "yf-app"
  const portal = document.createElement("div")
  portal.className = "yf-portal"
  document.body.append(mount, portal)

  setThemeRoots([document.documentElement, mount, portal])
  setYanfieldPortal(portal)
  applyTheme(getStoredTheme(), false)
  applyUiFont(getStoredUiFont(), false)
  const media = window.matchMedia("(prefers-color-scheme: dark)")
  media.addEventListener("change", () => syncSurfaceTheme())

  document.title = "砚田 Yanfield"
  try {
    createRoot(mount).render(<YanfieldApp />)
  } catch (error) {
    mount.textContent = error instanceof Error ? error.message : "砚田界面没有挂上"
  }
}

boot()