import { setLruEntry } from "./lru"

const avatarUrlCache = new Map<string, string>()

/**
 * 由提交作者邮箱推导头像 URL。
 * GitHub noreply 邮箱（12345+login@ / login@users.noreply.github.com）含登录名，直接取 GitHub 头像；
 * 其余邮箱走 Gravatar，无账号时回 GitHub 官方默认灰头像（与 GitHub 未设置头像一致）；空邮箱返回空串（由 AvatarView 回退）。
 */
export function avatarUrlForGitAuthor(email: string): string {
  const normalized = email.trim().toLowerCase()
  if (!normalized) return ""
  const cached = avatarUrlCache.get(normalized)
  if (cached !== undefined) return cached
  let result: string
  const noreply = normalized.match(
    /^(?:\d+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/
  )
  if (noreply) {
    result = `https://github.com/${noreply[1]}.png`
  } else {
    const data = Data.fromString(normalized)
    if (!data) return ""
    const hash = Crypto.md5(data).toHexString()
    // d 参数传 GitHub 默认头像：有 Gravatar 账号显示本人，无账号回 GitHub 同款灰头像
    const fallback = encodeURIComponent(
      "https://github.githubassets.com/images/gravatars/gravatar-user-420.png"
    )
    result = `https://www.gravatar.com/avatar/${hash}?s=64&d=${fallback}`
  }
  setLruEntry(avatarUrlCache, normalized, result, 500)
  return result
}

/** GitHub 已关联账号时优先使用真实头像，否则按作者邮箱回退。 */
export function resolvedGitAuthorAvatarUrl(
  email: string,
  githubAvatarUrl?: string
): string {
  return githubAvatarUrl?.trim() || avatarUrlForGitAuthor(email)
}

/** 从 GitHub remote URL 提取 owner/repo。非 github.com 地址返回 null。 */
export function githubRepoFromRemoteUrl(url: unknown): string | null {
  const raw = String(url ?? "").trim()
  if (!raw) return null

  let host = ""
  let path = ""
  const scpMatch = raw.match(/^[^@\s/]+@([^:\s/]+):(.+)$/)
  if (scpMatch) {
    host = scpMatch[1]
    path = scpMatch[2]
  } else {
    const protocolMatch = raw.match(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/]+)\/(.+)$/)
    if (!protocolMatch) return null
    host = protocolMatch[1].replace(/^[^@]+@/, "").split(":")[0]
    path = protocolMatch[2]
  }

  if (host.toLowerCase() !== "github.com") return null
  const normalized = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "")
  const parts = normalized.split("/")
  if (parts.length !== 2 || parts.some((part) => !part || /\s/.test(part))) {
    return null
  }
  return `${parts[0]}/${parts[1]}`
}

