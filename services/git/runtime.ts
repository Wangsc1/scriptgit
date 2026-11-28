import { scanMutationMatrix } from "./matrixScanService"
import { Script } from "scripting"
import { createFS, loadGitEngine } from "../gitCore"
import {
  findRepo,
  getGitdirPath,
  resolveWorkdir,
} from "../repoStore"
import { validateBranchName } from "../../utils/branch"
import { isStatusMatrixClean } from "../../utils/stash"

const GIT_REPOS_DIR = FileManager.appGroupDocumentsDirectory + "/git-repos"

export interface GitContext {
  git: any
  fs: any
  dir: string
  gitdir: string
}

export function resolveGitdir(bookmarkName: string): string {
  const repo = findRepo(bookmarkName)
  if (repo) return getGitdirPath(repo)
  const safe = bookmarkName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "repo"
  return GIT_REPOS_DIR + "/" + safe
}

export async function getCtx(bookmarkName: string): Promise<GitContext> {
  const dir = resolveWorkdir(bookmarkName)
  const gitdir = resolveGitdir(bookmarkName)
  if (!(await FileManager.exists(gitdir))) {
    await FileManager.createDirectory(gitdir, true)
  }
  if (!(await FileManager.exists(dir))) {
    throw new Error("工作区无法访问，请移除后重新添加目录: " + dir)
  }
  const { git } = await loadGitEngine(
    typeof (Script as any)?.directory === "string"
      ? (Script as any).directory
      : undefined
  )
  const fs = createFS(gitdir, dir)
  return { git, fs, dir, gitdir }
}

let keepAliveRefCount = 0
let keepAliveRunning = false

export async function runWithBackgroundKeepAlive<T>(
  operation: () => Promise<T>
): Promise<T> {
  let tracked = false
  try {
    if (Script.env === "index") {
      tracked = true
      keepAliveRefCount++
      if (keepAliveRefCount === 1 && !keepAliveRunning) {
        keepAliveRunning = Boolean(await BackgroundKeeper.keepAlive())
      }
    }
    return await operation()
  } finally {
    if (tracked) {
      keepAliveRefCount = Math.max(0, keepAliveRefCount - 1)
      if (keepAliveRefCount === 0 && keepAliveRunning) {
        keepAliveRunning = false
        await BackgroundKeeper.stopKeepAlive()
      }
    }
  }
}

export async function isWorkdirEffectivelyEmpty(dir: string): Promise<boolean> {
  try {
    const items = await FileManager.readDirectory(dir)
    return !items.some((item: string) => {
      const name = String(item || "")
        .split("/")
        .filter(Boolean)
        .pop()
      return !!name && name !== ".DS_Store" && name.toLowerCase() !== ".git"
    })
  } catch (_e) {
    return false
  }
}

export async function runWithEmptyDirCleanup(
  fs: any,
  operation: () => Promise<void>
): Promise<void> {
  fs.clearEmptyWorkdirParentCandidates?.()
  try {
    await operation()
    await fs.pruneEmptyWorkdirParents?.()
  } catch (error) {
    fs.clearEmptyWorkdirParentCandidates?.()
    throw error
  }
}

export async function checkoutWithEmptyDirCleanup(
  git: any,
  fs: any,
  options: Record<string, unknown>
): Promise<void> {
  await runWithEmptyDirCleanup(fs, () => git.checkout({ fs, ...options }))
}

export async function ensureWorktreeMaterialized(
  git: any,
  fs: any,
  dir: string,
  gitdir: string
): Promise<void> {
  if (!(await FileManager.exists(gitdir + "/HEAD"))) return
  if (!(await isWorkdirEffectivelyEmpty(dir))) return
  try {
    await git.resolveRef({ fs, dir, gitdir, ref: "HEAD" })
  } catch (_e) {
    return
  }
  await checkoutWithEmptyDirCleanup(git, fs, {
    dir,
    gitdir,
    force: true,
  })
}

/** 检查是否存在进行中的合并状态，供不兼容合并中间态的写操作入口守卫。 */
export async function assertNoMergeState(gitdir: string): Promise<void> {
  if (typeof FileManager?.exists !== "function") return
  if (
    (await FileManager.exists(gitdir.replace(/\/+$/, "") + "/gitgit-merge-state.json")) ||
    (await FileManager.exists(gitdir.replace(/\/+$/, "") + "/MERGE_HEAD"))
  ) {
    throw new Error("当前存在未完成的合并，请先在「合并冲突」页完成或中止合并")
  }
}

/** 构造安全的工作区绝对路径，避免相对路径被 createFS 路由到 gitdir 内部同名文件/目录。 */
export function worktreeFilePath(dir: string, filepath: string): string {
  const base = dir.replace(/\/+$/, "")
  const clean = String(filepath || "").replace(/^\.\/+/, "").replace(/^\/+/, "")
  if (!clean || clean === ".") return base
  const parts = clean.split("/")
  if (parts.some((p) => !p || p === "." || p === ".." || /[\x00]/.test(p))) {
    throw new Error("工作区文件路径无效: " + filepath)
  }
  return base + "/" + parts.join("/")
}
export async function writeUnbornHead(fs: any, branch: string): Promise<void> {
  try {
    await fs.writeFile("HEAD", `ref: refs/heads/${branch}\n`)
  } catch (_e) {
    // HEAD 写失败不阻断主流程
  }
}

