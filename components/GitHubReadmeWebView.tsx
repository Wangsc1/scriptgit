/**
 * components/GitHubReadmeWebView.tsx - GitHub 官方 HTML 原生无缝 README 渲染器（v2.49）
 *
 * - 直接渲染 GitHub REST API (`Accept: application/vnd.github.html+json`) 返回的官方成品 HTML
 * - 安全防护：入口剥离任何危险标签/事件属性，并为宿主引导脚本使用一次性随机 CSP Nonce（禁用 unsafe-inline 脚本）
 * - 完整还原网页版交互：代码块右上角悬浮复制按钮（绿色对勾反馈）、标题锚点链接图标点击复制直链、
 *   #gh-dark-mode-only / #gh-light-mode-only 明暗双图、任务清单复选框、脚注、子目录相对路径与含斜杠分支私有仓图片内联
 * - 透明背景 + isScrollEnabled: false + ResizeObserver 测量真实 offsetHeight，展开/收起 <details> 双向精准自适应高度
 */

import {
  VStack,
  WebView,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { loadRepoImageDataUrl } from "../api/githubApi"

function safeDecode(seg: string): string {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function encodeSlashPreserved(value: string): string {
  return value
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(safeDecode(s)))
    .join("/")
}

function escapeHtmlAttr(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function stripControlAndDecode(raw: string): string {
  return decodeHtmlEntities(String(raw || "")).replace(/[\u0000-\u001f\u007f]+/g, "").trim()
}

function fnv1aHash(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (m, n) => {
      const cp = Number(n)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m
    })
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => {
      const cp = parseInt(h, 16)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m
    })
}

export interface ReadmeHeading {
  level: number
  id: string
  text: string
}

