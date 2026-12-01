/**
 * components/GitHubMarkdown.tsx - GitHub 风格 Markdown 渲染组件
 *
 * - 采用 Scripting 原生 Markdown `theme="github"`（与 GitHub 官方客户端一致的标题分隔线、表格、代码块与引用）
 * - 支持将 shields.io 徽章渲染为原生双色胶囊并自动换行（解决 iOS 原生 Image 无法解码远程 SVG 徽章的问题）
 * - 支持识别 HTML `<img width="120">` 尺寸提示，让仓库 Logo 居中定宽圆角展示，而非拉伸铺满屏幕
 * - 独立截图/配图支持圆角与点击全屏查看；代码块内部完全保护不被拆分
 */

import {
  Button,
  HStack,
  Image,
  Markdown,
  RoundedRectangle,
  Text,
  VStack,
  useColorScheme,
  useMemo,
  type VirtualNode,
} from "scripting"
import { githubMarkdownForDisplay, type ParsedGalleryCell } from "../utils/github"
import { CARD_BORDER, SOFT_BG, formatCompactCount } from "../constants/theme"
import { COLOR_ACCENT, COLOR_LABEL, COLOR_ORANGE, COLOR_PURPLE, COLOR_SECONDARY_LABEL } from "../constants/colors"

const IMAGE_TOKEN_RE =
  /\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)\]\(([^)\s]+)\)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g

const STANDALONE_IMAGE_RE =
  /^[ \t]*(?:\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)\]\([^)\s]+\)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\))[ \t]*$/

const BADGE_URL_RE =
  /(?:img\.shields\.io|shields\.io\/|badgen\.net|badge\.fury\.io|codecov\.io\/.*badge|coveralls\.io\/repos|trendshift\.io\/api\/badge\/|actions\/workflows\/[^/]+\/badge\.svg|\/badge(?:\.(?:svg|png))?(?:\?|$))/i

const FENCE_RE = /^[ \t]*(```|~~~)/

const NAMED_BADGE_COLORS: Record<string, string> = {
  brightgreen: "#4c1",
  green: "#34c759",
  yellowgreen: "#a4a61d",
  yellow: "#dfb317",
  orange: "#fe7d37",
  red: "#e05d44",
  blue: "#007ec6",
  lightgrey: "#9f9f9f",
  lightgray: "#9f9f9f",
  grey: "#555555",
  gray: "#555555",
  blueviolet: "#8a2be2",
  purple: "#7a5af8",
  ff69b4: "#ff69b4",
  informational: "#007ec6",
  important: "#fe7d37",
  critical: "#e05d44",
  success: "#34c759",
  inactive: "#9f9f9f",
}

export interface RepoBadgeContext {
  fullName?: string
  stars?: number
  forks?: number
  latestRelease?: string
  license?: string
}

export interface ParsedBadge {
  label: string
  message: string
  color: string
  labelColor: string
  linkUrl?: string
  kind?: "pill" | "award"
}

export type MarkdownBlock =
  | { type: "markdown"; value: string }
  | { type: "image"; url: string; darkUrl?: string; widthHint?: number }
  | { type: "badges"; items: ParsedBadge[] }
  | { type: "gallery"; cells: ParsedGalleryCell[] }

function isBadgeUrl(url: string): boolean {
  return BADGE_URL_RE.test(url)
}

function normalizeBadgeColor(raw: string | undefined, fallback: string): string {
  const clean = (raw || "").trim().replace(/^#/, "")
  if (!clean) return fallback
  const lower = clean.toLowerCase()
  if (NAMED_BADGE_COLORS[lower]) return NAMED_BADGE_COLORS[lower]
  if (/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(clean)) return `#${clean}`
  return fallback
}

function decodeShieldText(raw: string): string {
  let text = raw
  try {
    text = decodeURIComponent(raw)
  } catch {
    // 保留原字符串
  }
  return text
    .replace(/--/g, "\u0001")
    .replace(/__/g, "\u0002")
    .replace(/_/g, " ")
    .replace(/\u0001/g, "-")
    .replace(/\u0002/g, "_")
    .trim()
}

