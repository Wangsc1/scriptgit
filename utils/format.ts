/**
 * utils/format.ts - 纯工具格式化函数（无副作用）
 */

/** oid 截短为前 7 位（类 GitHub 风格） */
export function shortOid(oid: string): string {
  return oid ? oid.substring(0, 7) : ""
}

/** ISO 时间字符串或毫秒时间戳 → 相对时间描述（如 "3 分钟前"） */
export function relativeTime(iso: string | number): string {
  if (iso === "" || iso == null) return ""
  const d = new Date(iso)
  const ts = d.getTime()
  if (!Number.isFinite(ts)) return ""
  const diff = Math.max(0, Date.now() - ts)
  const sec = Math.floor(diff / 1000)
  if (sec < 60) return "刚刚"
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天前`
  return d.toLocaleDateString()
}

/** 提取 commit message 的首行（标题） */
export function commitTitle(message: string): string {
  return message.split("\n")[0].trim()
}

/** 提取 commit message 首行之后的正文（补充说明） */
export function commitBody(message: string): string {
  const text = message || ""
  const idx = text.indexOf("\n")
  if (idx < 0) return ""
  return text.slice(idx + 1).trim()
}

/** 字节 → 人类可读大小（可空/负数返回空串，供列表元数据使用） */
export function formatBytes(bytes?: number): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/** 字节 → 人类可读大小（始终返回有效文本，0/负数/非有限数返回 "0 B"） */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const text = value >= 100 ? String(Math.round(value)) : value.toFixed(1)
  return `${text} ${units[unit]}`
}

/** ISO 8601 时间 → 美式短日期 M/D/YY（远端文件列表用） */
export function formatISODate(iso?: string): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (isNaN(date.getTime())) return ""
  return `${date.getMonth() + 1}/${date.getDate()}/${String(date.getFullYear()).slice(-2)}`
}
