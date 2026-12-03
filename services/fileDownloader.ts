/**
 * services/fileDownloader.ts - App 内原生文件下载与系统保存面板（ShareSheet）
 *
 * - 校验 HTTP 响应状态码与错误页特征，绝不把 404/403 HTML 错误页静默保存为 .apk/.zip
 * - 严格隔离 Authorization 请求头（仅允许发往 https://api.github.com 且重定向后自动剥离，绝不透传第三方存储域名）
 * - 分离纯文件名清洗与 URL 路径提取，保留含 #/? 的真实资产文件名扩展名
 */

const DOWNLOADABLE_EXT_RE =
  /\.(?:apk|aab|ipa|zip|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|7z|rar|dmg|pkg|exe|msi|deb|rpm|appimage|bin|img|iso|pdf|epub|docx?|xlsx?|pptx?|mp3|m4a|flac|mp4|mov|mkv|wasm)(?:[?#]|$)/i

const GITHUB_RELEASE_ASSET_RE =
  /^https?:\/\/(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/releases\/download\/[^?#\s]+/i

const API_ORIGIN_RE = /^https:\/\/api\.github\.com(?:\/|$)/i

/** 判断 URL 是否属于应直接在 App 内下载保存的二进制/安装包/文档文件直链 */
export function isDirectDownloadUrl(rawUrl: string): boolean {
  const url = String(rawUrl || "").trim()
  if (!/^https?:\/\//i.test(url)) return false
  if (/^https?:\/\/(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/(?:blob|tree)\//i.test(url)) {
    return false
  }
  if (GITHUB_RELEASE_ASSET_RE.test(url)) return true
  const pathPart = url.split(/[?#]/)[0]
  return DOWNLOADABLE_EXT_RE.test(pathPart)
}

/** 清洗纯文件名（不按 ?/# 截断，防止真实文件名如 app#2.zip 丢失扩展名；超长截断时保留扩展名） */
export function sanitizeDownloadFilename(rawName: string, fallback = "download.bin"): string {
  const trimmed = String(rawName || "").trim()
  if (!trimmed) return fallback
  const cleaned = trimmed
    .replace(/[\/\\:*?"<>|#\x00-\x1f]/g, "_")
    .replace(/^\.+/, "")
  if (!cleaned) return fallback
  if (cleaned.length <= 120) return cleaned
  const extMatch = cleaned.match(/(\.(?:tar\.(?:gz|xz|bz2)|[A-Za-z0-9]{1,16}))$/i)
  if (extMatch && extMatch[1].length < cleaned.length && extMatch[1].length <= 24) {
    const ext = extMatch[1]
    const stem = cleaned.slice(0, cleaned.length - ext.length)
    return stem.slice(0, Math.max(1, 120 - ext.length)) + ext
  }
  return cleaned.slice(0, 120) || fallback
}

/** 从下载 URL 提取干净的文件名 */
export function extractDownloadFilename(rawUrl: string, fallback = "download.bin"): string {
  const pathPart = String(rawUrl || "").trim().split(/[?#]/)[0]
  const lastSeg = pathPart.split("/").filter(Boolean).pop() || ""
  let decoded = lastSeg
  try {
    decoded = decodeURIComponent(lastSeg)
  } catch {
    // 忽略非标准百分号编码
  }
  return sanitizeDownloadFilename(decoded, fallback)
}

function hasAuthorizationHeader(headers?: Record<string, string>): boolean {
  if (!headers) return false
  return Object.keys(headers).some((k) => k.toLowerCase() === "authorization" && String(headers[k] || "").trim().length > 0)
}

function stripAuthorizationHeader(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "authorization") continue
    out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function stripCrossOriginAuthHeaders(
  targetUrl: string,
  headers?: Record<string, string>
): Record<string, string> | undefined {
  if (!headers) return undefined
  if (API_ORIGIN_RE.test(targetUrl)) return { ...headers }
  return stripAuthorizationHeader(headers)
}

function readHeaderValue(res: any, name: string): string | null {
  const headers = res?.headers
  if (!headers) return null
  const lower = name.toLowerCase()
  if (typeof headers.get === "function") {
    const val = headers.get(lower) || headers.get(name)
    return typeof val === "string" && val.trim() ? val.trim() : null
  }
  if (typeof headers.forEach === "function") {
    let found: string | null = null
    headers.forEach((value: any, key: any) => {
      if (!found && String(key).toLowerCase() === lower && value != null) {
        found = String(value).trim()
      }
    })
    if (found) return found
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v != null) {
      const s = String(v).trim()
      if (s) return s
    }
  }
  return null
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

function isZipMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  )
}

function isZipMagicText(text: string): boolean {
  if (text.length < 4) return false
  const c0 = text.charCodeAt(0)
  const c1 = text.charCodeAt(1)
  const c2 = text.charCodeAt(2)
  const c3 = text.charCodeAt(3)
  return (
    c0 === 0x50 &&
    c1 === 0x4b &&
    ((c2 === 0x03 && c3 === 0x04) ||
      (c2 === 0x05 && c3 === 0x06) ||
      (c2 === 0x07 && c3 === 0x08))
  )
}

function readHeadSample(
  filepath: string,
  fileSize: number | null,
  maxBytes = 2048
): { bytes?: Uint8Array; text?: string } {
  const fm = FileManager as any
  // 优先按字节流/Data 读取头部样本，避免整份超大文件解码为 UTF-8 字符串
  if (typeof fm.readAsBytesSync === "function" && (fileSize == null || fileSize <= 2 * 1024 * 1024)) {
    const raw = fm.readAsBytesSync(filepath)
    if (raw instanceof Uint8Array) {
      const head = raw.subarray(0, Math.min(raw.length, maxBytes))
      return { bytes: head, text: bytesToLatin1(head) }
    }
  }
  if (typeof fm.readAsDataSync === "function" && (fileSize == null || fileSize <= 2 * 1024 * 1024)) {
    const d = fm.readAsDataSync(filepath)
    if (d && typeof d.toUint8Array === "function") {
      const arr = d.toUint8Array()
      if (arr instanceof Uint8Array) {
        const head = arr.subarray(0, Math.min(arr.length, maxBytes))
        return { bytes: head, text: bytesToLatin1(head) }
      }
    }
    if (d && typeof d.toRawString === "function") {
      const s = String(d.toRawString("utf-8") || "")
      return { text: s.slice(0, maxBytes) }
    }
  }
  if (typeof FileManager.readAsStringSync === "function" && (fileSize == null || fileSize <= 512 * 1024)) {
    const s = String(FileManager.readAsStringSync(filepath) || "")
    return { text: s.slice(0, maxBytes) }
  }
  return {}
}

/** 检测已落盘的二进制文件头部是否实际为 HTML/JSON/XML 错误页，或 .zip 魔数非法 */
function assertNotErrorPayload(filepath: string, filename: string): void {
  if (/\.(?:html?|json|txt|md|xml|csv)$/i.test(filename)) return
  let fileSize: number | null = null
  try {
    if (typeof FileManager.statSync === "function") {
      const stat = FileManager.statSync(filepath)
      if (stat && typeof stat.size === "number") fileSize = stat.size
    }
  } catch {
    // 忽略 stat 异常，继续尝试读头部
  }

  let sample: { bytes?: Uint8Array; text?: string } = {}
  try {
    sample = readHeadSample(filepath, fileSize, 2048)
  } catch {
    // 非 UTF-8 纯二进制文件在 readAsStringSync 下可能抛解码异常，属合法二进制，放行
    return
  }

  const headText = sample.text ?? ""
  const trimmed = headText.replace(/^\uFEFF/, "").trimStart()
  if (/^(?:<!doctype\s+html\b|<html\b)/i.test(trimmed)) {
    throw new Error("下载链接已失效或无访问权限（返回了错误页面）")
  }
  if (trimmed.startsWith("{") && /"message"\s*:\s*"[^"]+"/i.test(trimmed)) {
    throw new Error("下载链接已失效或无访问权限（返回了 JSON 错误响应）")
  }
  if (/^(?:<\?xml\b[\s\S]{0,200}<Error\b|<Error\b[\s\S]{0,200}<Code>)/i.test(trimmed)) {
    throw new Error("下载链接已失效或无访问权限（存储服务返回了错误响应）")
  }

  if (/\.zip$/i.test(filename) && (fileSize == null || fileSize >= 4)) {
    if (sample.bytes && sample.bytes.length >= 4 && !isZipMagic(sample.bytes)) {
      throw new Error("下载链接已失效或无访问权限（文件不是有效的 ZIP 压缩包）")
    }
    if (!sample.bytes && headText.length >= 4 && !isZipMagicText(headText)) {
      throw new Error("下载链接已失效或无访问权限（文件不是有效的 ZIP 压缩包）")
    }
  }
}

/** 在 App 内下载文件并弹出 iOS 系统原生保存/分享面板（完成后自动清理临时文件） */
export async function downloadAndPresentFile(
  url: string,
  options?: {
    filename?: string
    headers?: Record<string, string>
    onProgress?: (progress: number) => void
  }
): Promise<{ filename: string }> {
  const filename = options?.filename
    ? sanitizeDownloadFilename(options.filename)
    : extractDownloadFilename(url)
  let targetUrl = url
  let safeHeaders = stripCrossOriginAuthHeaders(targetUrl, options?.headers)
  const tmpDir = FileManager.temporaryDirectory
  const uniquePrefix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
  const filepath = `${tmpDir}/${uniquePrefix}-${filename}`

  try {
    let writtenDirectly = false
    // 禁止将携带 Authorization 的 api.github.com 链接直接交给会自动跟随 302 的 BackgroundURLSession
    if (API_ORIGIN_RE.test(targetUrl) && hasAuthorizationHeader(safeHeaders)) {
      const probe = await fetch(targetUrl, {
        method: "GET",
        redirect: "manual",
        headers: safeHeaders,
        timeout: 60,
        debugLabel: "scriptgit api download redirect",
      })
      if (probe.status >= 300 && probe.status < 400) {
        const loc = readHeaderValue(probe, "location")
        if (!loc || !/^https:\/\//i.test(loc) || API_ORIGIN_RE.test(loc)) {
          throw new Error("下载重定向地址无效（已拦截跨源透传凭证）")
        }
        targetUrl = loc
        safeHeaders = stripAuthorizationHeader(safeHeaders)
      } else if (probe.ok) {
        if (typeof probe.data === "function") {
          const data = await probe.data()
          FileManager.writeAsDataSync(filepath, data)
          options?.onProgress?.(1)
          writtenDirectly = true
        } else if (typeof probe.url === "string" && /^https:\/\//i.test(probe.url) && !API_ORIGIN_RE.test(probe.url)) {
          targetUrl = probe.url
          safeHeaders = stripAuthorizationHeader(safeHeaders)
        } else {
          throw new Error("未能解析免鉴权下载直链（已拦截跨源透传凭证）")
        }
      } else {
        throw new Error(`HTTP ${probe.status}`)
      }
    }

    if (!writtenDirectly) {
      safeHeaders = stripCrossOriginAuthHeaders(targetUrl, safeHeaders)
      if (typeof BackgroundURLSession !== "undefined" && typeof BackgroundURLSession.startDownload === "function") {
        const task = BackgroundURLSession.startDownload({
          url: targetUrl,
          destination: filepath,
          headers: safeHeaders,
        })
        task.onProgress = (details: {
          totalBytesExpectedToWrite?: number
          totalBytesWritten?: number
          progress?: number
        }) => {
          if (!options?.onProgress) return
          if (details.totalBytesExpectedToWrite && details.totalBytesExpectedToWrite > 0 && details.totalBytesWritten != null) {
            options.onProgress(Math.max(0, Math.min(1, details.totalBytesWritten / details.totalBytesExpectedToWrite)))
          } else if (typeof details.progress === "number" && Number.isFinite(details.progress)) {
            options.onProgress(Math.max(0, Math.min(1, details.progress)))
          }
        }
        await new Promise<void>((resolve, reject) => {
          task.onFinishDownload = (error: unknown, details?: any) => {
            if (error) {
              reject(error)
              return
            }
            const statusCode = Number(details?.response?.statusCode ?? details?.statusCode ?? 0)
            if (statusCode >= 400) {
              reject(new Error(`HTTP ${statusCode}`))
              return
            }
            resolve()
          }
          task.resume()
        })
      } else {
        const res = await fetch(targetUrl, {
          method: "GET",
          headers: safeHeaders,
          timeout: 60,
          debugLabel: "scriptgit file download",
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.data()
        FileManager.writeAsDataSync(filepath, data)
        options?.onProgress?.(1)
      }
    }

    assertNotErrorPayload(filepath, filename)
    await ShareSheet.present([filepath])
    return { filename }
  } finally {
    try {
      if (FileManager.existsSync(filepath)) {
        FileManager.removeSync(filepath)
      }
    } catch {
      // 忽略临时文件清理异常
    }
  }
}

/** 将内存中的 UTF-8 文本或 Base64 字节写入临时文件并弹出 iOS 系统原生保存/分享面板（完成后自动清理） */
export async function presentLocalFilePayload(
  filename: string,
  payload: { text: string } | { base64: string }
): Promise<{ filename: string }> {
  const safeName = sanitizeDownloadFilename(filename)
  const tmpDir = FileManager.temporaryDirectory
  const uniquePrefix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
  const filepath = `${tmpDir}/${uniquePrefix}-${safeName}`
  try {
    const data =
      "text" in payload
        ? Data.fromRawString(payload.text, "utf-8")
        : Data.fromBase64String(payload.base64.replace(/\s/g, ""))
    if (!data) throw new Error("无法编码待保存的文件内容")
    FileManager.writeAsDataSync(filepath, data)
    await ShareSheet.present([filepath])
    return { filename: safeName }
  } finally {
    try {
      if (FileManager.existsSync(filepath)) {
        FileManager.removeSync(filepath)
      }
    } catch {
      // 忽略临时文件清理异常
    }
  }
}
