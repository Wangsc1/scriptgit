/**
 * services/fileDownloader.ts - App 内原生文件下载与系统保存面板（ShareSheet）
 *
 * 识别常见安装包/压缩包/文档下载直链（如 .apk、.ipa、.zip、.pdf 及 GitHub Releases 资产），
 * 通过 BackgroundURLSession 在 App 内带进度下载，再弹出系统原生 ShareSheet 保存或分享，不跳转 Safari。
 */

const DOWNLOADABLE_EXT_RE =
  /\.(?:apk|aab|ipa|zip|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|7z|rar|dmg|pkg|exe|msi|deb|rpm|appimage|bin|img|iso|pdf|epub|docx?|xlsx?|pptx?|mp3|m4a|flac|mp4|mov|mkv|wasm)(?:[?#]|$)/i

const GITHUB_RELEASE_ASSET_RE =
  /^https?:\/\/(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/releases\/download\/[^?#\s]+/i

/** 判断 URL 是否属于应直接在 App 内下载保存的二进制/安装包/文档文件直链 */
export function isDirectDownloadUrl(rawUrl: string): boolean {
  const url = String(rawUrl || "").trim()
  if (!/^https?:\/\//i.test(url)) return false
  // 排除 GitHub /blob/ 网页视图（它返回 HTML 页面而非原文件）
  if (/^https?:\/\/(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/(?:blob|tree)\//i.test(url)) {
    return false
  }
  if (GITHUB_RELEASE_ASSET_RE.test(url)) return true
  const pathPart = url.split(/[?#]/)[0]
  return DOWNLOADABLE_EXT_RE.test(pathPart)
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
  const safe = decoded
    .replace(/[^A-Za-z0-9._\-\u4e00-\u9fa5]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120)
  return safe || fallback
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
    ? extractDownloadFilename(options.filename)
    : extractDownloadFilename(url)
  const tmpDir = FileManager.temporaryDirectory
  const uniquePrefix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
  const filepath = `${tmpDir}/${uniquePrefix}-${filename}`

  try {
    if (typeof BackgroundURLSession !== "undefined" && typeof BackgroundURLSession.startDownload === "function") {
      const task = BackgroundURLSession.startDownload({
        url,
        destination: filepath,
        headers: options?.headers,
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
        task.onFinishDownload = (error: unknown) => {
          if (error) reject(error)
          else resolve()
        }
        task.resume()
      })
    } else {
      const res = await fetch(url, {
        method: "GET",
        headers: options?.headers,
        timeout: 60,
        debugLabel: "scriptgit file download",
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.data()
      FileManager.writeAsDataSync(filepath, data)
      options?.onProgress?.(1)
    }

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
