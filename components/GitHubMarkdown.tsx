/**
 * components/GitHubMarkdown.tsx - GitHub 风格 Markdown 渲染组件
 *
 * 采用 Scripting 原生 Markdown `theme="github"`（与 GitHub 官方客户端排版一致：
 * 标题分隔线、原生表格、语法高亮代码块、原生引用条与列表间距）。
 * 仅在代码块之外提取独立大图交给原生 Image 做圆角展示与点击全屏预览；
 * 徽章类小图（shields.io / badge.svg 等）保留行内排版，避免被拉伸撑满屏幕或拆碎链接语法。
 */

import { Image, Markdown, VStack } from "scripting"
import { githubMarkdownForDisplay } from "../utils/github"

const STANDALONE_IMAGE_RE =
  /^[ \t]*(?:\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)\]\([^)\s]+\)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\))[ \t]*$/

const BADGE_URL_RE =
  /(?:img\.shields\.io|shields\.io\/|badgen\.net|badge\.fury\.io|codecov\.io\/.*badge|coveralls\.io\/repos|actions\/workflows\/[^/]+\/badge\.svg|\/badge(?:\.(?:svg|png))?(?:\?|$))/i

const FENCE_RE = /^[ \t]*(```|~~~)/

type Block =
  | { type: "markdown"; value: string }
  | { type: "image"; url: string }

function isBadgeUrl(url: string): boolean {
  return BADGE_URL_RE.test(url)
}

/** 按代码块安全的方式，将独立非徽章图片行拆分出来交由原生 Image 渲染。 */
export function splitMarkdownBlocks(markdown: string): Block[] {
  const lines = markdown.split("\n")
  const blocks: Block[] = []
  let buffer: string[] = []
  let activeFence: string | null = null

  const flush = () => {
    const text = buffer.join("\n").trim()
    if (text) blocks.push({ type: "markdown", value: text })
    buffer = []
  }

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!activeFence) activeFence = marker
      else if (activeFence === marker) activeFence = null
      buffer.push(line)
      continue
    }

    if (!activeFence) {
      const imgMatch = line.match(STANDALONE_IMAGE_RE)
      const url = imgMatch ? imgMatch[2] || imgMatch[4] : ""
      if (url && !isBadgeUrl(url)) {
        flush()
        blocks.push({ type: "image", url })
        continue
      }
    }

    buffer.push(line)
  }

  flush()
  return blocks
}

function MarkdownImage({
  url,
  onTap,
}: {
  url: string
  onTap?: (url: string) => void
}) {
  return (
    <Image
      imageUrl={url}
      resizable={true}
      scaleToFit={true}
      aspectRatio={{ value: null, contentMode: "fit" }}
      clipShape={{ type: "rect", cornerRadius: 8, style: "continuous" }}
      frame={{ maxWidth: "infinity", maxHeight: 320, alignment: "center" }}
      placeholder={<></>}
      onTapGesture={onTap ? () => onTap(url) : undefined}
    />
  )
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
  const markdown = githubMarkdownForDisplay(
    content ?? markdownProp ?? "",
    fullName,
    branch || "HEAD"
  )
  const blocks = splitMarkdownBlocks(markdown)

  return (
    <VStack
      alignment="leading"
      spacing={12}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      {blocks.map((block, index) =>
        block.type === "image" ? (
          <MarkdownImage key={`img-${index}`} url={block.url} onTap={onImageTap} />
        ) : (
          <Markdown
            key={`md-${index}`}
            content={block.value}
            theme="github"
            useDefaultHighlighterTheme={true}
            scrollable={false}
          />
        )
      )}
    </VStack>
  )
}