/** 按十六进制背景色亮度自动选择高对比度文字色（避免亮黄绿等浅底配白字发虚） */
function contrastingBadgeTextColor(hex: string): string {
  const clean = hex.trim().replace(/^#/, "")
  let r = 0
  let g = 0
  let b = 0
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16)
    g = parseInt(clean[1] + clean[1], 16)
    b = parseInt(clean[2] + clean[2], 16)
  } else if (clean.length === 6) {
    r = parseInt(clean.slice(0, 2), 16)
    g = parseInt(clean.slice(2, 4), 16)
    b = parseInt(clean.slice(4, 6), 16)
  } else {
    return "white"
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.62 ? "#1c1c1e" : "white"
}

function parseQueryParams(queryStr: string): Record<string, string> {
  const params: Record<string, string> = {}
  for (const part of queryStr.split("&")) {
    const eq = part.indexOf("=")
    if (eq > 0) {
      const k = part.slice(0, eq).toLowerCase()
      const v = part.slice(eq + 1)
      try {
        params[k] = decodeURIComponent(v.replace(/\+/g, " "))
      } catch {
        params[k] = v
      }
    }
  }
  return params
}

/** 解析 shields.io（含 GitHub 动态星标/版本徽章）与 trendshift.io 奖牌卡为原生组件数据 */
export function parseShieldsBadge(
  url: string,
  alt = "",
  linkUrl?: string,
  ctx?: RepoBadgeContext
): ParsedBadge | null {
  // 1. Trendshift 榜单奖牌徽章
  if (/trendshift\.io\/api\/badge\//i.test(url)) {
    const queryIdx = url.indexOf("?")
    const params = queryIdx >= 0 ? parseQueryParams(url.slice(queryIdx + 1)) : {}
    const lang = params.language ? ` · ${params.language}` : ""
    const cleanAlt = alt.trim().replace(/^Trendshift\s*[:·-]?\s*/i, "")
    const title = cleanAlt || (/weekly/i.test(url) ? "Trending Repository of the Week" : "Trending Repository of the Day")
    return {
      label: `TRENDSHIFT${lang}`,
      message: title,
      color: "#6f42c1",
      labelColor: "#555555",
      linkUrl,
      kind: "award",
    }
  }

  // 2. Shields.io 静态徽章
  const m = url.match(/shields\.io\/badge\/([^?#]+)(?:\?([^#]*))?/i)
  if (m) {
    const spec = m[1]
    const params = parseQueryParams(m[2] || "")
    const masked = spec.replace(/--/g, "\u0001")
    const parts = masked.split("-").map((p) => p.replace(/\u0001/g, "--"))

    let label = ""
    let message = ""
    let color = "#007ec6"
    if (parts.length >= 3) {
      color = normalizeBadgeColor(parts[parts.length - 1], "#007ec6")
      label = decodeShieldText(parts[0])
      message = decodeShieldText(parts.slice(1, -1).join("--"))
    } else if (parts.length === 2) {
      color = normalizeBadgeColor(parts[1], "#007ec6")
      message = decodeShieldText(parts[0])
    } else if (parts.length === 1) {
      message = decodeShieldText(parts[0])
    }

    if (params.label) label = params.label
    if (params.message) message = params.message
    if (params.color) color = normalizeBadgeColor(params.color, color)
    const labelColor = normalizeBadgeColor(params.labelcolor, "#555555")

    if (!label && !message) return null
    return { label, message, color, labelColor, linkUrl, kind: "pill" }
  }

  // 3. Shields.io GitHub 动态徽章（利用当前仓库已加载的星标/版本/Fork/许可数据实时还原双色胶囊）
  const ghDyn = url.match(/shields\.io\/github\/(stars|forks|v\/release|release|license)\/([^/?#]+\/[^/?#]+)(?:\?([^#]*))?/i)
  if (ghDyn) {
    const metric = ghDyn[1].toLowerCase()
    const targetRepo = ghDyn[2].toLowerCase()
    const params = parseQueryParams(ghDyn[3] || "")
    const sameRepo = !ctx?.fullName || ctx.fullName.toLowerCase() === targetRepo
    const labelColor = normalizeBadgeColor(params.labelcolor, "#555555")
    if (metric === "stars" && sameRepo && typeof ctx?.stars === "number") {
      return {
        label: params.label || "Stars",
        message: formatCompactCount(ctx.stars),
        color: normalizeBadgeColor(params.color, "#007ec6"),
        labelColor,
        linkUrl,
        kind: "pill",
      }
    }
    if ((metric === "v/release" || metric === "release") && sameRepo && ctx?.latestRelease) {
      return {
        label: params.label || "Release",
        message: ctx.latestRelease,
        color: normalizeBadgeColor(params.color, "#fe7d37"),
        labelColor,
        linkUrl,
        kind: "pill",
      }
    }
    if (metric === "forks" && sameRepo && typeof ctx?.forks === "number") {
      return {
        label: params.label || "Forks",
        message: formatCompactCount(ctx.forks),
        color: normalizeBadgeColor(params.color, "#007ec6"),
        labelColor,
        linkUrl,
        kind: "pill",
      }
    }
    if (metric === "license" && sameRepo && ctx?.license && ctx.license !== "无") {
      return {
        label: params.label || "License",
        message: ctx.license,
        color: normalizeBadgeColor(params.color, "#fe7d37"),
        labelColor,
        linkUrl,
        kind: "pill",
      }
    }
  }

  if (!isBadgeUrl(url)) return null
  const cleanAlt = alt.trim()
  if (!cleanAlt) return null
  return { label: "", message: cleanAlt, color: "#007ec6", labelColor: "#555555", linkUrl, kind: "pill" }
}

function parseWidthHint(title?: string): number | undefined {
  if (!title) return undefined
  const m = title.match(/\bw=(\d+)\b/)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 24 && n <= 280 ? n : undefined
}

function parseDarkUrlHint(title?: string): string | undefined {
  if (!title) return undefined
  const m = title.match(/\bdark=(\S+)/)
  return m ? m[1] : undefined
}

const GALLERY_ROW_PREFIX = ":::gh-gallery-row "

function extractBadgesFromLine(line: string, ctx?: RepoBadgeContext): ParsedBadge[] | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  IMAGE_TOKEN_RE.lastIndex = 0
  const items: ParsedBadge[] = []
  let remainder = ""
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = IMAGE_TOKEN_RE.exec(trimmed)) !== null) {
    remainder += trimmed.slice(cursor, match.index)
    const alt = match[1] ?? match[5] ?? ""
    const url = match[2] ?? match[6] ?? ""
    const linkUrl = match[4]
    if (!isBadgeUrl(url)) return null
    const parsed = parseShieldsBadge(url, alt, linkUrl, ctx)
    if (parsed) items.push(parsed)
    cursor = match.index + match[0].length
  }
  remainder += trimmed.slice(cursor)
  // 若该行除徽章和空白/分隔符外还有其他正文，则不按纯徽章行拆分
  if (items.length === 0 || remainder.replace(/[\s·|•,/]+/g, "").length > 0) {
    return null
  }
  return items
}

const HEADING_LINE_RE = /^#{1,4}[ \t]+\S/
const TABLE_LINE_RE = /^\s*\|/
const QUOTE_LINE_RE = /^\s*>/
const LIST_CONT_RE = /^(?:[ \t]{2,}|\t)\S/

/**
 * 将超长纯 Markdown 块按标题与安全空行拆分为多个 ~1.6KB 小块，
 * 以便 SwiftUI List 原生按 Row 懒加载排版，避免 50KB+ 长 README 一次性锁死主线程。
 * 严格保护围栏代码块、表格、引用块和缩进列表不被从中间截断。
 */
export function splitLongMarkdownText(text: string, targetChars = 1600): string[] {
  if (text.length <= Math.max(2400, targetChars + 800)) return [text]
  const lines = text.split("\n")
  const chunks: string[] = []
  let current: string[] = []
  let currentLen = 0
  let activeFence: string | null = null

  const flush = () => {
    const joined = current.join("\n").trim()
    if (joined) chunks.push(joined)
    current = []
    currentLen = 0
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = line.match(FENCE_RE)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!activeFence) activeFence = marker
      else if (activeFence === marker) activeFence = null
      current.push(line)
      currentLen += line.length + 1
      continue
    }

    if (!activeFence) {
      // 遇到二级/三级等标题且当前块已达最小体积时，按章节边界自然切分
      if (HEADING_LINE_RE.test(line) && currentLen >= 600) {
        flush()
      }
      current.push(line)
      currentLen += line.length + 1

      // 遇到顶层安全空行且已达目标大小时切分（保护表格、引用块、列表续行）
      if (line.trim() === "" && currentLen >= targetChars) {
        const prev = i > 0 ? lines[i - 1] : ""
        const next = i + 1 < lines.length ? lines[i + 1] : ""
        const inQuote = QUOTE_LINE_RE.test(prev) && QUOTE_LINE_RE.test(next)
        const inTable = TABLE_LINE_RE.test(prev) && TABLE_LINE_RE.test(next)
        const inListCont = LIST_CONT_RE.test(next)
        if (!inQuote && !inTable && !inListCont) {
          flush()
        }
      }
      continue
    }

    current.push(line)
    currentLen += line.length + 1
  }

  flush()
  return chunks.length > 0 ? chunks : [text]
}

/** 按代码块安全的方式，将独立徽章行与非徽章图片行拆分为结构化渲染块，并可选对长文本按章节分块。 */
export function splitMarkdownBlocks(
  markdown: string,
  splitLongText = false,
  badgeContext?: RepoBadgeContext
): MarkdownBlock[] {
  const lines = markdown.split("\n")
  const blocks: MarkdownBlock[] = []
  let buffer: string[] = []
  let pendingBadges: ParsedBadge[] = []
  let activeFence: string | null = null

  const flushText = () => {
    const text = buffer.join("\n").trim()
    if (text) {
      if (splitLongText) {
        for (const piece of splitLongMarkdownText(text)) {
          blocks.push({ type: "markdown", value: piece })
        }
      } else {
        blocks.push({ type: "markdown", value: text })
      }
    }
    buffer = []
  }

  const flushBadges = () => {
    if (pendingBadges.length > 0) {
      blocks.push({ type: "badges", items: pendingBadges })
      pendingBadges = []
    }
  }

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE)
    if (fenceMatch) {
      flushBadges()
      const marker = fenceMatch[1]
      if (!activeFence) activeFence = marker
      else if (activeFence === marker) activeFence = null
      buffer.push(line)
      continue
    }

    if (!activeFence) {
      const trimmedLine = line.trim()
      if (trimmedLine.startsWith(GALLERY_ROW_PREFIX)) {
        try {
          const parsed = JSON.parse(trimmedLine.slice(GALLERY_ROW_PREFIX.length))
          if (Array.isArray(parsed) && parsed.length > 0) {
            flushBadges()
            flushText()
            blocks.push({ type: "gallery", cells: parsed as ParsedGalleryCell[] })
            continue
          }
        } catch {
          // 忽略无法解析的画廊标记
        }
      }

      const badges = extractBadgesFromLine(line, badgeContext)
      if (badges) {
        flushText()
        pendingBadges.push(...badges)
        continue
      }
      if (!line.trim() && pendingBadges.length > 0) {
        // 允许连续徽章行之间隔空行合并展示
        continue
      }
      flushBadges()

      const imgMatch = line.match(STANDALONE_IMAGE_RE)
      const url = imgMatch ? imgMatch[2] || imgMatch[5] : ""
      const title = imgMatch ? imgMatch[3] || imgMatch[6] : undefined
      if (url && !isBadgeUrl(url)) {
        flushText()
        blocks.push({
          type: "image",
          url,
          darkUrl: parseDarkUrlHint(title),
          widthHint: parseWidthHint(title),
        })
        continue
      }
    }

    buffer.push(line)
  }

  flushText()
  flushBadges()
  return blocks
}

