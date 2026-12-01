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

/** 清洗纯文件名（不按 ?/# 截断，防止真实文件名如 app#2.zip 丢失扩展名） */
export function sanitizeDownloadFilename(rawName: string, fallback = "download.bin"): string {
  const trimmed = String(rawName || "").trim()
  if (!trimmed) return fallback
  const safe = trimmed
    .replace(/[\/\\:*?"<>|#\x00-\x1f]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120)
  return safe || fallback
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

function stripCrossOriginAuthHeaders(
  targetUrl: string,
  headers?: Record<string, string>
): Record<string, string> | undefined {
  if (!headers) return undefined
  if (API_ORIGIN_RE.test(targetUrl)) return { ...headers }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "authorization") continue
    out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** 检测已落盘的小体积二进制安装包是否实际为服务器返回的 HTML/JSON 错误页 */
function assertNotErrorPayload(filepath: string, filename: string): void {
  if (/\.(?:html?|json|txt|md|xml|csv)$/i.test(filename)) return
  try {
    if (typeof FileManager.statSync === "function") {
      const stat = FileManager.statSync(filepath)
      if (stat && typeof stat.size === "number" && stat.size > 4096) return
    }
    if (typeof FileManager.readAsStringSync === "function") {
      const sample = String(FileManager.readAsStringSync(filepath) || "").trim().slice(0, 240)
      if (/^(?:<!doctype\s+html|<html\b|\{\s*"message"\s*:\s*"Not Found")/i.test(sample)) {
        throw new Error("下载链接已失效或无访问权限（返回了错误页面）")
      }
    }
  } catch (e: any) {
    if (String(e?.message || "").includes("下载链接已失效")) throw e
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
  const safeHeaders = stripCrossOriginAuthHeaders(url, options?.headers)
  const tmpDir = FileManager.temporaryDirectory
  const uniquePrefix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
  const filepath = `${tmpDir}/${uniquePrefix}-${filename}`

  try {
    if (typeof BackgroundURLSession !== "undefined" && typeof BackgroundURLSession.startDownload === "function") {
      const task = BackgroundURLSession.startDownload({
        url,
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
      const res = await fetch(url, {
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
