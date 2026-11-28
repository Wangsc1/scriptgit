/**
 * services/diffService.ts - 行级 diff 计算
 *
 * isomorphic-git 不内置行级 diff，这里实现一个轻量 LCS 算法，
 * 对比 HEAD 版本与工作区当前版本，输出逐行增删改。
 * 对配对的 del/add 行附加字符级行内片段，供 DiffViewer 高亮。
 *
 * 数据源：
 *  - HEAD 版本：git.readBlob({ fs, dir, gitdir, oid }) 取 blob 内容
 *  - 工作区版本：FileManager 直接读磁盘文件
 */

import { getCtx } from "./git/runtime"
import { attachInlineHighlights } from "../utils/inlineDiff"
import type { InlineSegment } from "../utils/inlineDiff"
import { imageMimeFromPath } from "../utils/imageDiff"

export type { InlineSegment }

const MAX_LCS_CELLS = 1_000_000
const MAX_CONTEXT_LINES = 3

/** 单行 diff 类型（skip = 中间折叠的未改动区） */
export type DiffLineType = "add" | "del" | "context" | "skip"

/** 单行 diff 数据 */
export interface DiffLine {
  type: DiffLineType
  content: string
  oldLineNo?: number
  newLineNo?: number
  /** 行内片段；仅配对成功的 del/add 行有 */
  segments?: InlineSegment[]
  /** skip 行携带被折叠的原始上下文行，供展开使用 */
  hiddenLines?: DiffLine[]
}

/** 单个图片版本的预览数据 */
export interface ImagePreviewVersion {
  mime: string
  base64: string
  /** 原始字节数（展示用） */
  bytes: number
}

/** 二进制图片文件的旧/新版本预览 */
export interface BinaryPreview {
  old: ImagePreviewVersion | null
  new: ImagePreviewVersion | null
}

/** 一个文件的完整 diff */
export interface FileDiff {
  filepath: string
  /** 是否为新增文件（HEAD 中不存在） */
  added: boolean
  /** 是否为删除文件（工作区中不存在） */
  deleted: boolean
  /** 二进制文件不产生行级 diff */
  binary: boolean
  /** 二进制且可识别为图片时的预览数据 */
  binaryPreview?: BinaryPreview
  lines: DiffLine[]
}

/**
 * LCS 行级 diff 算法
 * 输入旧/新文本的行数组，返回 DiffLine[]
 * 算法：经典动态规划求最长公共子序列，再回溯标注增删
 */
export function lineDiff(oldLines: string[], newLines: string[]): DiffLine[] {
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

  const prefix = oldLines.slice(0, prefixLength).map((content, index) => ({
    type: "context" as DiffLineType,
    content,
    oldLineNo: index + 1,
    newLineNo: index + 1,
  }))
  const oldMiddle = oldLines.slice(prefixLength, oldLines.length - suffixLength)
  const newMiddle = newLines.slice(prefixLength, newLines.length - suffixLength)
  const middle = lineDiffMiddle(oldMiddle, newMiddle, prefixLength, prefixLength)
  const suffix = oldLines.slice(oldLines.length - suffixLength).map((content, index) => ({
    type: "context" as DiffLineType,
    content,
    oldLineNo: oldLines.length - suffixLength + index + 1,
    newLineNo: newLines.length - suffixLength + index + 1,
  }))
  return attachInlineHighlights(trimContext([...prefix, ...middle, ...suffix]))
}