/** 按文本估算宽度把徽章拆分为多行居中展示（对齐 GitHub 官方客户端排版） */
function packBadgeRows(items: ParsedBadge[]): ParsedBadge[][] {
  const rows: ParsedBadge[][] = []
  let current: ParsedBadge[] = []
  let currentWeight = 0
  for (const item of items) {
    const weight = (item.label.length + item.message.length) + (item.label ? 6 : 4)
    if (current.length > 0 && currentWeight + weight > 42) {
      rows.push(current)
      current = []
      currentWeight = 0
    }
    current.push(item)
    currentWeight += weight
  }
  if (current.length > 0) rows.push(current)
  return rows
}

function openBadgeLink(url?: string) {
  if (!url || !/^https?:\/\//i.test(url)) return
  if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
    void Safari.openURL(url)
  }
}

function BadgePill({ badge }: { badge: ParsedBadge }) {
  const inner =
    badge.kind === "award" ? (
      <HStack
        alignment="center"
        spacing={8}
        padding={{ horizontal: 12, vertical: 7 }}
        background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.purple} />}
        overlay={
          <RoundedRectangle
            cornerRadius={10}
            stroke={{
              shapeStyle: { light: "rgba(111, 66, 193, 0.45)", dark: "rgba(191, 90, 242, 0.55)" },
              strokeStyle: { lineWidth: 1 },
            }}
          />
        }
        fixedSize
      >
        <Image systemName="medal.fill" font={16} foregroundStyle={COLOR_ORANGE} />
        <VStack alignment="leading" spacing={1}>
          {badge.label ? (
            <Text font={9} fontWeight="bold" foregroundStyle={COLOR_PURPLE} lineLimit={1}>
              {badge.label}
            </Text>
          ) : null}
          <Text font={12} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
            {badge.message}
          </Text>
        </VStack>
      </HStack>
    ) : (
      <HStack
        alignment="center"
        spacing={0}
        clipShape={{ type: "rect", cornerRadius: 4, style: "continuous" }}
        fixedSize
      >
        {badge.label ? (
          <Text
            font={11}
            fontWeight="medium"
            foregroundStyle={contrastingBadgeTextColor(badge.labelColor) as any}
            padding={{ horizontal: 7, vertical: 3.5 }}
            background={<RoundedRectangle cornerRadius={0} fill={badge.labelColor as any} />}
            lineLimit={1}
          >
            {badge.label}
          </Text>
        ) : null}
        <Text
          font={11}
          fontWeight="semibold"
          foregroundStyle={contrastingBadgeTextColor(badge.color) as any}
          padding={{ horizontal: 7, vertical: 3.5 }}
          background={<RoundedRectangle cornerRadius={0} fill={badge.color as any} />}
          lineLimit={1}
        >
          {badge.message}
        </Text>
      </HStack>
    )

  if (badge.linkUrl) {
    return (
      <Button buttonStyle="plain" action={() => openBadgeLink(badge.linkUrl)}>
        {inner}
      </Button>
    )
  }
  return inner
}

