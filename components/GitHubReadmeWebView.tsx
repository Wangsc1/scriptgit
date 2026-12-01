/**
 * components/GitHubReadmeWebView.tsx - GitHub 官方 HTML 原生无缝 README 渲染器（v2.48）
 *
 * - 直接渲染 GitHub REST API (`Accept: application/vnd.github.html+json`) 返回的官方成品 HTML
 * - 安全防护：入口剥离任何危险标签/事件属性，并为宿主引导脚本使用一次性随机 CSP Nonce（禁用 unsafe-inline 脚本）
 * - 支持子目录 README（如 docs/README.md）相对路径解析、含斜杠分支名私有仓图片鉴权内联与中文目录锚点解码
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

function resolveRawUrl(rawVal: string, fullName: string, branch: string, readmePath = "README.md"): string {
  const val = rawVal.trim()
  if (!val || val.startsWith("#") || /^data:image\//i.test(val)) return val
  if (val.startsWith("//")) return `https:${val}`
  if (/^https?:\/\//i.test(val)) {
    const blobMatch = val.match(/^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/blob\/([^?#]+)/i)
    if (blobMatch) {
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}`
    }
    return val
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(val)) return ""
  if (val.startsWith("/") && /^\/(?:user-attachments|assets|images\/modules)\//i.test(val)) {
    return `https://github.com${val}`
  }
  const safeRef = encodeSlashPreserved(branch || "HEAD") || "HEAD"
  const { path } = resolveRepoRelativePath(val, readmePath)
  return path ? `https://raw.githubusercontent.com/${fullName}/${safeRef}/${path}` : ""
}

function resolveLinkUrl(rawVal: string, fullName: string, branch: string, readmePath = "README.md"): string {
  const val = rawVal.trim()
  if (!val || val.startsWith("#")) return val
  if (/^(?:https?:|mailto:)/i.test(val)) return val
  if (val.startsWith("//")) return `https:${val}`
  // 拦截 javascript: / data: / vbscript: 等危险协议
  if (/^[a-z][a-z0-9+.-]*:/i.test(val)) return "#"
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
  return `https://github.com/${fullName}/blob/${safeRef}/${path}${suffix}`
}

/** 净化并重写 GitHub HTML API 返回片段（剥离危险标签/事件属性，重写相对图片与链接） */
export function sanitizeAndRewriteReadmeHtml(
  rawHtml: string,
  fullName: string,
  branch: string,
  readmePath = "README.md"
): string {
  const ref = (branch || "HEAD").trim()
  // 1. 双重防御：剥离任何 <script> / <iframe> / <object> / <embed> / <form> / <base> / <meta> 标签及内联 on*= 事件处理器
  let out = String(rawHtml || "")
    .replace(/<(script|iframe|object|embed|applet|form|base|meta|link)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/?(?:script|iframe|object|embed|applet|form|base|meta|link)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")

  // 2. 重写 <img> / <source> / <video> 的 src 与 srcset
  out = out.replace(/<(img|source|video)\b([^>]*)>/gi, (_tag, tagName: string, attrs: string) => {
    let nextAttrs = attrs.replace(
      /\bsrc=(["'])([^"']+)\1/gi,
      (_m, q: string, u: string) => `src=${q}${resolveRawUrl(u, fullName, ref, readmePath)}${q}`
    )
    nextAttrs = nextAttrs.replace(
      /\bsrcset=(["'])([^"']+)\1/gi,
      (_m, q: string, list: string) => {
        const rewritten = list
          .split(",")
          .map((entry) => {
            const parts = entry.trim().split(/\s+/)
            if (!parts[0]) return entry
            parts[0] = resolveRawUrl(parts[0], fullName, ref, readmePath)
            return parts.join(" ")
          })
          .join(", ")
        return `srcset=${q}${rewritten}${q}`
      }
    )
    return `<${tagName}${nextAttrs}>`
  })

  // 3. 重写 <a href="..."> 的相对链接并拦截危险协议
  out = out.replace(/<a\b([^>]*)>/gi, (_tag, attrs: string) => {
    const nextAttrs = attrs.replace(
      /\bhref=(["'])([^"']+)\1/gi,
      (_m, q: string, u: string) => `href=${q}${resolveLinkUrl(u, fullName, ref, readmePath)}${q}`
    )
    return `<a${nextAttrs}>`
  })
  return out
}

export { sanitizeAndRewriteReadmeHtml as rewriteGitHubReadmeHtml }

function generateCspNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  let out = ""
  for (let i = 0; i < 24; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return out
}

/** 构建完整的 GitHub 风格自适应 HTML 文档（CSP Nonce 锁死脚本、浅色/深色 Primer CSS、表格自适应与双向高度同步） */
export function buildGitHubReadmeDocument(bodyHtml: string, nonce = generateCspNonce()): string {
  const safeNonce = nonce.replace(/[^A-Za-z0-9_-]/g, "") || "scriptgitReadmeNonce"
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; script-src 'nonce-${safeNonce}'; font-src 'self' data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>
  :root {
    color-scheme: light dark;
    --fg-default: #1f2328;
    --fg-muted: #59636e;
    --accent: #0969da;
    --border: #d1d9e0;
    --border-muted: rgba(209, 217, 224, 0.7);
    --bg-subtle: #f6f8fa;
    --bg-code: rgba(175, 184, 193, 0.22);
    --alert-note: #0969da;
    --alert-tip: #1a7f37;
    --alert-important: #8250df;
    --alert-warning: #9a6700;
    --alert-caution: #d1242f;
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
      --fg-default: #f0f6fc;
      --fg-muted: #9198a1;
      --accent: #4493f8;
      --border: #3d444d;
      --border-muted: rgba(61, 68, 77, 0.7);
      --bg-subtle: rgba(255, 255, 255, 0.06);
      --bg-code: rgba(110, 118, 129, 0.32);
      --alert-note: #4493f8;
      --alert-tip: #3fb950;
      --alert-important: #ab7df8;
      --alert-warning: #d29922;
      --alert-caution: #f85149;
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
    overflow-y: hidden;
    background: transparent !important;
    color: var(--fg-default);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif;
    font-size: 15px;
    line-height: 1.62;
    word-wrap: break-word;
    -webkit-text-size-adjust: 100%;
  }
  #readme-root {
    display: flow-root;
    padding: 14px 16px 18px 16px;
    width: 100%;
    height: auto;
  }
  .markdown-body > *:first-child,
  #readme-root > *:first-child { margin-top: 0 !important; }
  .markdown-body > *:last-child,
  #readme-root > *:last-child { margin-bottom: 0 !important; }
  .anchor, a.anchor, .octicon-link { display: none !important; }
  .markdown-heading { margin-top: 22px; margin-bottom: 12px; }
  .markdown-heading:first-child { margin-top: 0; }
  .markdown-heading h1, .markdown-heading h2, .markdown-heading h3,
  .markdown-heading h4, .markdown-heading h5, .markdown-heading h6 { margin: 0; }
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
  a { color: var(--accent); text-decoration: none; }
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
  li { margin-bottom: 4px; }
  li > p { margin-bottom: 6px; }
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
  }
  pre {
    margin: 0 0 14px 0;
    padding: 12px 14px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    font-size: 13px;
    line-height: 1.48;
    background-color: var(--bg-subtle);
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
    min-width: 100%;
    width: max-content;
    margin-bottom: 14px;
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
<div id="readme-root">${bodyHtml}</div>
<script nonce="${safeNonce}">
(function () {
  var root = document.getElementById("readme-root");
  // 仅包裹最外层 table，保护嵌套子表格；百分比宽度排版表等分铺满，普通多列数据表支持流畅横滑
  var tables = Array.prototype.slice.call(root.querySelectorAll("table"));
  for (var i = 0; i < tables.length; i++) {
    var t = tables[i];
    if (t.parentElement && t.parentElement.closest && t.parentElement.closest("table")) continue;
    if (t.querySelector("td[width*='%'], th[width*='%'], td[colspan]")) {
      t.classList.add("layout-grid-table");
    }
    if (t.parentElement && t.parentElement.classList && t.parentElement.classList.contains("table-wrap")) continue;
    var wrap = document.createElement("div");
    wrap.className = "table-wrap";
    t.parentNode.insertBefore(wrap, t);
    wrap.appendChild(t);
  }

  var lastH = 0;
  var timer = null;
  function postHeightNow() {
    // 使用 offsetHeight 测量内容自然高度，不受 WebView 当前视口 frame 高度反向拉伸，确保折叠收起时能精准缩回
    var h = Math.ceil(root.offsetHeight || root.getBoundingClientRect().height || 0);
    if (h < 40) h = 40;
    if (Math.abs(h - lastH) >= 2) {
      lastH = h;
      try { window.webkit.messageHandlers.readmeHeight.postMessage(h); } catch (e) {}
    }
  }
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
        var decodedId = rawId;
        try { decodedId = decodeURIComponent(rawId); } catch (e) {}
        var el =
          document.getElementById(decodedId) ||
          document.getElementById("user-content-" + decodedId) ||
          document.getElementById(rawId) ||
          document.getElementById("user-content-" + rawId);
        if (el && el.closest) {
          var det = el.closest("details");
          while (det) {
            det.open = true;
            det = det.parentElement && det.parentElement.closest ? det.parentElement.closest("details") : null;
          }
          postHeightNow();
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
          result = result.split(rawUrl).join(dataUrl)
        }
      })
    )
  }
  return result
}

export function GitHubReadmeWebView({
  html,
  fullName,
  branch,
  readmePath = "README.md",
  isPrivate = false,
  onImageTap,
  onLinkTap,
}: {
  html: string
  fullName: string
  branch: string
  readmePath?: string
  isPrivate?: boolean
  onImageTap?: (url: string) => void
  onLinkTap?: (url: string) => void
}) {
  const rewrittenHtml = useMemo(
    () => sanitizeAndRewriteReadmeHtml(html, fullName, branch, readmePath),
    [html, fullName, branch, readmePath]
  )
  const controller = useMemo(
    () =>
      new WebViewController({
        settings: {
          isScrollEnabled: false,
          bounces: false,
          showsHorizontalScrollIndicator: false,
          showsVerticalScrollIndicator: false,
          isOpaque: false,
          backgroundColor: "rgba(0,0,0,0)",
          underPageBackgroundColor: "rgba(0,0,0,0)",
        },
      }),
    [rewrittenHtml, isPrivate]
  )

  const [height, setHeight] = useState(220)
  const disposedRef = useRef(false)
  const loadedCtrlRef = useRef<WebViewController | null>(null)
  const onImageTapRef = useRef(onImageTap)
  onImageTapRef.current = onImageTap
  const onLinkTapRef = useRef(onLinkTap)
  onLinkTapRef.current = onLinkTap

  async function startLoad() {
    if (disposedRef.current || loadedCtrlRef.current === controller) return
    loadedCtrlRef.current = controller
    try {
      ;(controller as any).shouldAllowRequest = async (req: { url?: string; navigationType?: string }) => {
        const target = String(req?.url || "").trim()
        if (!target) return true
        if (req?.navigationType === "linkActivated") {
          onLinkTapRef.current?.(target)
          return false
        }
        return /^(?:about:(?:blank|srcdoc)(?:[?#]|$)|applewebdata:|https?:|data:image\/)/i.test(target)
      }
      await controller.addScriptMessageHandler("readmeHeight", (val: unknown) => {
        if (disposedRef.current) return
        const next = Math.ceil(Number(val || 0))
        if (Number.isFinite(next) && next >= 40) {
          setHeight((prev) => (Math.abs(prev - next) >= 2 ? next : prev))
        }
      })
      await controller.addScriptMessageHandler("openImage", (val: unknown) => {
        if (disposedRef.current) return
        const url = String(val || "").trim()
        if (url) onImageTapRef.current?.(url)
      })
      await controller.addScriptMessageHandler("openLink", (val: unknown) => {
        if (disposedRef.current) return
        const url = String(val || "").trim()
        if (url) onLinkTapRef.current?.(url)
      })
      let bodyHtml = rewrittenHtml
      if (isPrivate) {
        bodyHtml = await inlinePrivateRepoImages(bodyHtml, fullName, branch, () => disposedRef.current)
      }
      if (disposedRef.current) return
      await controller.loadHTML(buildGitHubReadmeDocument(bodyHtml), "about:blank")
    } catch {
      // 忽略页面关闭时的加载中断
    }
  }

  useEffect(() => {
    disposedRef.current = false
    loadedCtrlRef.current = null
    setHeight(220)
    const fallbackTimer = setTimeout(() => {
      void startLoad()
    }, 100)
    return () => {
      clearTimeout(fallbackTimer)
      disposedRef.current = true
      controller.dispose()
    }
  }, [controller])

  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", height }}
      listRowInsets={{ top: 0, bottom: 0, leading: 0, trailing: 0 }}
    >
      <WebView
        key={`readme-web-${fullName}-${branch}-${isPrivate ? "priv" : "pub"}-${rewrittenHtml.length}`}
        controller={controller}
        onAppear={() => void startLoad()}
        frame={{ maxWidth: "infinity", height }}
      />
    </VStack>
  )
}