/** 只保留变更附近的少量上下文，避免大文件一次性创建和渲染全部行 */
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
    for (let i = start; i <= end; i++) {
      result.push(lines[i])
    }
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
      newLineNo: newOffset + idx + 1,
    }))
  }
  if (n === 0) {
    return oldLines.map((content, idx) => ({
      type: "del" as DiffLineType,
      content,
      oldLineNo: oldOffset + idx + 1,
    }))
  }

  // 大文件先用唯一行建立低内存锚点，再对锚点之间的小区间做精确 LCS
  if (m * n > MAX_LCS_CELLS) {
    const anchored = lineDiffByUniqueAnchors(
      oldLines,
      newLines,
      oldOffset,
      newOffset
    )
    if (anchored) return anchored
    return lineDiffGreedy(oldLines, newLines, oldOffset, newOffset)
  }

  // 扁平 Int32Array 存 dp[i * cols + j] = oldLines[0..i) 与 newLines[0..j) 的 LCS 长度，减少堆对象与 GC 压力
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

  // 回溯生成 diff（从后往前收集后就地反转）
  let i = m
  let j = n
  const stack: DiffLine[] = []
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      stack.push({
        type: "context",
        content: oldLines[i - 1],
        oldLineNo: oldOffset + i,
        newLineNo: newOffset + j,
      })
      i--
      j--
    } else if (j > 0 && (i === 0 || dp[i * cols + j - 1] >= dp[(i - 1) * cols + j])) {
      stack.push({
        type: "add",
        content: newLines[j - 1],
        newLineNo: newOffset + j,
      })
      j--
    } else {
      stack.push({
        type: "del",
        content: oldLines[i - 1],
        oldLineNo: oldOffset + i,
      })
      i--
    }
  }
  stack.reverse()
  return stack
}

/** 按 newIndex 求 Patience 最长严格递增子序列（O(k log k)），防止首部代码块移动导致后续锚点全部丢失 */
function longestIncreasingAnchors(
  candidates: Array<[number, number]>
): Array<[number, number]> {
  const k = candidates.length
  if (k <= 1) return candidates
  const tails: number[] = []
  const prev = new Int32Array(k)
  prev.fill(-1)

  for (let i = 0; i < k; i++) {
    const newIndex = candidates[i][1]
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (candidates[tails[mid]][1] < newIndex) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]
    tails[lo] = i
  }

  const anchors: Array<[number, number]> = []
  for (let idx = tails[tails.length - 1]; idx >= 0; idx = prev[idx]) {
    anchors.push(candidates[idx])
  }
  anchors.reverse()
  return anchors
}

function lineDiffByUniqueAnchors(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number
): DiffLine[] | null {
  const oldPositions = new Map<string, number>()
  const newPositions = new Map<string, number>()
  for (let i = 0; i < oldLines.length; i++) {
    oldPositions.set(oldLines[i], oldPositions.has(oldLines[i]) ? -1 : i)
  }
  for (let i = 0; i < newLines.length; i++) {
    newPositions.set(newLines[i], newPositions.has(newLines[i]) ? -1 : i)
  }
  // Map 按首次插入顺序遍历，所有 oldIndex >= 0 的唯一行天然按 oldIndex 严格升序
  const candidates: Array<[number, number]> = []
  for (const [line, oldIndex] of oldPositions) {
    if (oldIndex < 0) continue
    const newIndex = newPositions.get(line)
    if (newIndex !== undefined && newIndex >= 0) {
      candidates.push([oldIndex, newIndex])
    }
  }
  if (candidates.length === 0) return null

  const anchors = longestIncreasingAnchors(candidates)
  if (anchors.length === 0) return null

  const result: DiffLine[] = []
  let oldStart = 0
  let newStart = 0
  for (const [oldIndex, newIndex] of anchors) {
    result.push(
      ...lineDiffMiddle(
        oldLines.slice(oldStart, oldIndex),
        newLines.slice(newStart, newIndex),
        oldOffset + oldStart,
        newOffset + newStart
      )
    )
    result.push({
      type: "context",
      content: oldLines[oldIndex],
      oldLineNo: oldOffset + oldIndex + 1,
      newLineNo: newOffset + newIndex + 1,
    })
    oldStart = oldIndex + 1
    newStart = newIndex + 1
  }
  result.push(
    ...lineDiffMiddle(
      oldLines.slice(oldStart),
      newLines.slice(newStart),
      oldOffset + oldStart,
      newOffset + newStart
    )
  )
  return result
}