/**
 * 把 HEAD 写成符号引用指向 refs/heads/<branch>。
 * isomorphic-git 的 writeRef(symbolic:true) 会自己补 `ref: ` 前缀，
 * 直接写文件避免双重 `ref:` 前缀损坏 HEAD。
 */
export async function writeSymbolicHead(fs: any, branch: string): Promise<void> {
  await fs.writeFile("HEAD", `ref: refs/heads/${branch}\n`)
}

/** 从 HEAD 解析当前分支名（含空仓 unborn） */
export async function readSymbolicHeadBranch(fs: any): Promise<string | null> {
  try {
    const head = await fs.readFile("HEAD", "utf8")
    const match = String(head).match(/^ref:\s*refs\/heads\/(\S+)/m)
    return match ? match[1].trim() : null
  } catch (_e) {
    return null
  }
}

/**
 * 严格读取 HEAD 后再询问引擎。部分引擎路径会把底层读取异常折叠为无分支，
 * 因此不能仅凭 currentBranch 的空值认定 detached；真实缺失或分离 HEAD 才返回 null。
 * 保留 readSymbolicHeadBranch 供其它既有调用使用，不扩大其它动作的容错修改。
 */
export async function resolveCurrentBranch(
  git: any,
  fs: any,
  dir: string,
  gitdir: string
): Promise<string | null> {
  let head: string
  try {
    head = String(await (fs.promises || fs).readFile(gitdir + "/HEAD", "utf8")).trim()
  } catch (error: any) {
    if (error?.code === "ENOENT") return null
    throw error
  }
  const symbolic = head.match(/^ref:\s*(refs\/\S+)$/)
  const local = symbolic?.[1].startsWith("refs/heads/") ? symbolic[1].slice("refs/heads/".length) : null
  if (local !== null) validateBranchName(local)
  if (!symbolic && !/^[0-9a-f]{40}$/i.test(head)) throw new Error("HEAD 内容无效，无法读取当前分支")
  // 引擎抛出的枚举/解析错误必须保留，不能用兜底值掩盖。
  const branch = await git.currentBranch({ fs, dir, gitdir, fullname: false })
  if (symbolic && local !== null) return branch || local
  return null
}

/** 是否已有至少一次提交 */
export async function hasAnyCommit(
  git: any,
  fs: any,
  dir: string,
  gitdir: string
): Promise<boolean> {
  try {
    const log = await git.log({ fs, dir, gitdir, depth: 1 })
    return Array.isArray(log) && log.length > 0
  } catch (_e) {
    return false
  }
}

/** 把身份写入仓库 git config */
export async function ensureGitConfigAuthor(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  author: { name: string; email: string }
): Promise<void> {
  try {
    await git.setConfig({ fs, dir, gitdir, path: "user.name", value: author.name })
    await git.setConfig({ fs, dir, gitdir, path: "user.email", value: author.email })
  } catch (_e) {
    // 身份配置失败不阻断主流程
  }
}

/** 分支切换前确认工作区干净 */
export async function assertWorktreeCleanForCheckout(
  git: any,
  fs: any,
  dir: string,
  gitdir: string
): Promise<void> {
  const matrix = await scanMutationMatrix({ git, fs, dir, gitdir }, "写操作切换前检查")
  if (!isStatusMatrixClean(matrix)) {
    throw new Error("请先提交、暂存到 Stash 或丢弃当前改动，再切换分支")
  }
}

/**
 * 拉取/合并前确认安全（对齐原生 Git 语义）：
 * 1. 已跟踪文件或索引存在未提交改动时拒绝（防止合并后 forceCheckoutRef 抹掉本地修改）；
 * 2. 未跟踪文件与目标分支树存在路径（含大小写折叠）冲突时拒绝；无关未跟踪文件保留放行。
 */
export async function assertWorktreeSafeForMerge(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  targetRef?: string
): Promise<void> {
  const matrix = await scanMutationMatrix({ git, fs, dir, gitdir }, "写操作合并前检查")
  const untracked: string[] = []
  for (const row of matrix) {
    const [filepath, head, workdir, stage] = row
    if (head === 1 && workdir === 1 && stage === 1) continue
    if (head === 0 && workdir === 2 && stage === 0) {
      untracked.push(filepath)
      continue
    }
    throw new Error("请先提交、暂存到 Stash 或丢弃当前改动，再拉取或合并")
  }
  if (untracked.length > 0 && targetRef) {
    let targetFiles: string[] = []
    try {
      targetFiles = await git.listFiles({ fs, dir, gitdir, ref: targetRef })
    } catch (_e) {
      targetFiles = []
    }
    if (targetFiles.length > 0) {
      const targetFolded = new Set(
        targetFiles.map((p) => p.normalize("NFC").toLowerCase())
      )
      const hit = untracked.find((p) =>
        targetFolded.has(p.normalize("NFC").toLowerCase())
      )
      if (hit) {
        throw new Error(`拉取或合并会覆盖本地未跟踪文件：${hit}`)
      }
    }
  }
}

/** 强制 checkout 到目标 ref，使工作区与 index 与 ref 完全一致 */
export async function forceCheckoutRef(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  ref: string
): Promise<void> {
  await checkoutWithEmptyDirCleanup(git, fs, {
    dir,
    gitdir,
    ref,
    force: true,
    // HEAD is a source tree here (e.g. abort-merge fallback), not a request to detach.
    // Named branch switches and explicit OID checkouts retain their original semantics.
    noUpdateHead: ref === "HEAD",
  })
}