function sanitizeDisplayUrl(url: string): string {
  return url
    .replace(/"/g, "%22")
    .replace(/'/g, "%27")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\)/g, "%29")
}

export function resolveGitHubContentUrl(
  url: string,
  fullName: string,
  image: boolean,
  ref = "HEAD"
): string {
  const value = url.trim()
  if (!value) return value
  if (value.startsWith("#")) return sanitizeDisplayUrl(value)
  if (value.startsWith("//")) return sanitizeDisplayUrl("https:" + value)
  const schemeMatch = value.match(/^([a-z][a-z0-9+.-]*):/i)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (scheme === "https" || scheme === "http") {
      // GitHub README 中常见 https://github.com/owner/repo/blob/branch/path.png 图片链接，
      // 直接给 <img> 请求会返回 HTML 网页而非图片，自动改写为 raw.githubusercontent.com
      if (image) {
        const blobMatch = value.match(/^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/blob\/([^?#]+)/i)
        if (blobMatch) {
          return sanitizeDisplayUrl(`https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}`)
        }
      }
      return sanitizeDisplayUrl(value)
    }
    if (!image && scheme === "mailto") {
      return sanitizeDisplayUrl(value)
    }
    return "#"
  }
  const safeRef = (ref || "HEAD")
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .map((seg) => encodeURIComponent(seg))
    .join("/") || "HEAD"
  const encodeRelPath = (rel: string): string => {
    const m = rel.match(/^([^?#]*)([?#][\s\S]*)?$/)
    const p = m ? m[1] : rel
    const suffix = m?.[2] || ""
    const normalizedSegs: string[] = []
    for (const s of p.split("/")) {
      if (!s || s === ".") continue
      if (s === "..") {
        normalizedSegs.pop()
        continue
      }
      normalizedSegs.push(s)
    }
    const encoded = normalizedSegs
      .map((s) => {
        try {
          return encodeURIComponent(decodeURIComponent(s))
        } catch {
          return encodeURIComponent(s)
        }
      })
      .join("/")
    return encoded + suffix
  }
  if (value.startsWith("/")) {
    // 仓库 README 中的 /docs/demo.png 代表仓库根路径图片，映射到 raw；/user-attachments/ 等保留 github.com
    if (image && !/^\/(?:user-attachments|assets|images\/modules)\//i.test(value)) {
      return sanitizeDisplayUrl(
        `https://raw.githubusercontent.com/${fullName}/${safeRef}/${encodeRelPath(value.replace(/^\/+/, ""))}`
      )
    }
    return sanitizeDisplayUrl(`https://github.com${value}`)
  }
  const path = encodeRelPath(value.replace(/^\.\//, ""))
  const base = image
    ? `https://raw.githubusercontent.com/${fullName}/${safeRef}/`
    : `https://github.com/${fullName}/blob/${safeRef}/`
  return sanitizeDisplayUrl(base + path)
}

function sanitizeHtmlAttrUrl(rawUrl: string, isImage: boolean): string {
  const trimmed = decodeHtmlEntities(String(rawUrl || "")).trim()
  if (!trimmed) return "#"
  const compact = trimmed.replace(/[\x00-\x20\u00A0]+/g, "")
  const schemeMatch = compact.match(/^([a-z][a-z0-9+.-]*):/i)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (scheme === "https" || scheme === "http") return trimmed
    if (!isImage && scheme === "mailto") return trimmed
    if (isImage && scheme === "data") {
      if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|ico|avif);/i.test(compact)) {
        return trimmed
      }
      return "#"
    }
    return "#"
  }
  return trimmed
}

function extractImgMarkdown(tag: string, darkSrc?: string): string {
  const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i)
  if (!srcMatch) return ""
  const src = sanitizeHtmlAttrUrl(srcMatch[1], true)
  if (src === "#") return ""
  const altMatch = tag.match(/\balt=["']([^"']*)["']/i)
  const alt = altMatch ? altMatch[1] : ""
  // 严格排除百分比宽度（如 width="100%"），仅提取像素定宽（24~280px）作为小图标尺寸提示
  const widthMatch = tag.match(/\bwidth=["']?(\d+)(?:px)?(?=["'\s/>]|$)/i)
  const widthNum = widthMatch ? Number(widthMatch[1]) : 0
  const hints: string[] = []
  if (widthNum >= 24 && widthNum <= 280) {
    hints.push(`w=${widthNum}`)
  }
  if (darkSrc && darkSrc.trim()) {
    const safeDark = sanitizeHtmlAttrUrl(darkSrc, true)
    if (safeDark !== "#") {
      hints.push(`dark=${safeDark}`)
    }
  }
  if (hints.length > 0) {
    return `![${alt}](${src} "${hints.join(" ")}")`
  }
  return `![${alt}](${src})`
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    shy: "",
    nbsp: " ",
    amp: "&",
    lt: "<",
    gt: ">",
    quot: "\"",
    apos: "'",
    middot: "·",
    bull: "•",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    copy: "©",
    reg: "®",
    trade: "™",
    rarr: "→",
    larr: "←",
    harr: "↔",
  }
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (full, hex?: string, dec?: string, name?: string) => {
    if (hex) {
      const cp = parseInt(hex, 16)
      if (cp === 0x00ad) return ""
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    if (dec) {
      const cp = parseInt(dec, 10)
      if (cp === 173) return ""
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    if (name) {
      const key = name.toLowerCase()
      if (Object.prototype.hasOwnProperty.call(named, key)) return named[key]
    }
    return full
  })
}

function convertPictureTag(block: string): string {
  const imgMatch = block.match(/<img\b[^>]*\/?>/i)
  if (!imgMatch) return ""
  let darkSrc = ""
  const sourceRe = /<source\b[^>]*>/gi
  let sm: RegExpExecArray | null
  while ((sm = sourceRe.exec(block)) !== null) {
    const tag = sm[0]
    if (/prefers-color-scheme\s*:\s*dark/i.test(tag)) {
      const ss = tag.match(/\bsrcset=["']([^"']+)["']/i)
      if (ss && ss[1]) {
        darkSrc = ss[1].trim().split(/[\s,]+/)[0] || ""
        break
      }
    }
  }
  return extractImgMarkdown(imgMatch[0], darkSrc || undefined)
}

export interface ParsedGalleryCell {
  imageUrl?: string
  darkImageUrl?: string
  widthHint?: number
  title?: string
  subtitle?: string
  linkUrl?: string
  colspan?: number
}

const CELL_IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/
const CELL_LINK_RE = /\[([^\[\]]+)\]\((https?:\/\/[^)\s]+)\)/

function parseDarkHintFromTitle(title?: string): string | undefined {
  if (!title) return undefined
  const m = title.match(/\bdark=(\S+)/)
  return m ? m[1] : undefined
}

function parseWidthHintFromTitle(title?: string): number | undefined {
  if (!title) return undefined
  const m = title.match(/\bw=(\d+)\b/)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 24 && n <= 280 ? n : undefined
}

function stripInlineMarkdownMarks(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim()
}

function convertHtmlTables(markdown: string): string {
  // 匹配非嵌套的 HTML table（包含多列截图画廊与纯文字数据表）
  const converted = markdown.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_full, inner: string) => {
    const rows: Array<Array<{ isHeader: boolean; colspan: number; content: string }>> = []
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
    let trMatch: RegExpExecArray | null
    while ((trMatch = trRe.exec(inner)) !== null) {
      const cells: Array<{ isHeader: boolean; colspan: number; content: string }> = []
      const cellRe = /<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/gi
      let cm: RegExpExecArray | null
      while ((cm = cellRe.exec(trMatch[1])) !== null) {
        const isHeader = cm[1].toLowerCase() === "th"
        const attrs = cm[2] || ""
        const csMatch = attrs.match(/\bcolspan=["']?(\d+)["']?/i)
        const colspan = csMatch ? Math.max(1, Number(csMatch[1])) : 1
        const content = cm[3]
          .replace(/<\/?(?:thead|tbody|tfoot|colgroup|col|caption)\b[^>]*>/gi, "")
          .trim()
        cells.push({ isHeader, colspan, content })
      }
      if (cells.length > 0) rows.push(cells)
    }
    if (rows.length === 0) return ""

    const hasImage = rows.some((row) => row.some((c) => CELL_IMG_RE.test(c.content)))
    if (hasImage) {
      // 含图片的 HTML 表格：每行 <tr> 编码为独立画廊行标记，由 GitHubMarkdown 渲染为原生多列卡片网格
      const outLines: string[] = []
      for (const row of rows) {
        const galleryCells: ParsedGalleryCell[] = row.map((cell) => {
          const imgMatch = cell.content.match(CELL_IMG_RE)
          const imageUrl = imgMatch ? imgMatch[2] : undefined
          const darkImageUrl = imgMatch ? parseDarkHintFromTitle(imgMatch[3]) : undefined
          const widthHint = imgMatch ? parseWidthHintFromTitle(imgMatch[3]) : undefined
          const textOnly = cell.content
            .replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, "")
            .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
            .replace(/<[^>]+>/g, "")
            .trim()
          const textLines = textOnly
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean)
          let title: string | undefined
          let subtitle: string | undefined
          let linkUrl: string | undefined
          const titleLink = textLines[0]?.match(CELL_LINK_RE)
          if (titleLink) linkUrl = titleLink[2]
          if (!linkUrl) {
            const wrappedImgLink = cell.content.match(/\[!\[[^\]]*\]\([^)]+\)\]\((https?:\/\/[^)\s]+)\)/)
            if (wrappedImgLink) linkUrl = wrappedImgLink[1]
          }
          if (textLines.length === 1) {
            title = decodeHtmlEntities(stripInlineMarkdownMarks(textLines[0]))
          } else if (textLines.length >= 2) {
            title = decodeHtmlEntities(stripInlineMarkdownMarks(textLines[0]))
            subtitle = decodeHtmlEntities(textLines.slice(1).map(stripInlineMarkdownMarks).join(" "))
          }
          const item: ParsedGalleryCell = {}
          if (imageUrl) item.imageUrl = imageUrl
          if (darkImageUrl) item.darkImageUrl = darkImageUrl
          if (widthHint) item.widthHint = widthHint
          if (title) item.title = title
          if (subtitle) item.subtitle = subtitle
          if (linkUrl) item.linkUrl = linkUrl
          if (cell.colspan > 1) item.colspan = cell.colspan
          return item
        })
        if (galleryCells.some((c) => c.imageUrl || c.title || c.subtitle)) {
          outLines.push(`:::gh-gallery-row ${JSON.stringify(galleryCells)}`)
        }
      }
      return outLines.length > 0 ? `\n\n${outLines.join("\n\n")}\n\n` : ""
    }

    // 纯文字 HTML 表格：转换为标准 GFM Markdown 表格交由原生 Markdown 渲染
    const colCount = Math.max(...rows.map((r) => r.length))
    if (colCount === 0) return ""
    const formatRow = (row: Array<{ content: string }>) => {
      const padded: string[] = []
      for (let i = 0; i < colCount; i++) {
        const raw = row[i]?.content ?? ""
        const clean = raw
          .replace(/<[^>]+>/g, "")
          .replace(/\r?\n+/g, " ")
          .replace(/\|/g, "\\|")
          .trim()
        padded.push(clean || " ")
      }
      return `| ${padded.join(" | ")} |`
    }
    const headerRow = formatRow(rows[0])
    const sepRow = `| ${Array(colCount).fill("---").join(" | ")} |`
    const bodyRows = rows.slice(1).map(formatRow)
    return `\n\n${[headerRow, sepRow, ...bodyRows].join("\n")}\n\n`
  })
  // 清理任何未闭合或孤立残留的表格标签，防止裸露在屏幕上
  return converted.replace(/<\/?(?:table|thead|tbody|tfoot|tr|td|th|colgroup|col|caption)\b[^>]*>/gi, "\n")
}

function dedentHtmlLines(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => {
      // 保留有序/无序列表的嵌套缩进，仅清理 HTML 块残留的 4+ 空格前导缩进，避免被误判为缩进代码块
      if (/^[ \t]{4,}/.test(line) && !/^[ \t]+(?:[-*+]|\d+[.)])\s/.test(line)) {
        return line.trimStart()
      }
      return line
    })
    .join("\n")
}