/** 无锚点时逐行配对，避免生成两份完整大文件内容 */
function lineDiffGreedy(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number
): DiffLine[] {
  const result: DiffLine[] = []
  const length = Math.min(oldLines.length, newLines.length)
  for (let i = 0; i < length; i++) {
    if (oldLines[i] === newLines[i]) {
      result.push({
        type: "context",
        content: oldLines[i],
        oldLineNo: oldOffset + i + 1,
        newLineNo: newOffset + i + 1,
      })
    } else {
      result.push({ type: "del", content: oldLines[i], oldLineNo: oldOffset + i + 1 })
      result.push({ type: "add", content: newLines[i], newLineNo: newOffset + i + 1 })
    }
  }
  for (let i = length; i < oldLines.length; i++) {
    result.push({ type: "del", content: oldLines[i], oldLineNo: oldOffset + i + 1 })
  }
  for (let i = length; i < newLines.length; i++) {
    result.push({ type: "add", content: newLines[i], newLineNo: newOffset + i + 1 })
  }
  return result
}

/** 判断是否为文本内容（粗略：含 NUL 字节视为二进制） */
function isBinary(bytes: Uint8Array): boolean {
  const checkLen = Math.min(bytes.length, 8000)
  for (let i = 0; i < checkLen; i++) {
    if (bytes[i] === 0) return true
  }
  return false
}

/**
 * 计算单个文件的工作区 vs HEAD diff
 */
export async function getFileDiff(
  bookmarkName: string,
  filepath: string
): Promise<FileDiff> {
  const { git, fs, dir, gitdir } = await getCtx(bookmarkName)

  // 读工作区当前版本（预检大小，避免超大文件全量读入 JS 内存触发 OOM）
  let workBytes: Uint8Array | null = null
  let workTooLarge = false
  const workPath = dir + "/" + filepath
  if (await FileManager.exists(workPath)) {
    const isFile = await FileManager.isFile(workPath)
    if (isFile) {
      const sizeLimit = imageMimeFromPath(filepath)
        ? MAX_IMAGE_PREVIEW_BYTES
        : MAX_TEXT_DIFF_BYTES
      if (typeof FileManager.stat === "function") {
        try {
          const st = await FileManager.stat(workPath)
          if (st && typeof st.size === "number" && st.size > sizeLimit) {
            workTooLarge = true
          }
        } catch (_e) {
          // stat 不可用时继续常规读取
        }
      }
      if (!workTooLarge) {
        workBytes = await FileManager.readAsBytes(workPath)
      }
    }
  }

  // 读 HEAD 版本（可能不存在：新增文件）
  let oldBytes: Uint8Array | null = null
  try {
    const headOid = await git.resolveRef({ fs, dir, gitdir, ref: "HEAD" })
    const blob = await git.readBlob({
      fs,
      dir,
      gitdir,
      oid: headOid,
      filepath,
    })
    oldBytes = new Uint8Array(blob.blob)
  } catch (e: any) {
    const code = e?.code
    if (code !== "NotFoundError" && code !== "ENOENT" && code !== "ENOTDIR") {
      throw e
    }
    // HEAD 或 blob 明确不存在时，才按新增文件处理
  }

  if (workTooLarge || (oldBytes && !imageMimeFromPath(filepath) && oldBytes.length > MAX_TEXT_DIFF_BYTES) || (workBytes && !imageMimeFromPath(filepath) && workBytes.length > MAX_TEXT_DIFF_BYTES)) {
    return {
      filepath,
      added: !oldBytes && (workTooLarge || !!workBytes),
      deleted: !!oldBytes && !workTooLarge && !workBytes,
      binary: true,
      lines: [],
    }
  }

  // 纯新增
  if (!oldBytes && workBytes) {
    return buildAdded(filepath, workBytes)
  }
  // 纯删除
  if (oldBytes && !workBytes) {
    return buildDeleted(filepath, oldBytes)
  }
  // 两者都无（理论不应发生）
  if (!oldBytes && !workBytes) {
    return { filepath, added: false, deleted: false, binary: false, lines: [] }
  }

  // 都存在：行级 diff
  return buildModified(filepath, oldBytes!, workBytes!)
}

