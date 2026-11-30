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
  if (avatarUrlCache.size >= 500) {
    const oldest = avatarUrlCache.keys().next().value
    if (oldest !== undefined) avatarUrlCache.delete(oldest)
  }
  avatarUrlCache.set(normalized, result)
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
  const safeRef = encodeURIComponent(ref || "HEAD")
  if (value.startsWith("/")) {
    // 仓库 README 中的 /docs/demo.png 代表仓库根路径图片，映射到 raw；/user-attachments/ 等保留 github.com
    if (image && !/^\/(?:user-attachments|assets|images\/modules)\//i.test(value)) {
      return sanitizeDisplayUrl(
        `https://raw.githubusercontent.com/${fullName}/${safeRef}/${value.replace(/^\/+/, "")}`
      )
    }
    return sanitizeDisplayUrl(`https://github.com${value}`)
  }
  const path = value.replace(/^\.\//, "")
  const base = image
    ? `https://raw.githubusercontent.com/${fullName}/${safeRef}/`
    : `https://github.com/${fullName}/blob/${safeRef}/`
  return sanitizeDisplayUrl(base + path)
}

function extractImgMarkdown(tag: string): string {
  const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i)
  if (!srcMatch) return ""
  const src = srcMatch[1]
  const altMatch = tag.match(/\balt=["']([^"']*)["']/i)
  const alt = altMatch ? altMatch[1] : ""
  const widthMatch = tag.match(/\bwidth=["']?(\d+)(?:px)?["']?/i)
  const widthNum = widthMatch ? Number(widthMatch[1]) : 0
  if (widthNum >= 24 && widthNum <= 280) {
    return `![${alt}](${src} "w=${widthNum}")`
  }
  return `![${alt}](${src})`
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
  const converted = markdown
    .replace(/<!--[\s\S]*?-->/g, "")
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
    .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => `[${inner.trim()}](${href})`)
    .replace(/<summary[^>]*>([\s\S]*?)<\/summary>/gi, "\n\n> **$1**\n>\n")
    .replace(/<\/?details[^>]*>/gi, "\n")
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_match, body: string) =>
      `\n\n${body.trim().split("\n").map((line) => `> ${line.trimStart()}`).join("\n")}\n\n`
    )
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_match, level: string, body: string) =>
      `\n\n${"#".repeat(Number(level))} ${body.trim()}\n\n`
    )
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_match, body: string) => `\n\n${body.trim()}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_match, body: string) => `\n- ${body.trim()}`)
    .replace(/<\/?(?:ul|ol|div|span)[^>]*>/gi, "\n")
  return dedentHtmlLines(converted)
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
      /(!?)\[([^\]]*)\]\(([^)\s]+)(\s+["'][^"']*["'])?\)/g,
      (_match, image: string, label: string, url: string, title = "") =>
        `${image}[${label}](${resolveGitHubContentUrl(url, fullName, image === "!", ref)}${title})`
    )
    .replace(/(^|[\s(])#(\d+)\b/g, `$1[#$2](https://github.com/${fullName}/issues/$2)`)
    .replace(/(^|[\s(])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)(?![\w/-])/g, "$1[@$2](https://github.com/$2)")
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

/** 判断当前登录用户对目标仓库是否拥有写入权限（可编辑/提交文件、增删分支、合并 PR、触发 Actions） */
export function canWriteRepo(
  repo: { ownerLogin?: string; permissions?: { admin: boolean; push: boolean; pull: boolean } } | null | undefined,
  fullName: string,
  currentLogin: string
): boolean {
  if (repo?.permissions) return Boolean(repo.permissions.push || repo.permissions.admin)
  return canAdminRepo(repo, fullName, currentLogin)
}