function convertGitHubHtml(markdown: string): string {
  const hasHtmlWrapper = /<(?:div|p|center|section|article|header|footer|figure|details|summary|ul|ol|li)\b/i.test(markdown)
  const converted = markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<picture\b[^>]*>[\s\S]*?<\/picture>/gi, (block) => convertPictureTag(block))
    .replace(/<source\b[^>]*\/?>/gi, "")
    .replace(/<\/?(?:picture|center|section|article|header|footer|figure|figcaption|main|nav|small|sub|sup|mark|font)\b[^>]*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<hr\s*\/?>/gi, "\n\n---\n\n")
    .replace(/<(?:strong|b)(?:\s+[^>]*)?>([\s\S]*?)<\/(?:strong|b)>/gi, "**$1**")
    .replace(/<(?:em|i)(?:\s+[^>]*)?>([\s\S]*?)<\/(?:em|i)>/gi, "*$1*")
    .replace(/<(?:del|s|strike)(?:\s+[^>]*)?>([\s\S]*?)<\/(?:del|s|strike)>/gi, "~~$1~~")
    .replace(/<code(?:\s+[^>]*)?>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<kbd(?:\s+[^>]*)?>([\s\S]*?)<\/kbd>/gi, "`$1`")
    .replace(/<img\b[^>]*\/?>/gi, (tag) => extractImgMarkdown(tag))
    .replace(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => `[${inner.trim()}](${sanitizeHtmlAttrUrl(href, false)})`)
    .replace(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi, "\n\n> **$1**\n>\n")
    .replace(/<\/?details\b[^>]*>/gi, "\n")
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_match, body: string) =>
      `\n\n${body.trim().split("\n").map((line) => `> ${line.trimStart()}`).join("\n")}\n\n`
    )
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_match, level: string, body: string) =>
      `\n\n${"#".repeat(Number(level))} ${body.trim()}\n\n`
    )
    .replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (_match, body: string) => `\n\n${body.trim()}\n\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_match, body: string) => `\n- ${body.trim()}`)
    .replace(/<\/?(?:ul|ol|div|span)\b[^>]*>/gi, "\n")
  return hasHtmlWrapper ? dedentHtmlLines(converted) : converted
}

function normalizeGitHubAlerts(markdown: string): string {
  const labels: Record<string, string> = {
    NOTE: "**ℹ️ Note**",
    TIP: "**💡 Tip**",
    IMPORTANT: "**📌 Important**",
    WARNING: "**⚠️ Warning**",
    CAUTION: "**🚨 Caution**",
  }
  return markdown.replace(
    /^(\s*>\s*)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/gim,
    (_m, prefix: string, kind: string) => `${prefix}${labels[kind.toUpperCase()] || `**${kind}**`}`
  )
}

/** 将 GitHub Flavored Markdown 调整为原生 Markdown 组件可完整显示的形式。 */
export function githubMarkdownForDisplay(
  content: string,
  fullName: string,
  ref = "HEAD"
): string {
  const protectedCode: string[] = []
  const protect = (value: string) => {
    const index = protectedCode.push(value) - 1
    return `\u0000GITHUB_CODE_${index}\u0000`
  }

  let result = String(content || "")
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, protect)
    .replace(/`+[^`\n]*`+/g, protect)
  result = normalizeGitHubAlerts(convertGitHubHtml(result))
    .replace(
      /(!?)\[([^\[\]]*)\]\(([^)\s]+)(\s+["'][^"']*["'])?\)/g,
      (_match, image: string, label: string, url: string, title = "") => {
        const resolvedUrl = resolveGitHubContentUrl(url, fullName, image === "!", ref)
        const resolvedTitle =
          image === "!" && title
            ? title.replace(/\bdark=([^\s"']+)/g, (_dm, darkUrl: string) =>
                `dark=${resolveGitHubContentUrl(darkUrl, fullName, true, ref)}`
              )
            : title
        return `${image}[${label}](${resolvedUrl}${resolvedTitle})`
      }
    )
    // 处理嵌套带链接图片 [![alt](img)](href)，确保外层 href 同样走相对路径重写与危险协议拦截
    .replace(
      /\[(!\[[^\[\]]*\]\([^)]*\))\]\(([^)\s]+)(\s+["'][^"']*["'])?\)/g,
      (_match, innerImg: string, outerHref: string, outerTitle = "") => {
        const resolvedHref = resolveGitHubContentUrl(outerHref, fullName, false, ref)
        return `[${innerImg}](${resolvedHref}${outerTitle})`
      }
    )
  result = convertHtmlTables(result)
  // 在替换 #123 与 @user 前保护已有 Markdown 图片/链接与画廊标记，防止 alt 中的 "#1" 等被误拆
  const protectedLinks: string[] = []
  const protectLink = (value: string) => {
    const idx = protectedLinks.push(value) - 1
    return `\u0000GITHUB_LINK_${idx}\u0000`
  }
  result = result
    .replace(/^:::gh-gallery-row [^\n]*$/gm, protectLink)
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, protectLink)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, protectLink)
    .replace(/\[[^\]]*\]\([^)]*\)/g, protectLink)
  result = decodeHtmlEntities(result)
    .replace(/(^|[\s(])#(\d+)\b/g, `$1[#$2](https://github.com/${fullName}/issues/$2)`)
    .replace(/(^|[\s(])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)(?![\w/-])/g, "$1[@$2](https://github.com/$2)")
    .replace(/\u0000GITHUB_LINK_(\d+)\u0000/g, (_m, idx: string) => protectedLinks[Number(idx)] || "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  return result.replace(/\u0000GITHUB_CODE_(\d+)\u0000/g, (_match, index: string) =>
    protectedCode[Number(index)] || ""
  )
}

/** 判断当前登录用户对目标仓库是否拥有管理员权限（可修改简介、切可见性、删仓） */
export function canAdminRepo(
  repo: { ownerLogin?: string; permissions?: { admin: boolean; push: boolean; pull: boolean } } | null | undefined,
  fullName: string,
  currentLogin: string
): boolean {
  if (repo?.permissions) return Boolean(repo.permissions.admin)
  const owner = (repo?.ownerLogin || fullName.split("/")[0] || "").trim().toLowerCase()
  const me = currentLogin.trim().toLowerCase()
  return Boolean(owner && me && owner === me)
}

/** 判断当前登录用户对目标仓库是否拥有写入权限（已归档仓库只读，返回 false） */
export function canWriteRepo(
  repo: { ownerLogin?: string; archived?: boolean; permissions?: { admin: boolean; push: boolean; pull: boolean } } | null | undefined,
  fullName: string,
  currentLogin: string
): boolean {
  if (repo?.archived) return false
  if (repo?.permissions) return Boolean(repo.permissions.push || repo.permissions.admin)
  return canAdminRepo(repo, fullName, currentLogin)
}

export async function confirmVisibilityChange(fullName: string, targetPrivate: boolean): Promise<boolean> {
  return Dialog.confirm({
    title: targetPrivate ? "切换为私有仓库？" : "切换为公开仓库？",
    message: targetPrivate
      ? `将「${fullName}」设为私有后，未授权用户将无法访问。`
      : `将「${fullName}」设为公开后，任何人均可查看代码、提交和 Issue。`,
    confirmLabel: targetPrivate ? "设为私有" : "设为公开",
  })
}
