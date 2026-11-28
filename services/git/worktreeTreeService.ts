import { resolveRepoPathsReadOnly } from "../repoStore"
import { createFS, loadGitEngine } from "../gitCore"
import { runStatusRead, statusRevision, canPublishStatus } from "./statusScanService"
import { setLruEntry } from "../../utils/lru"
import { changedDirectoryPaths, countNewDirectories } from "../../utils/fileListPerformance"

export type WorktreeEntries = { files: string[]; directories: string[]; untrackedDirectories: string[] }
const INVENTORY_CONCURRENCY = 16
const directoryCounts = new Map<string, { revision: number; count: number }>()

export { countNewDirectories } from "../../utils/fileListPerformance"

/** Caller already holds runStatusRead; avoids nested coordinator reads. */
export async function readNewDirectoryCount(
  bookmarkName: string,
  reuse = false,
  knownTracked?: Set<string>
): Promise<number> {
  const paths = resolveRepoPathsReadOnly(bookmarkName)
  const revision = statusRevision(bookmarkName)
  const cached = directoryCounts.get(paths.gitdir + "\0" + paths.workdir)
  if (reuse && cached?.revision === revision) return cached.count
  const count = await countUntrackedEmptyDirectoriesFast(bookmarkName, revision, knownTracked)
  if (canPublishStatus(bookmarkName, revision)) {
    setLruEntry(directoryCounts, paths.gitdir + "\0" + paths.workdir, { revision, count }, 32)
  }
  return count
}

/**
 * 轻量空目录计数：语义与 countNewDirectories(readWorktreeEntries) 完全等价，
 * 但跳过全部已跟踪文件（HEAD/index）的 FileManager 元数据调用，并可复用 statusMatrix 已收集的跟踪集合。
 */
