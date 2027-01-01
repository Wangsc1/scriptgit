/**
 * components/LanguageBadge.tsx - 通用视觉精修组件
 *
 * - LanguageDot：灰阶圆点 + 编程语言名称
 * - FileTypeIcon：按文件名/扩展名区分的柔和圆角图标块
 */

import { Capsule, Circle, HStack, Image, RoundedRectangle, Text, VStack, ZStack } from "scripting"
import type { GitHubLabel } from "../types/github"
import { COLOR_ACCENT, COLOR_GREEN, COLOR_ORANGE, COLOR_PURPLE, COLOR_SECONDARY_LABEL } from "../constants/colors"
import { SOFT_BG, githubLabelPalette, languageColor } from "../constants/theme"

export function LanguageDot({
  language,
  fontSize = 12,
  dotSize = 8,
  fixedSize = true,
}: {
  language: string
  fontSize?: number
  dotSize?: number
  fixedSize?: boolean
}) {
  return (
    <HStack alignment="center" spacing={5} fixedSize={fixedSize}>
      <Circle fill={languageColor(language) as any} frame={{ width: dotSize, height: dotSize }} />
      <Text font={fontSize} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
        {language}
      </Text>
    </HStack>
  )
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico|bmp|heic)$/i
const CODE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|swift|py|go|rs|java|kt|c|cc|cpp|h|hpp|cs|rb|php|vue|svelte|astro|dart|lua|zig|sql|css|scss|less|html|htm)$/i
const DOC_EXT_RE = /\.(md|mdx|txt|rst|adoc|pdf|rtf)$/i
const CONFIG_EXT_RE = /\.(json|ya?ml|toml|ini|env|conf|config|plist|xml|lock|gitignore|editorconfig|npmrc|prettierrc|eslintrc)$/i
const SHELL_EXT_RE = /\.(sh|bash|zsh|fish|ps1|bat|cmd)$/i
const ARCHIVE_EXT_RE = /\.(zip|tar|gz|tgz|bz2|xz|7z|rar|dmg|ipa|apk)$/i

export function FileTypeIcon({
  name,
  isDir,
  size = 28,
}: {
  name: string
  isDir: boolean
  size?: number
}) {
  const lower = name.toLowerCase()
  let icon = "doc.text"
  let fg: any = COLOR_SECONDARY_LABEL
  let bg: { light: string; dark: string } = SOFT_BG.gray

  if (isDir) {
    icon = "folder.fill"
    fg = COLOR_ACCENT
    bg = SOFT_BG.blue
  } else if (IMAGE_EXT_RE.test(lower)) {
    icon = "photo.fill"
    fg = COLOR_GREEN
    bg = SOFT_BG.green
  } else if (DOC_EXT_RE.test(lower) || lower === "license" || lower.startsWith("readme")) {
    icon = "doc.richtext"
    fg = COLOR_ACCENT
    bg = SOFT_BG.teal
  } else if (SHELL_EXT_RE.test(lower) || lower === "makefile" || lower === "dockerfile") {
    icon = "terminal.fill"
    fg = COLOR_ORANGE
    bg = SOFT_BG.orange
  } else if (CONFIG_EXT_RE.test(lower) || lower.startsWith(".")) {
    icon = "gearshape.fill"
    fg = COLOR_PURPLE
    bg = SOFT_BG.purple
  } else if (CODE_EXT_RE.test(lower)) {
    icon = "chevron.left.forwardslash.chevron.right"
    fg = COLOR_ACCENT
    bg = SOFT_BG.blue
  } else if (ARCHIVE_EXT_RE.test(lower)) {
    icon = "doc.zipper"
    fg = COLOR_ORANGE
    bg = SOFT_BG.orange
  }

  return (
    <ZStack
      alignment="center"
      frame={{ width: size, height: size }}
      background={<RoundedRectangle cornerRadius={7} fill={bg} />}
      fixedSize
    >
      <Image systemName={icon} font={13} fontWeight="semibold" foregroundStyle={fg} />
    </ZStack>
  )
}

function estimateLabelUnits(text: string): number {
  let units = 3.5
  for (const ch of text) {
    units += ch.charCodeAt(0) > 127 ? 1.85 : 1
  }
  return units
}

/** GitHub 灰阶胶囊标签组（自动适配浅/深色高对比度并按宽度自然换行） */
export function GitHubLabelPills({
  labels,
  maxVisible,
  compact = false,
}: {
  labels: GitHubLabel[]
  maxVisible?: number
  compact?: boolean
}) {
  if (!labels || labels.length === 0) return null
  const shown = maxVisible && maxVisible > 0 ? labels.slice(0, maxVisible) : labels
  const overflow = labels.length - shown.length

  const maxRowUnits = compact ? 34 : 30
  const rows: Array<Array<{ key: string; name: string; color?: string; isOverflow?: boolean }>> = []
  let currentRow: Array<{ key: string; name: string; color?: string; isOverflow?: boolean }> = []
  let currentUnits = 0

  const entries: Array<{ key: string; name: string; color?: string; isOverflow?: boolean }> = shown.map(
    (l, i) => ({ key: `${l.name}-${i}`, name: l.name, color: l.color })
  )
  if (overflow > 0) {
    entries.push({ key: "__overflow", name: `+${overflow}`, isOverflow: true })
  }

  for (const entry of entries) {
    const units = estimateLabelUnits(entry.name)
    if (currentRow.length > 0 && currentUnits + units > maxRowUnits) {
      rows.push(currentRow)
      currentRow = [entry]
      currentUnits = units
    } else {
      currentRow.push(entry)
      currentUnits += units
    }
  }
  if (currentRow.length > 0) rows.push(currentRow)

  const fontSize = compact ? 10 : 11
  const padH = compact ? 7 : 9
  const padV = compact ? 2 : 3

  return (
    <VStack alignment="leading" spacing={6}>
      {rows.map((row, rowIdx) => (
        <HStack key={`lbl-row-${rowIdx}`} alignment="center" spacing={6}>
          {row.map((entry) => {
            if (entry.isOverflow) {
              return (
                <ZStack
                  key={entry.key}
                  alignment="center"
                  background={<Capsule fill={SOFT_BG.gray} />}
                  fixedSize
                >
                  <Text
                    font={fontSize}
                    fontWeight="semibold"
                    foregroundStyle={COLOR_SECONDARY_LABEL}
                    lineLimit={1}
                    padding={{ horizontal: padH, vertical: padV }}
                  >
                    {entry.name}
                  </Text>
                </ZStack>
              )
            }
            const pal = githubLabelPalette(entry.color)
            return (
              <ZStack
                key={entry.key}
                alignment="center"
                background={<Capsule fill={pal.bg} />}
                overlay={
                  <Capsule
                    stroke={{ shapeStyle: pal.border, strokeStyle: { lineWidth: 0.9 } }}
                  />
                }
                fixedSize
              >
                <Text
                  font={fontSize}
                  fontWeight="semibold"
                  foregroundStyle={pal.fg as any}
                  lineLimit={1}
                  padding={{ horizontal: padH, vertical: padV }}
                >
                  {entry.name}
                </Text>
              </ZStack>
            )
          })}
        </HStack>
      ))}
    </VStack>
  )
}