/** 文件版本原文（原内容 = HEAD，当前内容 = 工作区） */
export interface FileVersions {
  filepath: string
  /** HEAD 版本原文；新增文件为 null */
  original: string | null
  /** 工作区当前原文；已删除文件为 null */
  current: string | null
  /** 新增文件（HEAD 中不存在） */
  added: boolean
  /** 删除文件（工作区中不存在） */
  deleted: boolean
  /** 二进制或非文本文件，无法提供原文 */
  binary: boolean
}

/** 读取单个文件的 HEAD 原文与工作区当前原文（用于编辑器下方“原内容/改动后”查看） */
export async function getFileVersions(
  bookmarkName: string,
  filepath: string
): Promise<FileVersions> {
  const { git, fs, dir, gitdir } = await getCtx(bookmarkName)

  let workBytes: Uint8Array | null = null
  let workTooLarge = false
  const workPath = dir + "/" + filepath
  if (await FileManager.exists(workPath)) {
    const isFile = await FileManager.isFile(workPath)
    if (isFile) {
      if (typeof FileManager.stat === "function") {
        try {
          const st = await FileManager.stat(workPath)
          if (st && typeof st.size === "number" && st.size > MAX_TEXT_DIFF_BYTES) {
            workTooLarge = true
          }
        } catch (_e) {
          // 忽略
        }
      }
      if (!workTooLarge) {
        workBytes = await FileManager.readAsBytes(workPath)
      }
    }
  }

  let oldBytes: Uint8Array | null = null
  try {
    const headOid = await git.resolveRef({ fs, dir, gitdir, ref: "HEAD" })
    const blob = await git.readBlob({ fs, dir, gitdir, oid: headOid, filepath })
    oldBytes = new Uint8Array(blob.blob)
  } catch (e: any) {
    const code = e?.code
    if (code !== "NotFoundError" && code !== "ENOENT" && code !== "ENOTDIR") {
      throw e
    }
  }

  const tooLarge =
    workTooLarge ||
    (oldBytes != null && oldBytes.length > MAX_TEXT_DIFF_BYTES) ||
    (workBytes != null && workBytes.length > MAX_TEXT_DIFF_BYTES)
  const binary =
    tooLarge ||
    (oldBytes != null && isBinary(oldBytes)) ||
    (workBytes != null && isBinary(workBytes))
  return {
    filepath,
    added: !oldBytes && (workTooLarge || !!workBytes),
    deleted: !!oldBytes && !workTooLarge && !workBytes,
    binary,
    original: !tooLarge && oldBytes && !isBinary(oldBytes) ? decodeUtf8(oldBytes) : null,
    current: !tooLarge && workBytes && !isBinary(workBytes) ? decodeUtf8(workBytes) : null,
  }
}

function textLines(text: string): string[] {
  // 去掉文件末尾换行产生的虚假空行，避免 Diff 多计一行
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""))
  if (text.endsWith("\n")) lines.pop()
  return lines
}

/** 超过该字节数的图片不生成预览（base64 + 解码双份内存） */
const MAX_IMAGE_PREVIEW_BYTES = 12 * 1024 * 1024
/** 超过该字节数的文本不做整文件行级 Diff 解码，避免大文件 OOM */
const MAX_TEXT_DIFF_BYTES = 2 * 1024 * 1024

/** 二进制图片字节转预览版本；非图片/超限/编码失败返回 null */
function toImagePreviewVersion(
  filepath: string,
  bytes: Uint8Array
): ImagePreviewVersion | null {
  const mime = imageMimeFromPath(filepath)
  if (!mime || bytes.length === 0 || bytes.length > MAX_IMAGE_PREVIEW_BYTES) {
    return null
  }
  const data = Data.fromUint8Array(bytes)
  if (!data) return null
  return { mime, base64: data.toBase64String(), bytes: bytes.length }
}

/** 构建二进制图片预览；无任何可预览版本时返回 undefined */
function buildBinaryPreview(
  filepath: string,
  oldBytes: Uint8Array | null,
  newBytes: Uint8Array | null
): BinaryPreview | undefined {
  const old = oldBytes ? toImagePreviewVersion(filepath, oldBytes) : null
  const next = newBytes ? toImagePreviewVersion(filepath, newBytes) : null
  if (!old && !next) return undefined
  return { old, new: next }
}