function BadgeGroup({ items }: { items: ParsedBadge[] }) {
  const pills = items.filter((b) => b.kind !== "award")
  const awards = items.filter((b) => b.kind === "award")
  const rows = packBadgeRows(pills)
  return (
    <VStack alignment="center" spacing={6} frame={{ maxWidth: "infinity", alignment: "center" }}>
      {rows.map((row, rowIdx) => (
        <HStack key={`brow-${rowIdx}`} alignment="center" spacing={6}>
          {row.map((badge, i) => (
            <BadgePill key={`b-${rowIdx}-${i}`} badge={badge} />
          ))}
        </HStack>
      ))}
      {awards.map((badge, i) => (
        <BadgePill key={`award-${i}`} badge={badge} />
      ))}
    </VStack>
  )
}

function MarkdownImage({
  url,
  darkUrl,
  widthHint,
  onTap,
}: {
  url: string
  darkUrl?: string
  widthHint?: number
  onTap?: (url: string) => void
}) {
  const scheme = useColorScheme()
  const activeUrl = scheme === "dark" && darkUrl ? darkUrl : url
  if (widthHint) {
    const cornerRadius = widthHint <= 150 ? Math.round(widthHint * 0.22) : 12
    return (
      <HStack alignment="center" frame={{ maxWidth: "infinity", alignment: "center" }}>
        <Image
          imageUrl={activeUrl}
          resizable={true}
          scaleToFit={true}
          aspectRatio={{ value: null, contentMode: "fit" }}
          frame={{ maxWidth: widthHint, maxHeight: widthHint }}
          clipShape={{ type: "rect", cornerRadius, style: "continuous" }}
          placeholder={<></>}
          onTapGesture={onTap ? () => onTap(activeUrl) : undefined}
        />
      </HStack>
    )
  }
  return (
    <Image
      imageUrl={activeUrl}
      resizable={true}
      scaleToFit={true}
      aspectRatio={{ value: null, contentMode: "fit" }}
      clipShape={{ type: "rect", cornerRadius: 8, style: "continuous" }}
      frame={{ maxWidth: "infinity", maxHeight: 320, alignment: "center" }}
      placeholder={<></>}
      onTapGesture={onTap ? () => onTap(activeUrl) : undefined}
    />
  )
}