async function countUntrackedEmptyDirectoriesFast(
  bookmarkName: string,
  revision: number,
  knownTracked?: Set<string>
): Promise<number> {
  const { workdir: dir, gitdir } = resolveRepoPathsReadOnly(bookmarkName)
  if (!dir) throw new Error("工作区路径未确认")
  const { git } = await loadGitEngine()
  const fs = createFS(gitdir, dir)
  const root = dir.replace(/\/+$/, ""), metadata = gitdir.replace(/\/+$/, "")
  const [rootIsLink, rootIsDir] = await Promise.all([
    FileManager.isLink(root),
    FileManager.isDirectory(root),
  ])
  if (rootIsLink || !rootIsDir) throw new Error("工作区不是可安全枚举的目录")

  const cache = {}
  let tracked: Set<string>
  if (knownTracked) {
    tracked = knownTracked
  } else {
    const index = await git.listFiles({ fs, dir, gitdir, cache })
    let head: string[] = []
    try { head = await git.listFiles({ fs, dir, gitdir, ref: "HEAD", cache }) }
    catch (error: any) { if (error?.code !== "NotFoundError" && error?.code !== "ENOENT") throw error }
    tracked = new Set<string>([...head, ...index])
  }
  const knownDirectories = changedDirectoryPaths([...tracked])

  let count = 0
  let slots = INVENTORY_CONCURRENCY
  const waiting: (() => void)[] = []
  async function limited<T>(task: () => Promise<T>): Promise<T> {
    if (slots <= 0) await new Promise<void>(resolve => waiting.push(resolve))
    else slots--
    try { return await task() }
    finally { const next = waiting.shift(); if (next) next(); else slots++ }
  }

  type DirVisit = { ok: boolean; emptyLeafCount: number; hasContent: boolean }
  type FastEntry = { kind: "skip" } | { kind: "file" } | { kind: "dir"; path: string; child: DirVisit }

  async function visit(relative: string, depth: number, inKnownDir: boolean): Promise<DirVisit> {
    if (depth > 128) throw new Error("工作区目录层数超出安全上限，未完整加载")
    const absolute = root + (relative ? "/" + relative : "")
    const names = await limited(async () => {
      if (await FileManager.isLink(absolute)) throw new Error("工作区目录已变为符号链接，未继续枚举")
      const entries = await FileManager.readDirectory(absolute)
      return entries.map((item: string) => {
        const name = (item.startsWith(absolute + "/") ? item.slice(absolute.length + 1) : item).replace(/\/$/, "")
        if (!name || name === "." || name === ".." || /[\\/\x00-\x1f\x7f]/.test(name)) throw new Error("工作区目录条目格式异常，未完整加载")
        return name
      })
    })
    if (relative && names.some((name: string) => name.toLowerCase() === ".git")) {
      return { ok: false, emptyLeafCount: 0, hasContent: false }
    }
    for (const _name of names) if (++count > 50000) throw new Error("工作区条目超过安全上限，未完整加载")

    const entries: Promise<FastEntry>[] = names.map(async (name: string): Promise<FastEntry> => {
      if (name.toLowerCase() === ".git") return { kind: "skip" }
      const path = relative ? relative + "/" + name : name, full = root + "/" + path
      if (full === metadata || full.startsWith(metadata + "/")) return { kind: "skip" }
      // 已跟踪路径不可能是未跟踪空目录，且其父目录必在 knownDirectories 中；直接跳过零原生 I/O。
      if (tracked.has(path)) return { kind: "skip" }

      const isKnownChildDir = knownDirectories.has(path)
      const classified = await limited(async () => {
        const [link, directory] = await Promise.all([
          FileManager.isLink(full),
          FileManager.isDirectory(full),
        ])
        if (link) return "skip" as const
        // 已知目录本身不会计入新增空目录，其中普通文件无需检查 isIgnored/isFile
        if (!directory && inKnownDir) return "skip" as const
        if (!isKnownChildDir && await git.isIgnored({ fs, dir, gitdir, filepath: directory ? path + "/" : path, cache })) {
          return "skip" as const
        }
        if (directory) return "dir" as const
        return (await FileManager.isFile(full)) ? "file" as const : "skip" as const
      })
      if (classified === "skip") return { kind: "skip" }
      if (classified === "file") return { kind: "file" }
      return { kind: "dir", path, child: await visit(path, depth + 1, isKnownChildDir) }
    })

    const settled = await Promise.all(entries)
    let emptyLeafCount = 0
    let hasContent = false
    for (const entry of settled) {
      if (entry.kind === "file") {
        hasContent = true
      } else if (entry.kind === "dir") {
        emptyLeafCount += entry.child.emptyLeafCount
        if (entry.child.ok) {
          hasContent = true
          if (!knownDirectories.has(entry.path) && !entry.child.hasContent) {
            emptyLeafCount++
          }
        }
      }
    }
    return { ok: true, emptyLeafCount, hasContent }
  }

  const walked = await visit("", 0, true)
  return walked.emptyLeafCount
}

/** Metadata-only tree inventory. Never reads file payloads, follows links, or enters Git storage.
 * Untracked ignored paths are omitted; tracked HEAD/index paths remain visible even if ignored.
 */
export function getWorktreeEntries(bookmarkName: string): Promise<WorktreeEntries> {
  return runStatusRead(bookmarkName, () => readWorktreeEntries(bookmarkName))
}

