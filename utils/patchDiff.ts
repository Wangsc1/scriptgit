/**
 * utils/patchDiff.ts - DiffViewer 所需的行级 diff 解析与内存文本比对
 *
 * 1. parseUnifiedPatchToFileDiff：将 GitHub REST API 返回的 unified diff patch 解析为 FileDiff
 * 2. diffTextsToFileDiff：纯内存 LCS 行级比对（用于编辑器实时计算 + / - 改动统计与改动项页签）
 */

import { attachInlineHighlights, type InlineSegment } from "./inlineDiff"

export type { InlineSegment }

export type DiffLineType = "context" | "add" | "del" | "hunk" | "skip"

export interface DiffLine {
  type: DiffLineType
  content: string
  oldLine?: number
  newLine?: number
  oldLineNo?: number
  newLineNo?: number
  segments?: InlineSegment[]
  hiddenLines?: DiffLine[]
}

export interface FileDiff {
  filepath: string
  lines: DiffLine[]
  binary: boolean
  added?: boolean
  deleted?: boolean
  truncated?: boolean
  isNewFile?: boolean
  isDeletedFile?: boolean
  binaryPreview?: any
  image?: any
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/
const MAX_PATCH_LINES = 2500
const MAX_LCS_CELLS = 1_000_000
const MAX_CONTEXT_LINES = 3

const BINARY_FILE_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|bmp|ico|heic|heif|tiff?|avif|jp2|pdf|zip|tar|gz|xz|bz2|7z|rar|apk|aab|ipa|dmg|pkg|exe|msi|deb|rpm|so|dylib|dll|wasm|bin|dat|mp3|m4a|flac|wav|mp4|mov|mkv|woff2?|ttf|otf)$/i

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
    const isBinaryExt = BINARY_FILE_EXT_RE.test(input.filename || "")
    const likelyBinary =
      isBinaryExt || ((input.changes ?? 0) === 0 && !isNewFile && !isDeletedFile)
    return {
      filepath: input.filename,
      lines: [],
      binary: likelyBinary,
      added: isNewFile,
      deleted: isDeletedFile,
      truncated: !likelyBinary && (input.changes ?? 0) > 0,
      isNewFile,
      isDeletedFile,
    }
  }

  const normalizedPatch = input.patch.endsWith("\n") ? input.patch.slice(0, -1) : input.patch
  const rawLines = normalizedPatch.split("\n")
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
    if (raw.startsWith("@@")) {
      const m = raw.match(HUNK_HEADER_RE)
      if (m) {
        oldLine = Number(m[1])
        newLine = Number(m[2])
      }
      lines.push({ type: "hunk", content: raw })
      continue
    }
    if (raw === "\\ No newline at end of file") {
      lines.push({ type: "hunk", content: "\\ 文件末尾无换行" })
      continue
    }
    const prefix = raw[0]
    const content = raw.slice(1)
    if (prefix === "+") {
      lines.push({ type: "add", content, newLine, newLineNo: newLine })
      newLine++
    } else if (prefix === "-") {
      lines.push({ type: "del", content, oldLine, oldLineNo: oldLine })
      oldLine++
    } else if (prefix === " " || raw === "") {
      lines.push({
        type: "context",
        content: prefix === " " ? content : "",
        oldLine,
        newLine,
        oldLineNo: oldLine,
        newLineNo: newLine,
      })
      oldLine++
      newLine++
    }
  }

  return {
    filepath: input.filename,
    lines: attachInlineHighlights(lines),
    binary: false,
    added: isNewFile,
    deleted: isDeletedFile,
    truncated,
    isNewFile,
    isDeletedFile,
  }
}

function splitTextLines(text: string | null): string[] {
  if (text === null || text === "") return []
  const result = text.split("\n").map((line) => line.replace(/\r$/, ""))
  if (text.endsWith("\n")) result.pop()
  return result
}

