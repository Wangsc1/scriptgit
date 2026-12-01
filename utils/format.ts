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

/** GitHub 风格紧凑数字缩写（如 999 → "999", 1000 → "1k", 60794 → "60.8k", 267312 → "267.3k"） */
export function formatCompactCount(count?: number): string {
  if (count == null || !Number.isFinite(count) || count < 0) return "0"
  if (count < 1000) return String(Math.floor(count))
  if (count < 999_950) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`
  }
  return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`
}

/** 估算 SF Pro 11pt Medium 单字符宽度（pt），用于精确紧凑折行 */
function estimateTopicCharWidth(ch: string): number {
  const code = ch.charCodeAt(0)
  if (code > 0x2e7f) return 11.2
  if (ch === "i" || ch === "l" || ch === "j" || ch === "t" || ch === "f" || ch === "1" || ch === "I" || ch === "." || ch === "|") {
    return 3.4
  }
  if (ch === "r" || ch === "-" || ch === "_" || ch === "(" || ch === ")") return 4.3
  if (ch === "m" || ch === "w") return 9.0
  if (ch === "M" || ch === "W") return 9.8
  if (code >= 65 && code <= 90) return 7.2
  return 6.2
}

/** 按卡片实际可用宽度（pt）将仓库 Topics 紧凑排布成多行，避免右侧大面积留白 */
export function packTopicRows(
  topics: string[],
  availableWidth = 320,
  pillPaddingH = 18,
  gap = 6
): string[][] {
  const limit = Math.max(180, availableWidth)
  const rows: string[][] = []
  let cur: string[] = []
  let used = 0
  for (const raw of topics) {
    const topic = String(raw || "").trim()
    if (!topic) continue
    let textW = 0
    for (let i = 0; i < topic.length; i++) {
      textW += estimateTopicCharWidth(topic[i])
    }
    const pillW = textW + pillPaddingH
    const nextUsed = cur.length > 0 ? used + gap + pillW : pillW
    if (cur.length > 0 && nextUsed > limit) {
      rows.push(cur)
      cur = [topic]
      used = pillW
    } else {
      cur.push(topic)
      used = nextUsed
    }
  }
  if (cur.length > 0) rows.push(cur)
  return rows
}