/** Internal: caller must hold the repository read or mutation barrier. */
export async function readWorktreeEntries(bookmarkName: string): Promise<WorktreeEntries> {
    const revision = statusRevision(bookmarkName)
    const { workdir: dir, gitdir } = resolveRepoPathsReadOnly(bookmarkName)
    if (!dir) throw new Error("工作区路径未确认")
    const { git } = await loadGitEngine()
    const fs = createFS(gitdir, dir)
    const root = dir.replace(/\/+$/, ""), metadata = gitdir.replace(/\/+$/, "")
    if (await FileManager.isLink(root) || !(await FileManager.isDirectory(root))) throw new Error("工作区不是可安全枚举的目录")
    const index = await git.listFiles({ fs, dir, gitdir })
    let head: string[] = []
    try { head = await git.listFiles({ fs, dir, gitdir, ref: "HEAD" }) }
    catch (error: any) { if (error?.code !== "NotFoundError" && error?.code !== "ENOENT") throw error }
    const tracked = new Set<string>([...head, ...index]), knownDirectories = changedDirectoryPaths([...tracked])
    const files: string[] = [], directories: string[] = [], untrackedDirectories: string[] = []
    const cache = {}; let count = 0
    // 原生 FileManager 每次调用都是一次跨线程往返；逐条 await 会让 1400+ 文件的枚举按调用数串行等待。
    // 同一时刻最多 INVENTORY_CONCURRENCY 个元数据调用在途（只限制叶子调用，不在等待子目录时占槽，避免死锁）；
    // 结果按目录项顺序合并，输出与逐条遍历完全一致。
    let slots = INVENTORY_CONCURRENCY
    const waiting: (() => void)[] = []
    async function limited<T>(task: () => Promise<T>): Promise<T> {
      if (slots <= 0) await new Promise<void>(resolve => waiting.push(resolve))
      else slots--
      try { return await task() }
      finally { const next = waiting.shift(); if (next) next(); else slots++ }
    }
    type Visit = { ok: boolean; files: string[]; directories: string[]; untracked: string[] }
    type Entry = { kind: "skip" } | { kind: "file"; path: string } | { kind: "dir"; path: string; child: Visit }
    async function visit(relative: string, depth: number): Promise<Visit> {
      if (depth > 128) throw new Error("工作区目录层数超出安全上限，未完整加载")
      const absolute = root + (relative ? "/" + relative : "")
      const names = await limited(async () => {
        // Recheck immediately before enumeration after the awaited ignore query.
        if (await FileManager.isLink(absolute)) throw new Error("工作区目录已变为符号链接，未继续枚举")
        const entries = await FileManager.readDirectory(absolute)
        // Direct-child names or absolute direct-child paths are both accepted.
        return entries.map((item: string) => {
          const name = (item.startsWith(absolute + "/") ? item.slice(absolute.length + 1) : item).replace(/\/$/, "")
          if (!name || name === "." || name === ".." || /[\\/\x00-\x1f\x7f]/.test(name)) throw new Error("工作区目录条目格式异常，未完整加载")
          return name
        })
      })
      // A nested repository is not part of this repository's editable worktree.
      if (relative && names.some((name: string) => name.toLowerCase() === ".git")) return { ok: false, files: [], directories: [], untracked: [] }
      for (const _name of names) if (++count > 50000) throw new Error("工作区条目超过安全上限，未完整加载")
      const entries: Promise<Entry>[] = names.map(async (name: string): Promise<Entry> => {
        if (name.toLowerCase() === ".git") return { kind: "skip" }
        const path = relative ? relative + "/" + name : name, full = root + "/" + path
        if (full === metadata || full.startsWith(metadata + "/")) return { kind: "skip" }
        const classified = await limited(async () => {
          const [link, directory] = await Promise.all([
            FileManager.isLink(full),
            FileManager.isDirectory(full),
          ])
          if (link) return "skip" as const
          const known = directory ? knownDirectories.has(path) : tracked.has(path)
          if (!known && await git.isIgnored({ fs, dir, gitdir, filepath: directory ? path + "/" : path, cache })) return "skip" as const
          if (directory) return "dir" as const
          return (await FileManager.isFile(full)) ? "file" as const : "skip" as const
        })
        if (classified === "skip") return { kind: "skip" }
        if (classified === "file") return { kind: "file", path }
        // Gitlinks stay represented by the existing HEAD/index file paths.
        if (tracked.has(path)) return { kind: "skip" }
        return { kind: "dir", path, child: await visit(path, depth + 1) }
      })
      const settled = await Promise.all(entries)
      const out: Visit = { ok: true, files: [], directories: [], untracked: [] }
      for (const entry of settled) {
        if (entry.kind === "file") out.files.push(entry.path)
        else if (entry.kind === "dir") {
          const child = entry.child
          out.files.push(...child.files); out.directories.push(...child.directories); out.untracked.push(...child.untracked)
          if (child.ok) {
            out.directories.push(entry.path)
            if (!knownDirectories.has(entry.path)) out.untracked.push(entry.path)
          }
        }
      }
      return out
    }
    const walked = await visit("", 0)
    files.push(...walked.files); directories.push(...walked.directories); untrackedDirectories.push(...walked.untracked)
    const result = { files, directories, untrackedDirectories }
    if (canPublishStatus(bookmarkName, revision)) setLruEntry(directoryCounts, gitdir + "\0" + dir, { revision, count: countNewDirectories(result) }, 32)
    return result
}