function GalleryRowView({
  cells,
  onImageTap,
}: {
  cells: ParsedGalleryCell[]
  onImageTap?: (url: string) => void
}) {
  const scheme = useColorScheme()
  // 单行超过 3 列时自动按每行 2 列折行，保证手机窄屏不挤压
  const rows: ParsedGalleryCell[][] = []
  if (cells.length <= 3) {
    rows.push(cells)
  } else {
    for (let i = 0; i < cells.length; i += 2) {
      rows.push(cells.slice(i, i + 2))
    }
  }
  return (
    <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {rows.map((row, rowIdx) => {
        const isSingleWide = row.length === 1
        return (
          <HStack
            key={`gr-${rowIdx}`}
            alignment="top"
            spacing={8}
            frame={{ maxWidth: "infinity", alignment: "top" }}
          >
            {row.map((cell, cellIdx) => {
              const activeImg =
                scheme === "dark" && cell.darkImageUrl ? cell.darkImageUrl : cell.imageUrl
              const isIconCard = Boolean(cell.widthHint && cell.widthHint <= 120)
              const iconSize = isIconCard ? Math.min(64, Math.max(40, cell.widthHint!)) : 0
              return (
                <VStack
                  key={`gc-${rowIdx}-${cellIdx}`}
                  alignment={isIconCard ? "center" : "leading"}
                  spacing={6}
                  padding={isSingleWide ? 10 : 8}
                  frame={{ maxWidth: "infinity", alignment: isIconCard ? "center" : "leading" }}
                  background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.tile} />}
                  overlay={
                    <RoundedRectangle
                      cornerRadius={10}
                      stroke={{ shapeStyle: CARD_BORDER.subtle, strokeStyle: { lineWidth: 0.8 } }}
                    />
                  }
                >
                  {activeImg ? (
                    isIconCard ? (
                      <Image
                        imageUrl={activeImg}
                        resizable={true}
                        scaleToFit={true}
                        aspectRatio={{ value: null, contentMode: "fit" }}
                        clipShape={{ type: "rect", cornerRadius: Math.round(iconSize * 0.22), style: "continuous" }}
                        frame={{ width: iconSize, height: iconSize }}
                        placeholder={<></>}
                        onTapGesture={onImageTap ? () => onImageTap(activeImg) : undefined}
                      />
                    ) : (
                      <Image
                        imageUrl={activeImg}
                        resizable={true}
                        scaleToFit={true}
                        aspectRatio={{ value: null, contentMode: "fit" }}
                        clipShape={{ type: "rect", cornerRadius: 6, style: "continuous" }}
                        frame={{
                          maxWidth: "infinity",
                          maxHeight: isSingleWide ? 260 : row.length === 2 ? 150 : 105,
                          alignment: "center",
                        }}
                        placeholder={<></>}
                        onTapGesture={onImageTap ? () => onImageTap(activeImg) : undefined}
                      />
                    )
                  ) : null}
                  {cell.title ? (
                    cell.linkUrl ? (
                      <Button buttonStyle="plain" action={() => openBadgeLink(cell.linkUrl)}>
                        <Text
                          font={isSingleWide ? 14 : 12}
                          fontWeight="semibold"
                          foregroundStyle={COLOR_ACCENT}
                          multilineTextAlignment={isIconCard ? "center" : "leading"}
                        >
                          {cell.title}
                        </Text>
                      </Button>
                    ) : (
                      <Text
                        font={isSingleWide ? 14 : 12}
                        fontWeight="semibold"
                        foregroundStyle={COLOR_LABEL}
                        multilineTextAlignment={isIconCard ? "center" : "leading"}
                      >
                        {cell.title}
                      </Text>
                    )
                  ) : null}
                  {cell.subtitle ? (
                    <Text
                      font={isSingleWide ? 12 : 11}
                      foregroundStyle={COLOR_SECONDARY_LABEL}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                    >
                      {cell.subtitle}
                    </Text>
                  ) : null}
                </VStack>
              )
            })}
          </HStack>
        )
      })}
    </VStack>
  )
}

