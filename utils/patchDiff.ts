/**
 * utils/patchDiff.ts - 将 GitHub REST API 返回的 unified diff patch 解析为 DiffViewer 所需的 FileDiff
 */

import { attachInlineHighlights, type InlineSegment } from "./inlineDiff"

export type { InlineSegment }

export type DiffLineType = "context" | "add" | "del" | "hunk"

export interface DiffLine {
  type: DiffLineType
  content: string
  oldLine?: number
  newLine?: number
  segments?: InlineSegment[]
}

export interface FileDiff {
  filepath: string
  lines: DiffLine[]
  binary: boolean
  truncated?: boolean
  isNewFile?: boolean
  isDeletedFile?: boolean
  image?: any
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/
const MAX_PATCH_LINES = 2500

/**
 * 解析单个 GitHub 文件的 unified diff patch 为带行号与行内词级高亮的 FileDiff。
 * 若文件无 patch（如二进制文件或 GitHub 省略的超大变更），返回对应标记而不抛错。
 */
export function parseUnifiedPatchToFileDiff(input: {
  filename: string
  status?: string
  patch?: string
  changes?: number
}): FileDiff {
  const isNewFile = input.status === "added"
  const isDeletedFile = input.status === "removed" || input.status === "deleted"
  if (!input.patch) {
    const likelyBinary = (input.changes ?? 0) === 0 && !isNewFile && !isDeletedFile
    return {
      filepath: input.filename,
      lines: [],
      binary: likelyBinary,
      truncated: !likelyBinary && (input.changes ?? 0) > 0,
      isNewFile,
      isDeletedFile,
    }
  }

  const rawLines = input.patch.replace(/\r\n/g, "\n").split("\n")
  const lines: DiffLine[] = []
  let oldLine = 0
  let newLine = 0
  let truncated = false

  for (let i = 0; i < rawLines.length; i++) {
    if (lines.length >= MAX_PATCH_LINES) {
      truncated = true
      break
    }
    const raw = rawLines[i]
    if (raw === "\\ No newline at end of file") continue
    const hunkMatch = raw.match(HUNK_HEADER_RE)
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1], 10)
      newLine = Number.parseInt(hunkMatch[2], 10)
      lines.push({ type: "hunk", content: raw })
      continue
    }
    if (raw.startsWith("+")) {
      lines.push({ type: "add", content: raw.slice(1), newLine: newLine++ })
    } else if (raw.startsWith("-")) {
      lines.push({ type: "del", content: raw.slice(1), oldLine: oldLine++ })
    } else if (raw.startsWith(" ")) {
      lines.push({
        type: "context",
        content: raw.slice(1),
        oldLine: oldLine++,
        newLine: newLine++,
      })
    } else if (raw.length > 0) {
      lines.push({
        type: "context",
        content: raw,
        oldLine: oldLine++,
        newLine: newLine++,
      })
    }
  }

  // 对连续的 del/add 块补齐行内词级高亮（复用现有 inlineDiff 引擎）
  const highlighted = attachInlineHighlights(lines)

  return {
    filepath: input.filename,
    lines: highlighted,
    binary: false,
    truncated,
    isNewFile,
    isDeletedFile,
  }
}