/** 从 GitHub 官方渲染的 README HTML 提取章节大纲（h1–h3），同时兼容新版同级兄弟 a.anchor 与旧版嵌套 a.anchor */
export function extractReadmeHeadings(rawHtml: string): ReadmeHeading[] {
  const html = String(rawHtml || "")
  const results: ReadmeHeading[] = []
  const re = /<h([1-3])\b([^>]*)>([\s\S]*?)<\/h\1>(?:\s*<a\b([^>]*)>[\s\S]*?<\/a>)?/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const level = Number(m[1])
    const attrs = m[2] || ""
    const inner = m[3] || ""
    const siblingAnchorAttrs = m[4] || ""
    const siblingHref =
      /\bclass=["'][^"']*\banchor\b/i.test(siblingAnchorAttrs)
        ? siblingAnchorAttrs.match(/\bhref=["']#([^"']+)["']/i)?.[1]
        : undefined
    const siblingId =
      /\bclass=["'][^"']*\banchor\b/i.test(siblingAnchorAttrs)
        ? siblingAnchorAttrs.match(/\bid=["']([^"']+)["']/i)?.[1]
        : undefined
    const innerHref = inner.match(/<a\b[^>]*class=["'][^"']*\banchor\b[^"']*["'][^>]*href=["']#([^"']+)["']/i)?.[1]
    const innerId = inner.match(/<a\b[^>]*id=["']([^"']+)["']/i)?.[1]
    const headingId = attrs.match(/\bid=["']([^"']+)["']/i)?.[1]
    const rawId = siblingHref || siblingId || innerHref || innerId || headingId || ""
    const cleanId = safeDecode(rawId).replace(/^user-content-/i, "").trim()
    const cleanText = decodeHtmlEntities(
      inner
        .replace(/<a\b[^>]*class=["'][^"']*\banchor\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi, "")
        .replace(/<[^>]+>/g, "")
    )
      .replace(/\s+/g, " ")
      .trim()
    if (cleanText && cleanId) {
      results.push({ level, id: cleanId, text: cleanText })
      if (results.length >= 60) break
    }
  }
  return results
}

/** 解析 GitHub 网页版 /blob/<ref>/<path>#<hash> 或 /tree/<ref>/<dir> 链接，支持含斜杠分支名 */
export function parseGitHubBlobOrTreeUrl(
  rawUrl: string,
  knownFullName?: string,
  knownBranch?: string
): { kind: "blob" | "tree"; fullName: string; ref: string; path: string; anchor?: string } | null {
  const match = String(rawUrl || "").trim().match(
    /^https?:\/\/(?:www\.)?github\.com\/([^/?#\s]+\/[^/?#\s]+)\/(blob|tree)\/([^?#\s]+)(?:\?[^#]*)?(?:#(.*))?$/i
  )
  if (!match) return null
  const fullName = `${safeDecode(match[1].split("/")[0])}/${safeDecode(match[1].split("/")[1])}`
  const kind = match[2].toLowerCase() as "blob" | "tree"
  const rest = match[3].replace(/^\/+|\/+$/g, "")
  const anchor = match[4] ? safeDecode(match[4]).trim() : undefined
  if (!rest) return null

  const branch = (knownBranch || "").trim()
  if (branch && (!knownFullName || fullName.toLowerCase() === knownFullName.toLowerCase())) {
    const candidates = [encodeSlashPreserved(branch), encodeURIComponent(branch), branch]
    for (const cand of candidates) {
      if (cand && rest === cand && kind === "tree") {
        return { kind, fullName, ref: branch, path: "", anchor }
      }
      if (cand && rest.startsWith(`${cand}/`)) {
        const subPath = rest.slice(cand.length + 1).split("/").map(safeDecode).join("/")
        return { kind, fullName, ref: branch, path: subPath, anchor }
      }
    }
  }

  const slash = rest.indexOf("/")
  if (slash < 0) {
    if (kind === "tree") return { kind, fullName, ref: safeDecode(rest), path: "", anchor }
    return null
  }
  const ref = safeDecode(rest.slice(0, slash))
  const subPath = rest.slice(slash + 1).split("/").map(safeDecode).join("/")
  if (!ref || (kind === "blob" && !subPath)) return null
  return { kind, fullName, ref, path: subPath, anchor }
}

/** 基于 README 所在路径（如 docs/README.md）解析并规范化仓库内相对路径（支持 ./ 与 ../） */
export function resolveRepoRelativePath(rawRel: string, readmePath = "README.md"): { path: string; suffix: string } {
  const match = rawRel.match(/^([^?#]*)([?#][\s\S]*)?$/)
  const pathname = match ? match[1] : rawRel
  const suffix = match?.[2] || ""

  const baseSegs = String(readmePath || "")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
  // 去掉文件名本身，保留所在子目录段
  if (baseSegs.length > 0) baseSegs.pop()

  const stack = pathname.startsWith("/") ? [] : [...baseSegs]
  for (const seg of pathname.split("/")) {
    if (!seg || seg === ".") continue
    if (seg === "..") {
      if (stack.length > 0) stack.pop()
    } else {
      stack.push(safeDecode(seg))
    }
  }
  const encodedPath = stack.map((s) => encodeURIComponent(s)).join("/")
  return { path: encodedPath, suffix }
}

/** 从 raw.githubusercontent.com 仓内图片 URL 精确还原分支与文件路径（兼容含斜杠分支名如 feat/v2 与 refs/heads/） */
export function parseRawGitHubRepoUrl(
  rawUrl: string,
  fullName: string,
  knownBranch?: string
): { ref: string; path: string } | null {
  const prefix = `https://raw.githubusercontent.com/${fullName}/`
  if (!rawUrl.toLowerCase().startsWith(prefix.toLowerCase())) return null
  let rest = rawUrl.slice(prefix.length).split(/[?#]/)[0]
  if (!rest) return null
  if (rest.startsWith("refs/heads/")) rest = rest.slice("refs/heads/".length)
  else if (rest.startsWith("refs/tags/")) rest = rest.slice("refs/tags/".length)

  const branch = (knownBranch || "").trim()
  if (branch) {
    const candidates = [
      encodeSlashPreserved(branch),
      encodeURIComponent(branch),
      branch,
    ]
    for (const cand of candidates) {
      if (cand && rest.startsWith(`${cand}/`)) {
        const rawPath = rest.slice(cand.length + 1)
        if (rawPath) {
          return {
            ref: branch,
            path: rawPath.split("/").map(safeDecode).join("/"),
          }
        }
      }
    }
  }

  const slash = rest.indexOf("/")
  if (slash <= 0) return null
  const ref = safeDecode(rest.slice(0, slash))
  const path = rest
    .slice(slash + 1)
    .split("/")
    .map(safeDecode)
    .join("/")
  return path ? { ref, path } : null
}

function extractGhModeHash(url: string): string {
  const m = String(url || "").match(/#gh-(?:dark|light)-mode-only$/i)
  return m ? m[0].toLowerCase() : ""
}

function resolveRawUrl(rawVal: string, fullName: string, branch: string, readmePath = "README.md"): string {
  const val = stripControlAndDecode(rawVal)
  if (!val || val.startsWith("#")) return val
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon|avif|hei[cf]|tiff?);base64,[a-z0-9+/=_-]+$/i.test(val)) {
    return val
  }
  if (val.startsWith("//")) return `https:${val}`
  if (/^https?:\/\//i.test(val)) {
    const blobMatch = val.match(/^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/blob\/([^?#]+)/i)
    if (blobMatch) {
      const modeHash = extractGhModeHash(val)
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}${modeHash}`
    }
    return val
  }
  const compactScheme = val.replace(/\s+/g, "")
  if (/^[a-z][a-z0-9+.-]*:/i.test(compactScheme)) return ""
  if (val.startsWith("/") && /^\/(?:user-attachments|assets|images\/modules)\//i.test(val)) {
    return `https://github.com${val}`
  }
  const safeRef = encodeSlashPreserved(branch || "HEAD") || "HEAD"
  const { path, suffix } = resolveRepoRelativePath(val, readmePath)
  const modeHash = extractGhModeHash(suffix)
  return path ? `https://raw.githubusercontent.com/${fullName}/${safeRef}/${path}${modeHash}` : ""
}

function resolveLinkUrl(rawVal: string, fullName: string, branch: string, readmePath = "README.md"): string {
  const val = stripControlAndDecode(rawVal)
  if (!val || val.startsWith("#")) return val
  if (/^(?:https?:|mailto:)/i.test(val)) return val
  if (val.startsWith("//")) return `https:${val}`
  // 拦截 javascript: / data: / vbscript: 等危险协议（含空白与实体混淆变体）
  const compactScheme = val.replace(/\s+/g, "")
  if (/^[a-z][a-z0-9+.-]*:/i.test(compactScheme)) return "#"
  // 以 /owner/repo/... 开头的站内根路径直接补齐 https://github.com
  if (val.startsWith("/")) {
    const lowerPrefix = `/${fullName.toLowerCase()}/`
    if (
      val.toLowerCase().startsWith(lowerPrefix) ||
      /^\/(?:topics|orgs|users|sponsors|settings|notifications|marketplace|features)\b/i.test(val)
    ) {
      return `https://github.com${val}`
    }
  }
  const safeRef = encodeSlashPreserved(branch || "HEAD") || "HEAD"
  const { path, suffix } = resolveRepoRelativePath(val, readmePath)
  const pathnamePart = val.split(/[?#]/)[0]
  const isDirLink = pathnamePart.endsWith("/") && path.length > 0
  return isDirLink
    ? `https://github.com/${fullName}/tree/${safeRef}/${path}${suffix}`
    : `https://github.com/${fullName}/blob/${safeRef}/${path}${suffix}`
}

/** 净化并重写 GitHub HTML API 返回片段（剥离危险标签/样式覆盖/事件属性，重写有引号与无引号相对图片与链接并转义属性） */
export function sanitizeAndRewriteReadmeHtml(
  rawHtml: string,
  fullName: string,
  branch: string,
  readmePath = "README.md"
): string {
  const ref = (branch || "HEAD").trim()
  // 1. 双重防御：循环剥离危险标签（防嵌套拼接绕过）及内联 on*= 事件属性（含 `/` 分隔变体）
  let out = String(rawHtml || "")
  for (let pass = 0; pass < 5; pass++) {
    const prev = out
    out = out
      .replace(/<(script|style|iframe|object|embed|applet|form|base|meta|link|foreignobject)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<\/?(?:script|style|iframe|object|embed|applet|form|base|meta|link|foreignobject)\b[^>]*>/gi, "")
    if (out === prev) break
  }
  out = out.replace(/(^|[\s/])on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "$1")

  // 2. 重写 <img> / <source> / <video> 的 src、srcset 与 poster（同时覆盖双引号、单引号与无引号写法）
  out = out.replace(/<(img|source|video)\b([^>]*)>/gi, (_tag, tagName: string, attrs: string) => {
    let ghModeAttr = ""
    let nextAttrs = attrs.replace(
      /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
      (_m, dq?: string, sq?: string, uq?: string) => {
        const raw = dq ?? sq ?? uq ?? ""
        const resolved = resolveRawUrl(raw, fullName, ref, readmePath)
        const modeHash = extractGhModeHash(resolved)
        if (tagName.toLowerCase() === "img" && modeHash) {
          ghModeAttr = modeHash === "#gh-dark-mode-only" ? ' data-gh-mode="dark"' : ' data-gh-mode="light"'
        }
        return `src="${escapeHtmlAttr(resolved)}"`
      }
    )
    nextAttrs = nextAttrs.replace(
      /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
      (_m, dq?: string, sq?: string, uq?: string) => {
        const list = dq ?? sq ?? uq ?? ""
        const rewritten = list
          .split(",")
          .map((entry) => {
            const parts = entry.trim().split(/\s+/)
            if (!parts[0]) return entry
            parts[0] = resolveRawUrl(parts[0], fullName, ref, readmePath)
            return parts.join(" ")
          })
          .join(", ")
        return `srcset="${escapeHtmlAttr(rewritten)}"`
      }
    )
    if (tagName.toLowerCase() === "video") {
      nextAttrs = nextAttrs.replace(
        /\bposter\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
        (_m, dq?: string, sq?: string, uq?: string) => {
          const raw = dq ?? sq ?? uq ?? ""
          return `poster="${escapeHtmlAttr(resolveRawUrl(raw, fullName, ref, readmePath))}"`
        }
      )
    }
    return `<${tagName}${nextAttrs}${ghModeAttr}>`
  })

  // 3. 重写 <a href="..."> 与 <area href="..."> 的相对链接并拦截危险协议（含 xlink:href）
  out = out.replace(/<(a|area)\b([^>]*)>/gi, (_tag, tagName: string, attrs: string) => {
    const nextAttrs = attrs.replace(
      /\b(xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
      (_m, xlinkPrefix: string | undefined, dq?: string, sq?: string, uq?: string) => {
        const raw = dq ?? sq ?? uq ?? ""
        const attrName = xlinkPrefix ? "xlink:href" : "href"
        return `${attrName}="${escapeHtmlAttr(resolveLinkUrl(raw, fullName, ref, readmePath))}"`
      }
    )
    return `<${tagName}${nextAttrs}>`
  })

  // 4. 净化其余标签上的 xlink:href（如 SVG 内部元素）防止危险协议逃逸
  out = out.replace(
    /\bxlink:href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
    (_m, dq?: string, sq?: string, uq?: string) => {
      const raw = dq ?? sq ?? uq ?? ""
      return `xlink:href="${escapeHtmlAttr(resolveLinkUrl(raw, fullName, ref, readmePath))}"`
    }
  )
  return out
}

export { sanitizeAndRewriteReadmeHtml as rewriteGitHubReadmeHtml }

function generateCspNonce(): string {
  try {
    const gCrypto = (globalThis as any).crypto
    if (gCrypto && typeof gCrypto.getRandomValues === "function") {
      const bytes = new Uint8Array(18)
      gCrypto.getRandomValues(bytes)
      let hex = ""
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, "0")
      }
      if (hex.length >= 24) return hex
    }
  } catch {
    // 继续尝试宿主 UUID
  }
  try {
    const u = (globalThis as any).UUID
    if (u && typeof u.string === "function") {
      const combined = `${u.string()}${u.string()}`.replace(/[^A-Za-z0-9]/g, "")
      if (combined.length >= 24) return combined.slice(0, 32)
    }
  } catch {
    // 回退随机串
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  let out = ""
  for (let i = 0; i < 32; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return out
}

/** 构建完整的 GitHub 风格自适应 HTML 文档（CSP Nonce 锁死脚本、浅色/深色 Primer CSS、表格自适应、代码块复制与锚点定位） */
export function buildGitHubReadmeDocument(
  bodyHtml: string,
  nonce = generateCspNonce(),
  initialAnchor?: string,
  scrollable = false
): string {
  const safeNonce = nonce.replace(/[^A-Za-z0-9_-]/g, "") || "scriptgitReadmeNonce"
  const safeAnchorJson = JSON.stringify(String(initialAnchor || "").trim())
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
  const isScrollableFlag = scrollable ? "true" : "false"
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; script-src 'nonce-${safeNonce}'; font-src 'self' data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>
  :root {
    color-scheme: light dark;
    --fg-default: #232323;
    --fg-muted: #636363;
    --accent: #161616;
    --border: #d9d9d9;
    --border-muted: rgba(217, 217, 217, 0.7);
    --bg-subtle: #f8f8f8;
    --code-bg-solid: #f8f8f8;
    --bg-code: rgba(184, 184, 184, 0.22);
    --copy-btn-bg: #f8f8f8;
    --anchor-flash: rgba(105, 105, 105, 0.14);
    --alert-note: #161616;
    --alert-tip: #545454;
    --alert-important: #505050;
    --alert-warning: #676767;
    --alert-caution: #242424;
    --pl-c: #59636e;
    --pl-k: #cf222e;
    --pl-s: #0a3069;
    --pl-en: #8250df;
    --pl-c1: #0550ae;
    --pl-v: #953800;
    --pl-ent: #116329;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --fg-default: #f6f6f6;
      --fg-muted: #989898;
      --accent: #ffffff;
      --border: #444444;
      --border-muted: rgba(68, 68, 68, 0.7);
      --bg-subtle: rgba(255, 255, 255, 0.06);
      --code-bg-solid: #282828;
      --bg-code: rgba(118, 118, 118, 0.32);
      --copy-btn-bg: #313131;
      --anchor-flash: rgba(147, 147, 147, 0.22);
      --alert-note: #ffffff;
      --alert-tip: #b9b9b9;
      --alert-important: #d7d7d7;
      --alert-warning: #bcbcbc;
      --alert-caution: #f0f0f0;
      --pl-c: #9198a1;
      --pl-k: #ff7b72;
      --pl-s: #a5d6ff;
      --pl-en: #d2a8ff;
      --pl-c1: #79c0ff;
      --pl-v: #ffa657;
      --pl-ent: #7ee787;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: auto !important;
    min-height: 0 !important;
    overflow-x: hidden;
    overflow-y: ${scrollable ? "visible" : "hidden"};
    background: transparent !important;
    color: var(--fg-default);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif;
    font-size: 15px;
    line-height: 1.62;
    word-wrap: break-word;
    -webkit-text-size-adjust: 100%;
    -webkit-user-select: text;
    user-select: text;
  }
  @media (prefers-color-scheme: light) {
    img[src$="#gh-dark-mode-only"], a[href$="#gh-dark-mode-only"], img[data-gh-mode="dark"] { display: none !important; }
  }
  @media (prefers-color-scheme: dark) {
    img[src$="#gh-light-mode-only"], a[href$="#gh-light-mode-only"], img[data-gh-mode="light"] { display: none !important; }
  }
  #readme-root {
    display: flow-root;
    padding: 14px 16px 18px 16px;
    width: 100%;
    height: auto;
    transition: opacity 0.12s ease-out;
  }
  @keyframes sg-readme-fallback-reveal {
    to { opacity: 1 !important; }
  }
  #readme-root.sg-pending-anchor {
    animation: sg-readme-fallback-reveal 0.01s linear 0.28s forwards;
  }
  .markdown-body > *:first-child,
  #readme-root > *:first-child { margin-top: 0 !important; }
  .markdown-body > *:last-child,
  #readme-root > *:last-child { margin-bottom: 0 !important; }
  .markdown-heading {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 22px;
    margin-bottom: 12px;
  }
  .markdown-heading:first-child { margin-top: 0; }
  .markdown-heading:has(> h1), .markdown-heading:has(> h2) {
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--border-muted);
  }
  .markdown-heading h1, .markdown-heading h2 {
    padding-bottom: 0;
    border-bottom: 0;
  }
  .markdown-heading h1, .markdown-heading h2, .markdown-heading h3,
  .markdown-heading h4, .markdown-heading h5, .markdown-heading h6 {
    margin: 0;
    flex: 1 1 auto;
    min-width: 0;
  }
  a.anchor {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--fg-muted);
    opacity: 0.72;
    padding: 2px 3px 2px 0;
    margin-right: 4px;
    vertical-align: middle;
    text-decoration: none;
    flex: 0 0 auto;
  }
  a.anchor:active { opacity: 1; color: var(--accent); }
  a.anchor svg.octicon-link {
    width: 15px;
    height: 15px;
    fill: currentColor;
    vertical-align: middle;
  }
  .anchor-highlight {
    background-color: var(--anchor-flash);
    border-radius: 6px;
    transition: background-color 0.8s ease;
  }
  h1, h2, h3, h4, h5, h6 {
    margin-top: 22px;
    margin-bottom: 12px;
    font-weight: 600;
    line-height: 1.28;
    color: var(--fg-default);
  }
  h1 { font-size: 1.65em; padding-bottom: 0.3em; border-bottom: 1px solid var(--border-muted); }
  h2 { font-size: 1.35em; padding-bottom: 0.25em; border-bottom: 1px solid var(--border-muted); }
  h3 { font-size: 1.15em; }
  h4 { font-size: 1.02em; }
  p { margin-top: 0; margin-bottom: 12px; }
  a { color: var(--accent); text-decoration: underline; text-underline-offset: 0.16em; }
  a:active { opacity: 0.65; }
  hr {
    height: 1px;
    padding: 0;
    margin: 20px 0;
    background-color: var(--border-muted);
    border: 0;
  }
  blockquote {
    margin: 0 0 14px 0;
    padding: 2px 14px;
    color: var(--fg-muted);
    border-left: 3.5px solid var(--border);
  }
  blockquote > :last-child { margin-bottom: 0; }
  ul, ol {
    margin-top: 0;
    margin-bottom: 12px;
    padding-left: 1.55em;
  }
  ul.contains-task-list {
    list-style: none;
    padding-left: 0.25em;
  }
  li.task-list-item {
    list-style: none;
  }
  li { margin-bottom: 4px; }
  li > p { margin-bottom: 6px; }
  dl { padding: 0; margin: 0 0 12px 0; }
  dl dt { font-weight: 600; font-style: italic; margin-top: 12px; }
  dl dd { padding: 0 14px; margin: 0 0 10px 0; }
  del { opacity: 0.72; }
  mark { background-color: rgba(128, 128, 128, 0.25); color: inherit; padding: 0.05em 0.2em; border-radius: 3px; }
  video { max-width: 100%; height: auto; border-radius: 8px; margin: 4px 0 12px 0; }
  section.footnotes {
    margin-top: 20px;
    padding-top: 10px;
    border-top: 1px solid var(--border-muted);
    font-size: 13px;
    color: var(--fg-muted);
  }
  img {
    max-width: 100%;
    height: auto;
    vertical-align: middle;
    border-style: none;
  }
  picture { display: inline-block; max-width: 100%; }
  div[align="center"], p[align="center"] { text-align: center; }
  div[align="center"] img, p[align="center"] img { margin: 2px; }
  code, tt {
    padding: 0.18em 0.38em;
    font-size: 86%;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    background-color: var(--bg-code);
    border-radius: 6px;
    overflow-wrap: anywhere;
  }
  pre {
    margin: 0 0 14px 0;
    padding: 12px 14px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    font-size: 13px;
    line-height: 1.48;
    background-color: var(--code-bg-solid);
    border: 1px solid var(--border-muted);
    border-radius: 8px;
  }
  pre code {
    padding: 0;
    background: transparent;
    font-size: 100%;
    white-space: pre;
  }
  .highlight { margin-bottom: 14px; }
  .highlight pre { margin-bottom: 0; }
  .code-block-wrap {
    position: relative;
    margin-bottom: 14px;
  }
  .code-block-wrap > pre {
    margin-bottom: 0;
    padding-right: 48px;
  }
  .code-copy-dock {
    position: absolute;
    top: 1px;
    right: 1px;
    padding: 6px 6px 6px 20px;
    border-radius: 0 7px 7px 0;
    background: linear-gradient(90deg, transparent 0%, var(--code-bg-solid) 34%, var(--code-bg-solid) 100%);
    pointer-events: none;
  }
  .code-copy-btn {
    pointer-events: auto;
    width: 30px;
    height: 30px;
    padding: 0;
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
    border: 1px solid var(--border-muted);
    background-color: var(--copy-btn-bg);
    color: var(--fg-muted);
    cursor: pointer;
    -webkit-appearance: none;
    appearance: none;
    -webkit-tap-highlight-color: transparent;
    transition: color 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
  }
  .code-copy-btn:active {
    transform: scale(0.92);
  }
  .code-copy-btn.copied {
    color: var(--alert-tip);
    border-color: var(--alert-tip);
  }
  .code-copy-btn svg {
    width: 15px;
    height: 15px;
    fill: currentColor;
    pointer-events: none;
  }
  .pl-c { color: var(--pl-c); }
  .pl-k { color: var(--pl-k); }
  .pl-s, .pl-pds { color: var(--pl-s); }
  .pl-en { color: var(--pl-en); }
  .pl-c1, .pl-s1 { color: var(--pl-c1); }
  .pl-v, .pl-smi { color: var(--pl-v); }
  .pl-ent { color: var(--pl-ent); }
  .table-wrap {
    width: 100%;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    margin-bottom: 14px;
  }
  table {
    border-spacing: 0;
    border-collapse: collapse;
    width: 100%;
    max-width: 100%;
    margin-bottom: 14px;
  }
  table.wide-data-table {
    min-width: 100%;
    width: max-content;
    max-width: none;
  }
  table.layout-grid-table {
    width: 100%;
    max-width: 100%;
    table-layout: fixed;
  }
  .table-wrap > table { margin-bottom: 0; }
  table th, table td {
    padding: 8px 10px;
    border: 1px solid var(--border);
    vertical-align: top;
    text-align: left;
    overflow-wrap: break-word;
    word-break: break-word;
  }
  table.compact-two-col th:first-child,
  table.compact-two-col td:first-child {
    width: 34%;
    white-space: normal;
  }
  table th {
    font-weight: 600;
    background-color: var(--bg-subtle);
  }
  table tr:nth-child(2n) {
    background-color: rgba(128, 128, 128, 0.04);
  }
  table td img { max-width: 100%; height: auto; }
  details {
    margin-bottom: 12px;
  }
  summary {
    cursor: pointer;
    font-weight: 500;
    margin-bottom: 8px;
    user-select: none;
    -webkit-user-select: none;
  }
  .markdown-alert {
    padding: 8px 14px;
    margin-bottom: 14px;
    border-left: 3.5px solid var(--border);
    border-radius: 4px;
    background-color: var(--bg-subtle);
  }
  .markdown-alert-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    margin-bottom: 6px;
  }
  .markdown-alert-title svg { fill: currentColor; }
  .markdown-alert-note { border-left-color: var(--alert-note); }
  .markdown-alert-note .markdown-alert-title { color: var(--alert-note); }
  .markdown-alert-tip { border-left-color: var(--alert-tip); }
  .markdown-alert-tip .markdown-alert-title { color: var(--alert-tip); }
  .markdown-alert-important { border-left-color: var(--alert-important); }
  .markdown-alert-important .markdown-alert-title { color: var(--alert-important); }
  .markdown-alert-warning { border-left-color: var(--alert-warning); }
  .markdown-alert-warning .markdown-alert-title { color: var(--alert-warning); }
  .markdown-alert-caution { border-left-color: var(--alert-caution); }
  .markdown-alert-caution .markdown-alert-title { color: var(--alert-caution); }
  input[type="checkbox"] { margin-right: 6px; }
  kbd {
    display: inline-block;
    padding: 2px 5px;
    font-size: 11px;
    line-height: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    border: 1px solid var(--border);
    border-radius: 5px;
    box-shadow: inset 0 -1px 0 var(--border);
    background: var(--bg-subtle);
  }
</style>
</head>
<body>
<div id="readme-root"${initialAnchor && scrollable ? ' class="sg-pending-anchor" style="opacity:0"' : ""}>${bodyHtml}</div>
<script nonce="${safeNonce}">
(function () {
  var root = document.getElementById("readme-root");
  var postHeightNow = function () {};
  // 仅包裹最外层 table，保护嵌套子表格；2–3 列表格默认 100% 宽度自然换行不截断文字，≥4 列宽数据表启用横滑
  var tables = Array.prototype.slice.call(root.querySelectorAll("table"));
  for (var i = 0; i < tables.length; i++) {
    var t = tables[i];
    if (t.parentElement && t.parentElement.closest && t.parentElement.closest("table")) continue;
    var firstRow = t.querySelector("tr");
    var colCount = firstRow ? firstRow.children.length : 0;
    if (t.querySelector("td[width*='%'], th[width*='%'], td[colspan]")) {
      t.classList.add("layout-grid-table");
    } else if (colCount >= 4) {
      t.classList.add("wide-data-table");
    } else if (colCount === 2) {
      t.classList.add("compact-two-col");
    }
    if (t.parentElement && t.parentElement.classList && t.parentElement.classList.contains("table-wrap")) continue;
    var wrap = document.createElement("div");
    wrap.className = "table-wrap";
    t.parentNode.insertBefore(wrap, t);
    wrap.appendChild(t);
  }

  // 补全章节标题左侧链接图标（GitHub HTML API 的 a.anchor 内部为空 span.octicon-link，注入官方 Octicon link SVG）
  var linkIconSvg = '<svg class="octicon-link" viewBox="0 0 16 16" aria-hidden="true"><path d="m7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z"></path></svg>';
  var anchors = Array.prototype.slice.call(root.querySelectorAll("a.anchor"));
  for (var aIdx = 0; aIdx < anchors.length; aIdx++) {
    var anc = anchors[aIdx];
    if (!anc.querySelector("svg")) {
      anc.innerHTML = linkIconSvg;
    }
    var headingBox = anc.closest ? anc.closest(".markdown-heading") : null;
    if (headingBox && anc.parentElement === headingBox) {
      headingBox.insertBefore(anc, headingBox.firstChild);
    }
  }

  var isScrollable = ${isScrollableFlag};
  function findAnchorElement(rawId) {
    var decodedId = rawId;
    try { decodedId = decodeURIComponent(rawId); } catch (e) {}
    var baseId = decodedId.replace(/^user-content-/i, "");
    var candidates = [decodedId, "user-content-" + decodedId, baseId, "user-content-" + baseId, rawId, "user-content-" + rawId];
    for (var c = 0; c < candidates.length; c++) {
      var idVal = candidates[c];
      if (!idVal) continue;
      var byId = document.getElementById(idVal);
      if (byId) return byId;
      var escaped = idVal.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"');
      try {
        var byName = document.querySelector('[name="' + escaped + '"]');
        if (byName) return byName;
      } catch (e) {}
    }
    return null;
  }

  function locateAnchor(rawId, instant) {
    if (!rawId) return false;
    try {
      var el = findAnchorElement(rawId);
      if (!el) return false;
      if (el.closest) {
        var det = el.closest("details");
        var openedAny = false;
        while (det) {
          det.open = true;
          openedAny = true;
          det = det.parentElement && det.parentElement.closest ? det.parentElement.closest("details") : null;
        }
        if (openedAny) postHeightNow();
      }
      var flashTarget = (el.closest && el.closest("h1,h2,h3,h4,h5,h6,.markdown-heading")) || el;
      var targetRect = flashTarget.getBoundingClientRect ? flashTarget.getBoundingClientRect() : null;
      if (targetRect && targetRect.height === 0 && targetRect.width === 0) {
        flashTarget = flashTarget.nextElementSibling || flashTarget.parentElement || flashTarget;
      }
      if (flashTarget.scrollIntoView) {
        try {
          flashTarget.scrollIntoView({ behavior: instant ? "auto" : "smooth", block: "start" });
        } catch (e) {
          try { flashTarget.scrollIntoView(true); } catch (e2) {}
        }
      }
      if (instant && flashTarget.getBoundingClientRect) {
        var rect = flashTarget.getBoundingClientRect();
        if (Math.abs(rect.top - 10) > 4) {
          var targetTop = Math.max(0, (window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0) + rect.top - 10);
          try { window.scrollTo(0, targetTop); } catch (e) {}
        }
      }
      if (flashTarget.classList) {
        flashTarget.classList.add("anchor-highlight");
        setTimeout(function () { flashTarget.classList.remove("anchor-highlight"); }, 1500);
      }
      return true;
    } catch (e) {
      return false;
    }
  }
  window.__scriptgitLocateAnchor = locateAnchor;

  var initialAnchor = ${safeAnchorJson};
  var userInteracted = false;
  if (isScrollable && initialAnchor) {
    var markInteracted = function () { userInteracted = true; };
    window.addEventListener("touchmove", markInteracted, { passive: true, once: true });
    window.addEventListener("wheel", markInteracted, { passive: true, once: true });
    // 首帧在两拍 RAF 内确保 WebKit 完成首次 layout 后瞬时定位，再揭开 visibility，避免先闪顶部
    var revealAtAnchor = function () {
      try {
        if (!userInteracted) locateAnchor(initialAnchor, true);
      } finally {
        if (root.classList) root.classList.remove("sg-pending-anchor");
        root.style.opacity = "1";
      }
    };
    locateAnchor(initialAnchor, true);
    requestAnimationFrame(function () {
      if (!userInteracted) locateAnchor(initialAnchor, true);
      requestAnimationFrame(revealAtAnchor);
    });
    setTimeout(revealAtAnchor, 90);
    setTimeout(function () {
      if (!userInteracted) locateAnchor(initialAnchor, true);
    }, 380);
    // 上方大图加载或推入动画结束后高度变化，在用户未主动拖动前静默锁回目标章节不漂移
    var relockOnMedia = function () {
      if (!userInteracted) locateAnchor(initialAnchor, true);
    };
    window.addEventListener("load", relockOnMedia);
    if (typeof ResizeObserver === "function") {
      var anchorRo = new ResizeObserver(relockOnMedia);
      anchorRo.observe(root);
      setTimeout(function () { try { anchorRo.disconnect(); } catch (e) {} }, 2500);
    }
    var initImgs = root.querySelectorAll("img");
    for (var ii = 0; ii < initImgs.length; ii++) {
      initImgs[ii].addEventListener("load", relockOnMedia);
    }
    setTimeout(function () { userInteracted = true; }, 2500);
  } else {
    root.style.opacity = "1";
  }

  // 为所有代码块（含 .highlight 与普通 <pre>）注入与 GitHub 网页版一致的右上角悬浮复制按钮
  var copyIconSvg = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path></svg>';
  var checkIconSvg = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"></path></svg>';
  var pres = Array.prototype.slice.call(root.querySelectorAll("pre"));
  for (var pIdx = 0; pIdx < pres.length; pIdx++) {
    var preEl = pres[pIdx];
    if (preEl.closest && preEl.closest(".code-block-wrap")) continue;
    var parentEl = preEl.parentElement;
    var holder = null;
    if (parentEl && parentEl.classList && parentEl.classList.contains("highlight")) {
      parentEl.classList.add("code-block-wrap");
      holder = parentEl;
    } else {
      holder = document.createElement("div");
      holder.className = "code-block-wrap";
      preEl.parentNode.insertBefore(holder, preEl);
      holder.appendChild(preEl);
    }
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-copy-btn";
    btn.setAttribute("aria-label", "复制代码");
    btn.innerHTML = copyIconSvg;
    (function (preNode, copyBtn, wrapNode) {
      var resetTimer = null;
      copyBtn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var clipOwner = wrapNode.closest ? wrapNode.closest("[data-snippet-clipboard-copy-content]") : null;
        var rawCode = clipOwner ? clipOwner.getAttribute("data-snippet-clipboard-copy-content") : null;
        if (rawCode == null) {
          rawCode = (preNode.textContent || "").replace(/\\n$/, "");
        }
        try { window.webkit.messageHandlers.copyCode.postMessage(rawCode); } catch (e) {}
        copyBtn.classList.add("copied");
        copyBtn.innerHTML = checkIconSvg;
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(function () {
          copyBtn.classList.remove("copied");
          copyBtn.innerHTML = copyIconSvg;
        }, 1800);
      });
    })(preEl, btn, holder);
    var dock = document.createElement("div");
    dock.className = "code-copy-dock";
    dock.appendChild(btn);
    holder.appendChild(dock);
  }

  if (!isScrollable) {
    var lastH = 0;
    var timer = null;
    postHeightNow = function () {
      // 使用 offsetHeight 测量内容自然高度，不受 WebView 当前视口 frame 高度反向拉伸，确保折叠收起时能精准缩回
      var h = Math.ceil(root.offsetHeight || root.getBoundingClientRect().height || 0);
      if (h < 40) h = 40;
      if (Math.abs(h - lastH) >= 2) {
        lastH = h;
        try { window.webkit.messageHandlers.readmeHeight.postMessage(h); } catch (e) {}
      }
    };
    function scheduleHeight() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(postHeightNow, 40);
    }

    if (typeof ResizeObserver === "function") {
      var ro = new ResizeObserver(scheduleHeight);
      ro.observe(root);
    }
    window.addEventListener("load", scheduleHeight);
    document.addEventListener("toggle", function () {
      postHeightNow();
      scheduleHeight();
    }, true);

    var imgs = root.querySelectorAll("img");
    for (var j = 0; j < imgs.length; j++) {
      imgs[j].addEventListener("load", scheduleHeight);
      imgs[j].addEventListener("error", scheduleHeight);
    }
    postHeightNow();
    setTimeout(postHeightNow, 150);
    setTimeout(postHeightNow, 500);
  }

  var imgExtRe = /\\.(?:png|jpe?g|gif|webp|bmp|svg|avif|hei[cf])(?:[?#]|$)/i;
  var badgeUrlRe = /shields\\.io|badgen\\.net|badge\\.fury\\.io|codecov\\.io|coveralls\\.io|trendshift\\.io|\\bworkflows\\/[^/]+\\/badge\\.svg/i;
  root.addEventListener("click", function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var img = target.closest("img");
    var a = target.closest("a");
    if (img) {
      var imgSrc = img.currentSrc || img.getAttribute("src") || "";
      var canonical = img.getAttribute("data-canonical-src") || "";
      var linkHref = a ? (a.getAttribute("href") || "") : "";
      var isBadge = badgeUrlRe.test(imgSrc) || badgeUrlRe.test(canonical);
      var isSelfImageLink = !linkHref || imgExtRe.test(linkHref) || linkHref === imgSrc;
      if (imgSrc && !isBadge && isSelfImageLink) {
        ev.preventDefault();
        try { window.webkit.messageHandlers.openImage.postMessage(imgSrc); } catch (e) {}
        return;
      }
    }
    if (a) {
      var href = a.getAttribute("href") || "";
      if (!href || href === "#") {
        ev.preventDefault();
        return;
      }
      if (href.charAt(0) === "#") {
        ev.preventDefault();
        var rawId = href.slice(1);
        var cleanAnchor = rawId;
        try { cleanAnchor = decodeURIComponent(rawId); } catch (e) {}
        cleanAnchor = cleanAnchor.replace(/^user-content-/i, "");
        if (a.classList && a.classList.contains("anchor")) {
          try { window.webkit.messageHandlers.copyAnchor.postMessage(cleanAnchor); } catch (e) {}
          return;
        }
        if (isScrollable) {
          locateAnchor(cleanAnchor);
        } else {
          // 首页内嵌 WebView 禁用内部滚动，交由宿主原生推入沉浸式可滚阅读页并秒跳至该锚点
          try { window.webkit.messageHandlers.openAnchor.postMessage(cleanAnchor); } catch (e) {}
        }
        return;
      }
      ev.preventDefault();
      try { window.webkit.messageHandlers.openLink.postMessage(href); } catch (e) {}
    }
  });
})();
</script>
</body>
</html>`
}

async function inlinePrivateRepoImages(
  html: string,
  fullName: string,
  branch: string,
  isCancelled: () => boolean
): Promise<string> {
  const prefix = `https://raw.githubusercontent.com/${fullName}/`
  const matches = new Set<string>()
  const re = new RegExp(`(${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^"'\\s,>]+)`, "gi")
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    matches.add(m[1])
    if (matches.size >= 40) break
  }
  if (matches.size === 0) return html
  let result = html
  const list = Array.from(matches)
  const replacements: Array<{ rawUrl: string; dataUrl: string }> = []
  // 每批最多并发 6 张，兼顾私有仓多图完整性与网络并发友好性
  for (let i = 0; i < list.length; i += 6) {
    if (isCancelled()) return result
    const batch = list.slice(i, i + 6)
    await Promise.allSettled(
      batch.map(async (rawUrl) => {
        if (isCancelled()) return
        const parsed = parseRawGitHubRepoUrl(rawUrl, fullName, branch)
        if (!parsed) return
        const dataUrl = await loadRepoImageDataUrl(fullName, parsed.ref || branch, parsed.path)
        if (dataUrl && !isCancelled()) {
          replacements.push({ rawUrl, dataUrl })
        }
      })
    )
  }
  // 按原 URL 长度降序替换，避免短 URL 前缀误替换带查询串或 hash 的长 URL
  replacements.sort((a, b) => b.rawUrl.length - a.rawUrl.length)
  for (const { rawUrl, dataUrl } of replacements) {
    result = result.split(rawUrl).join(dataUrl)
  }
  return result
}

export function GitHubReadmeWebView({
  html,
  fullName,
  branch,
  readmePath = "README.md",
  initialAnchor,
  scrollable = false,
  scrollRequest = null,
  isPrivate = false,
  onImageTap,
  onLinkTap,
  onCodeCopy,
  onAnchorCopy,
  onAnchorTap,
}: {
  html: string
  fullName: string
  branch: string
  readmePath?: string
  initialAnchor?: string
  scrollable?: boolean
  scrollRequest?: { anchor: string; seq: number } | null
  isPrivate?: boolean
  onImageTap?: (url: string) => void
  onLinkTap?: (url: string) => void
  onCodeCopy?: (code: string) => void
  onAnchorCopy?: (anchor: string) => void
  onAnchorTap?: (anchor: string) => void
}) {
  const rewrittenHtml = useMemo(
    () => sanitizeAndRewriteReadmeHtml(html, fullName, branch, readmePath),
    [html, fullName, branch, readmePath]
  )
  const controller = useMemo(
    () =>
      new WebViewController({
        settings: {
          isScrollEnabled: scrollable,
          bounces: scrollable,
          showsHorizontalScrollIndicator: false,
          showsVerticalScrollIndicator: scrollable,
          isOpaque: false,
          backgroundColor: "rgba(0,0,0,0)",
          underPageBackgroundColor: "rgba(0,0,0,0)",
        },
      }),
    [rewrittenHtml, isPrivate, initialAnchor, scrollable]
  )

  const [height, setHeight] = useState(220)
  const contentHash = useMemo(() => fnv1aHash(rewrittenHtml), [rewrittenHtml])
  const instanceIdRef = useRef(`${Date.now()}-${Math.floor(Math.random() * 100000)}`)
  const activeCtrlRef = useRef<WebViewController>(controller)
  activeCtrlRef.current = controller
  const disposedSetRef = useRef(new WeakSet<object>())
  const loadingSetRef = useRef(new WeakSet<object>())
  const loadedSetRef = useRef(new WeakSet<object>())
  const onImageTapRef = useRef(onImageTap)
  onImageTapRef.current = onImageTap
  const onLinkTapRef = useRef(onLinkTap)
  onLinkTapRef.current = onLinkTap
  const onCodeCopyRef = useRef(onCodeCopy)
  onCodeCopyRef.current = onCodeCopy
  const onAnchorCopyRef = useRef(onAnchorCopy)
  onAnchorCopyRef.current = onAnchorCopy
  const onAnchorTapRef = useRef(onAnchorTap)
  onAnchorTapRef.current = onAnchorTap

  async function startLoad(targetCtrl: WebViewController = controller) {
    const isStale = () =>
      disposedSetRef.current.has(targetCtrl as unknown as object) ||
      activeCtrlRef.current !== targetCtrl
    if (
      isStale() ||
      loadedSetRef.current.has(targetCtrl as unknown as object) ||
      loadingSetRef.current.has(targetCtrl as unknown as object)
    ) {
      return
    }
    loadingSetRef.current.add(targetCtrl as unknown as object)
    try {
      ;(targetCtrl as any).shouldAllowRequest = async (req: { url?: string; navigationType?: string }) => {
        const target = String(req?.url || "").trim()
        if (!target) return true
        if (req?.navigationType === "linkActivated") {
          if (!isStale()) onLinkTapRef.current?.(target)
          return false
        }
        return /^(?:about:(?:blank|srcdoc)(?:[?#]|$)|applewebdata:|https?:|data:image\/)/i.test(target)
      }
      const handlers: Promise<unknown>[] = [
        targetCtrl.addScriptMessageHandler("openImage", (val: unknown) => {
          if (isStale()) return
          const url = String(val || "").trim()
          if (url) onImageTapRef.current?.(url)
        }),
        targetCtrl.addScriptMessageHandler("openLink", (val: unknown) => {
          if (isStale()) return
          const url = String(val || "").trim()
          if (url) onLinkTapRef.current?.(url)
        }),
        targetCtrl.addScriptMessageHandler("copyCode", (val: unknown) => {
          if (isStale()) return
          const code = typeof val === "string" ? val : String(val ?? "")
          if (!code) return
          if (typeof Pasteboard !== "undefined" && typeof Pasteboard.setString === "function") {
            void Pasteboard.setString(code)
          }
          onCodeCopyRef.current?.(code)
        }),
        targetCtrl.addScriptMessageHandler("copyAnchor", (val: unknown) => {
          if (isStale()) return
          const anchor = String(val || "").trim()
          if (!anchor) return
          const isDefaultReadme = /^readme(?:\.[^/]+)?$/i.test(readmePath)
          const shareUrl = isDefaultReadme
            ? `https://github.com/${fullName}#${encodeURIComponent(anchor)}`
            : `https://github.com/${fullName}/blob/${encodeSlashPreserved(branch || "HEAD")}/${resolveRepoRelativePath(readmePath, "").path}#${encodeURIComponent(anchor)}`
          if (typeof Pasteboard !== "undefined" && typeof Pasteboard.setString === "function") {
            void Pasteboard.setString(shareUrl)
          }
          onAnchorCopyRef.current?.(anchor)
        }),
      ]
      if (!scrollable) {
        handlers.push(
          targetCtrl.addScriptMessageHandler("readmeHeight", (val: unknown) => {
            if (isStale()) return
            const next = Math.ceil(Number(val || 0))
            if (Number.isFinite(next) && next >= 40) {
              setHeight((prev) => (Math.abs(prev - next) >= 2 ? next : prev))
            }
          }),
          targetCtrl.addScriptMessageHandler("openAnchor", (val: unknown) => {
            if (isStale()) return
            const anchor = String(val || "").trim()
            if (anchor) onAnchorTapRef.current?.(anchor)
          })
        )
      }
      await Promise.all(handlers)
      let bodyHtml = rewrittenHtml
      if (isPrivate) {
        bodyHtml = await inlinePrivateRepoImages(bodyHtml, fullName, branch, isStale)
      }
      if (isStale()) return
      await targetCtrl.loadHTML(buildGitHubReadmeDocument(bodyHtml, undefined, initialAnchor, scrollable), "about:blank")
      loadedSetRef.current.add(targetCtrl as unknown as object)
    } catch {
      // 首帧未挂载或页面关闭中断：不写入 loadedSetRef，使后续 WebView.onAppear 可安全重试
    } finally {
      loadingSetRef.current.delete(targetCtrl as unknown as object)
    }
  }

  useEffect(() => {
    if (!scrollable || !scrollRequest?.anchor) return
    const expr = `window.__scriptgitLocateAnchor && window.__scriptgitLocateAnchor(${JSON.stringify(scrollRequest.anchor)})`
    void controller.evaluateJavaScript(expr).catch(() => {})
  }, [controller, scrollable, scrollRequest?.seq])

  useEffect(() => {
    const currentCtrl = controller
    setHeight(220)
    // 立即发起加载，避免等待延迟造成推入动画期间闪白；若首帧尚未 attach 则由 onAppear 无缝重试
    void startLoad(currentCtrl)
    return () => {
      disposedSetRef.current.add(currentCtrl as unknown as object)
      currentCtrl.dispose()
    }
  }, [controller])

  if (scrollable) {
    return (
      <WebView
        key={`readme-scroll-${instanceIdRef.current}-${fullName}-${branch}-${readmePath}-${initialAnchor || ""}-${isPrivate ? "priv" : "pub"}-${contentHash}`}
        controller={controller}
        onAppear={() => void startLoad()}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      />
    )
  }

  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", height }}
      listRowInsets={{ top: 0, bottom: 0, leading: 0, trailing: 0 }}
    >
      <WebView
        key={`readme-web-${fullName}-${branch}-${readmePath}-${isPrivate ? "priv" : "pub"}-${contentHash}`}
        controller={controller}
        onAppear={() => void startLoad()}
        frame={{ maxWidth: "infinity", height }}
      />
    </VStack>
  )
}