/** 渲染单个 Markdown 块 */
function renderMarkdownBlock(
  block: MarkdownBlock,
  index: number,
  onImageTap?: (url: string) => void
): VirtualNode {
  if (block.type === "badges") {
    return <BadgeGroup key={`badges-${index}`} items={block.items} />
  }
  if (block.type === "gallery") {
    return <GalleryRowView key={`gallery-${index}`} cells={block.cells} onImageTap={onImageTap} />
  }
  if (block.type === "image") {
    return (
      <MarkdownImage
        key={`img-${index}`}
        url={block.url}
        darkUrl={block.darkUrl}
        widthHint={block.widthHint}
        onTap={onImageTap}
      />
    )
  }
  return (
    <Markdown
      key={`md-${index}`}
      content={block.value}
      theme="github"
      useDefaultHighlighterTheme={true}
      scrollable={false}
    />
  )
}

/**
 * 供 SwiftUI List <Section> 直接内联使用：
 * 将长 README 拆分为多个无分隔线的原生 List Row，利用 UICollectionView 虚拟化懒排版，
 * 首屏只排版屏幕可见的前 ~2KB，避免长 README 进入后立即滑动时主线程掉帧。
 */
export function buildGitHubMarkdownListBlocks(
  rawContent: string,
  fullName: string,
  branch?: string,
  badgeContext?: RepoBadgeContext
): MarkdownBlock[] {
  const resolvedBranch = branch || "HEAD"
  const markdown = githubMarkdownForDisplay(rawContent, fullName, resolvedBranch)
  return splitMarkdownBlocks(markdown, true, badgeContext ? { fullName, ...badgeContext } : { fullName })
}