function trimContext(lines: DiffLine[]): DiffLine[] {
  const n = lines.length
  const ranges: Array<[number, number]> = []
  for (let i = 0; i < n; i++) {
    if (lines[i].type === "context") continue
    const start = Math.max(0, i - MAX_CONTEXT_LINES)
    const end = Math.min(n - 1, i + MAX_CONTEXT_LINES)
    const last = ranges[ranges.length - 1]
    if (last && start <= last[1] + 1) {
      if (end > last[1]) last[1] = end
    } else {
      ranges.push([start, end])
    }
  }
  if (ranges.length === 0) return lines

  const result: DiffLine[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) {
      const hiddenLines = lines.slice(cursor, start)
      result.push({
        type: "skip",
        content: `省略 ${hiddenLines.length} 行未改动代码`,
        hiddenLines,
      })
    }
    for (let i = start; i <= end; i++) result.push(lines[i])
    cursor = end + 1
  }
  if (cursor < n) {
    const hiddenLines = lines.slice(cursor)
    result.push({
      type: "skip",
      content: `省略 ${hiddenLines.length} 行未改动代码`,
      hiddenLines,
    })
  }
  return result
}

function lineDiffGreedy(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number
): DiffLine[] {
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  const m = oldLines.length
  const n = newLines.length
  const LOOKAHEAD = 32
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      out.push({
        type: "context",
        content: oldLines[i],
        oldLine: oldOffset + i + 1,
        newLine: newOffset + j + 1,
        oldLineNo: oldOffset + i + 1,
        newLineNo: newOffset + j + 1,
      })
      i++
      j++
      continue
    }
    let foundOld = -1
    let foundNew = -1
    for (let k = 1; k <= LOOKAHEAD; k++) {
      if (foundNew < 0 && j + k < n && oldLines[i] === newLines[j + k]) foundNew = j + k
      if (foundOld < 0 && i + k < m && oldLines[i + k] === newLines[j]) foundOld = i + k
      if (foundNew >= 0 || foundOld >= 0) break
    }
    if (foundNew >= 0 && (foundOld < 0 || foundNew - j <= foundOld - i)) {
      while (j < foundNew) {
        out.push({ type: "add", content: newLines[j], newLine: newOffset + j + 1, newLineNo: newOffset + j + 1 })
        j++
      }
    } else if (foundOld >= 0) {
      while (i < foundOld) {
        out.push({ type: "del", content: oldLines[i], oldLine: oldOffset + i + 1, oldLineNo: oldOffset + i + 1 })
        i++
      }
    } else {
      out.push({ type: "del", content: oldLines[i], oldLine: oldOffset + i + 1, oldLineNo: oldOffset + i + 1 })
      out.push({ type: "add", content: newLines[j], newLine: newOffset + j + 1, newLineNo: newOffset + j + 1 })
      i++
      j++
    }
  }
  while (i < m) {
    out.push({ type: "del", content: oldLines[i], oldLine: oldOffset + i + 1, oldLineNo: oldOffset + i + 1 })
    i++
  }
  while (j < n) {
    out.push({ type: "add", content: newLines[j], newLine: newOffset + j + 1, newLineNo: newOffset + j + 1 })
    j++
  }
  return out
}

function lineDiffMiddle(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number
): DiffLine[] {
  const m = oldLines.length
  const n = newLines.length
  if (m === 0) {
    return newLines.map((content, idx) => ({
      type: "add" as DiffLineType,
      content,
      newLine: newOffset + idx + 1,
      newLineNo: newOffset + idx + 1,
    }))
  }
  if (n === 0) {
    return oldLines.map((content, idx) => ({
      type: "del" as DiffLineType,
      content,
      oldLine: oldOffset + idx + 1,
      oldLineNo: oldOffset + idx + 1,
    }))
  }
  if (m * n > MAX_LCS_CELLS) {
    return lineDiffGreedy(oldLines, newLines, oldOffset, newOffset)
  }

  const cols = n + 1
  const dp = new Int32Array((m + 1) * cols)
  for (let i = 1; i <= m; i++) {
    const rowOffset = i * cols
    const prevRowOffset = rowOffset - cols
    const oldLine = oldLines[i - 1]
    for (let j = 1; j <= n; j++) {
      if (oldLine === newLines[j - 1]) {
        dp[rowOffset + j] = dp[prevRowOffset + j - 1] + 1
      } else {
        const up = dp[prevRowOffset + j]
        const left = dp[rowOffset + j - 1]
        dp[rowOffset + j] = up >= left ? up : left
      }
    }
  }

  let i = m
  let j = n
  const stack: DiffLine[] = []
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      stack.push({
        type: "context",
        content: oldLines[i - 1],
        oldLine: oldOffset + i,
        newLine: newOffset + j,
        oldLineNo: oldOffset + i,
        newLineNo: newOffset + j,
      })
      i--
      j--
    } else if (j > 0 && (i === 0 || dp[i * cols + j - 1] >= dp[(i - 1) * cols + j])) {
      stack.push({
        type: "add",
        content: newLines[j - 1],
        newLine: newOffset + j,
        newLineNo: newOffset + j,
      })
      j--
    } else {
      stack.push({
        type: "del",
        content: oldLines[i - 1],
        oldLine: oldOffset + i,
        oldLineNo: oldOffset + i,
      })
      i--
    }
  }
  stack.reverse()
  return stack
}

