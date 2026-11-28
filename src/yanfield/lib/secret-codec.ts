/**
 * 可注入的密钥编解码接缝（默认恒等，不影响 DSH 插件版与浏览器形态）。
 *
 * 桌面版（Electron 主进程）由独立宿主注入 safeStorage 实现：
 * API Key 以 OS 级加密（Windows DPAPI / macOS Keychain）落盘，
 * 密文带 "enc:v1:" 前缀；读到无前缀的旧明文时原样返回，下次写入自动升级。
 * 领域代码只依赖本模块，不直接 import electron。
 */
export interface SecretCodec {
  encode(plain: string): string
  decode(stored: string): string
}

const identity: SecretCodec = {
  encode: (plain) => plain,
  decode: (stored) => stored,
}

let codec: SecretCodec = identity

export function setSecretCodec(next: SecretCodec | null): void {
  codec = next ?? identity
}

export function encodeSecret(plain: string): string {
  if (!plain) return plain
  try {
    return codec.encode(plain)
  } catch {
    return plain
  }
}

export function decodeSecret(stored: string): string {
  if (!stored) return stored
  try {
    return codec.decode(stored)
  } catch {
    return ""
  }
}