export function renderGitHubMarkdownListRows(
  blocks: MarkdownBlock[],
  onImageTap?: (url: string) => void
): VirtualNode[] {
  const total = blocks.length
  return blocks.map((block, index) => (
    <VStack
      key={`gh-md-row-${index}`}
      alignment="leading"
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      listRowSeparator="hidden"
      listRowInsets={{
        top: index === 0 ? 14 : 6,
        bottom: index === total - 1 ? 18 : 6,
        leading: 16,
        trailing: 16,
      }}
    >
      {renderMarkdownBlock(block, index, onImageTap)}
    </VStack>
  ))
}

export function GitHubMarkdown({
  content,
  markdown: markdownProp,
  fullName,
  branch,
  onImageTap,
}: {
  content?: string
  markdown?: string
  fullName: string
  branch?: string
  onImageTap?: (url: string) => void
}) {
  const rawContent = content ?? markdownProp ?? ""
  const resolvedBranch = branch || "HEAD"
  const blocks = useMemo(() => {
    const markdown = githubMarkdownForDisplay(rawContent, fullName, resolvedBranch)
    return splitMarkdownBlocks(markdown)
  }, [rawContent, fullName, resolvedBranch])

  return (
    <VStack
      alignment="leading"
      spacing={12}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      {blocks.map((block, index) => renderMarkdownBlock(block, index, onImageTap))}
    </VStack>
  )
}