function buildAdded(filepath: string, bytes: Uint8Array): FileDiff {
  if (!imageMimeFromPath(filepath) && bytes.length > MAX_TEXT_DIFF_BYTES) {
    return { filepath, added: true, deleted: false, binary: true, lines: [] }
  }
  if (isBinary(bytes)) {
    return {
      filepath,
      added: true,
      deleted: false,
      binary: true,
      lines: [],
      binaryPreview: buildBinaryPreview(filepath, null, bytes),
    }
  }
  const text = decodeUtf8(bytes)
  const lines = textLines(text)
  return {
    filepath,
    added: true,
    deleted: false,
    binary: false,
    lines: lines.map((content, idx) => ({
      type: "add" as DiffLineType,
      content,
      newLineNo: idx + 1,
    })),
  }
}

/** 构建删除文件 diff */
function buildDeleted(filepath: string, bytes: Uint8Array): FileDiff {
  if (isBinary(bytes)) {
    return {
      filepath,
      added: false,
      deleted: true,
      binary: true,
      lines: [],
      binaryPreview: buildBinaryPreview(filepath, bytes, null),
    }
  }
  const text = decodeUtf8(bytes)
  const lines = textLines(text)
  return {
    filepath,
    added: false,
    deleted: true,
    binary: false,
    lines: lines.map((content, idx) => ({
      type: "del" as DiffLineType,
      content,
      oldLineNo: idx + 1,
    })),
  }
}

/** 构建修改文件 diff */
function buildModified(
  filepath: string,
  oldBytes: Uint8Array,
  newBytes: Uint8Array
): FileDiff {
  if (
    !imageMimeFromPath(filepath) &&
    (oldBytes.length > MAX_TEXT_DIFF_BYTES || newBytes.length > MAX_TEXT_DIFF_BYTES)
  ) {
    return { filepath, added: false, deleted: false, binary: true, lines: [] }
  }
  const oldBin = isBinary(oldBytes)
  const newBin = isBinary(newBytes)
  if (oldBin || newBin) {
    return {
      filepath,
      added: false,
      deleted: false,
      binary: true,
      lines: [],
      // 仅两侧都是图片时才可并排预览（一侧二进制非图片无意义）
      binaryPreview:
        oldBin && newBin
          ? buildBinaryPreview(filepath, oldBytes, newBytes)
          : undefined,
    }
  }
  const oldLines = textLines(decodeUtf8(oldBytes))
  const newLines = textLines(decodeUtf8(newBytes))
  return {
    filepath,
    added: false,
    deleted: false,
    binary: false,
    lines: lineDiff(oldLines, newLines),
  }
}

export async function getCommitFileDiff(
  bookmarkName: string,
  targetOid: string,
  parentOid: string | null,
  filepath: string
): Promise<FileDiff> {
  const { git, fs, dir, gitdir } = await getCtx(bookmarkName)

  async function readVersion(oid: string | null): Promise<Uint8Array | null> {
    if (!oid) return null
    try {
      const result = await git.readBlob({ fs, dir, gitdir, oid, filepath })
      return new Uint8Array(result.blob)
    } catch (e: any) {
      const code = e?.code
      if (code === "NotFoundError" || code === "ENOENT" || code === "ENOTDIR") {
        return null
      }
      throw e
    }
  }

  const [oldBytes, newBytes] = await Promise.all([
    readVersion(parentOid),
    readVersion(targetOid),
  ])
  if (!oldBytes && newBytes) return buildAdded(filepath, newBytes)
  if (oldBytes && !newBytes) return buildDeleted(filepath, oldBytes)
  if (oldBytes && newBytes) return buildModified(filepath, oldBytes, newBytes)
  return { filepath, added: false, deleted: false, binary: false, lines: [] }
}

/** UTF-8 解码（复用 polyfill 的 TextDecoder） */
function decodeUtf8(bytes: Uint8Array): string {
  const TD = (globalThis as any).TextDecoder
  if (TD) {
    return new TD().decode(bytes)
  }
  // 退化为 fromCharCode（仅 ASCII 正确）
  let s = ""
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return s
}