/** 比对原文与编辑草稿，生成带行号、折叠上下文与行内高亮的 FileDiff（用于代码编辑器改动项页签） */
export function diffTextsToFileDiff(
  filepath: string,
  originalText: string | null,
  draftText: string,
  isNewFile = false
): FileDiff {
  const oldLines = splitTextLines(originalText)
  const newLines = splitTextLines(draftText)
  // 分行会抹掉最后的换行，单独记录，不能把它当作额外的源码行。
  const eofChanged = !!originalText && !!draftText && originalText.endsWith("\n") !== draftText.endsWith("\n")
  if (eofChanged && oldLines.length === newLines.length && oldLines.every((line, i) => line === newLines[i])) {
    const n = newLines.length
    const lines: DiffLine[] = oldLines.slice(0, -1).map((content, i) => ({
      type: "context", content, oldLine: i + 1, newLine: i + 1, oldLineNo: i + 1, newLineNo: i + 1,
    }))
    lines.push({ type: "del", content: oldLines[n - 1], oldLine: n, oldLineNo: n },
      { type: "add", content: newLines[n - 1], newLine: n, newLineNo: n })
    lines.push({ type: "hunk", content: draftText.endsWith("\n") ? "已添加末尾换行" : "已移除末尾换行" })
    return { filepath, lines: trimContext(lines), binary: false, isNewFile }
  }

  let prefixLength = 0
  while (
    prefixLength < oldLines.length &&
    prefixLength < newLines.length &&
    oldLines[prefixLength] === newLines[prefixLength]
  ) {
    prefixLength++
  }

  let suffixLength = 0
  while (
    suffixLength < oldLines.length - prefixLength &&
    suffixLength < newLines.length - prefixLength &&
    oldLines[oldLines.length - 1 - suffixLength] ===
      newLines[newLines.length - 1 - suffixLength]
  ) {
    suffixLength++
  }

  const prefix: DiffLine[] = oldLines.slice(0, prefixLength).map((content, index) => ({
    type: "context",
    content,
    oldLine: index + 1,
    newLine: index + 1,
    oldLineNo: index + 1,
    newLineNo: index + 1,
  }))
  const oldMiddle = oldLines.slice(prefixLength, oldLines.length - suffixLength)
  const newMiddle = newLines.slice(prefixLength, newLines.length - suffixLength)
  const middle = lineDiffMiddle(oldMiddle, newMiddle, prefixLength, prefixLength)
  const suffix: DiffLine[] = oldLines
    .slice(oldLines.length - suffixLength)
    .map((content, index) => ({
      type: "context",
      content,
      oldLine: oldLines.length - suffixLength + index + 1,
      newLine: newLines.length - suffixLength + index + 1,
      oldLineNo: oldLines.length - suffixLength + index + 1,
      newLineNo: newLines.length - suffixLength + index + 1,
    }))

  if (eofChanged) suffix.push({ type: "hunk", content: draftText.endsWith("\n") ? "已添加末尾换行" : "已移除末尾换行" })
  return {
    filepath,
    added: isNewFile,
    deleted: false,
    isNewFile,
    binary: false,
    lines: attachInlineHighlights(trimContext([...prefix, ...middle, ...suffix])),
  }
}

export function countDiffLines(diff: FileDiff | null): { added: number; deleted: number } {
  if (!diff) return { added: 0, deleted: 0 }
  let added = 0
  let deleted = 0
  for (const line of diff.lines) {
    if (line.type === "add") added++
    else if (line.type === "del") deleted++
  }
  return { added, deleted }
}
