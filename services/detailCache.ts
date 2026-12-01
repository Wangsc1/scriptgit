/**
 * services/detailCache.ts - 仓库详情与 Gist 详情的内存快照缓存
 *
 * 供启动预加载器（preloader）与详情页（RepoDetailPage / GistDetailPage）共享：
 * 进入已预热或刚浏览过的仓库/Gist 时首帧直出全部内容，避免转圈等待与布局跳动。
 */

import type { GitHubRepo } from "../types/git"
import type {
  GitHubBranch,
  GitHubForkStatus,
  GitHubGist,
  GitHubSubscriptionLevel,
} from "../types/github"
import type { RepoHomeSummary } from "../api/githubApi"
import { getRepoReadme, getRepoReadmeHtml } from "../api/githubApi"

export interface RepoDetailSnapshot {
  repo: GitHubRepo
  branches: GitHubBranch[]
  branch: string
  summary: RepoHomeSummary | null
  readme: { path: string; content: string } | null
  readmeHtml?: { path: string; html: string } | null
  readmeLoaded: boolean
  starred: boolean
  subscription?: GitHubSubscriptionLevel
  forkStatus?: GitHubForkStatus | null
  updatedAt: number
}

export interface GistDetailSnapshot {
  gist: GitHubGist
  starred: boolean
  updatedAt: number
}

type ReadmeValue = { path: string; content: string; htmlUrl: string } | null
type ReadmeHtmlValue = { path: string; html: string } | null

const repoDetailCache = new Map<string, RepoDetailSnapshot>()
const gistDetailCache = new Map<string, GistDetailSnapshot>()
const readmeInFlight = new Map<string, Promise<ReadmeValue>>()
const readmeFreshCache = new Map<string, { value: ReadmeValue; at: number }>()
const readmeHtmlInFlight = new Map<string, Promise<ReadmeHtmlValue>>()
const readmeHtmlFreshCache = new Map<string, { value: ReadmeHtmlValue; at: number }>()

function readmeCacheKey(fullName: string, ref?: string): string {
  return `${fullName.toLowerCase()}::${(ref || "").trim()}`
}

/**
 * 在途去重拉取仓库 README：
 * - 点击仓库行时可先调 prefetchRepoReadme 利用转场动画提前发起请求；
 * - RepoDetailPage 进入时直接复用同一在途 Promise 或 15 秒内已就绪的结果，零重复请求。
 */
export function getOrFetchRepoReadme(
  fullName: string,
  ref?: string,
  force = false
): Promise<ReadmeValue> {
  const key = readmeCacheKey(fullName, ref)
  if (!force) {
    const fresh = readmeFreshCache.get(key)
    if (fresh && Date.now() - fresh.at < 15_000) {
      return Promise.resolve(fresh.value)
    }
    const pending = readmeInFlight.get(key)
    if (pending) return pending
  }
  const promise = getRepoReadme(fullName, ref)
    .then((res) => {
      readmeFreshCache.set(key, { value: res, at: Date.now() })
      while (readmeFreshCache.size > 30) {
        const oldest = readmeFreshCache.keys().next().value
        if (oldest === undefined) break
        readmeFreshCache.delete(oldest)
      }
      return res
    })
    .finally(() => {
      if (readmeInFlight.get(key) === promise) {
        readmeInFlight.delete(key)
      }
    })
  readmeInFlight.set(key, promise)
  return promise
}

/** 静默预取仓库 README（点击仓库行准备转场时触发，失败静默忽略） */
export function prefetchRepoReadme(fullName: string, ref?: string): void {
  const snap = getRepoSnapshot(fullName)
  if (snap && snap.readmeLoaded && Date.now() - snap.updatedAt < 15_000) return
  void getOrFetchRepoReadme(fullName, ref, false).catch(() => {})
}

/** 在途去重拉取 GitHub 官方渲染的 README HTML */
export function getOrFetchRepoReadmeHtml(
  fullName: string,
  ref?: string,
  force = false
): Promise<ReadmeHtmlValue> {
  const key = readmeCacheKey(fullName, ref)
  if (!force) {
    const fresh = readmeHtmlFreshCache.get(key)
    if (fresh && Date.now() - fresh.at < 15_000) {
      return Promise.resolve(fresh.value)
    }
    const pending = readmeHtmlInFlight.get(key)
    if (pending) return pending
  }
  const promise = getRepoReadmeHtml(fullName, ref)
    .then((res) => {
      readmeHtmlFreshCache.set(key, { value: res, at: Date.now() })
      while (readmeHtmlFreshCache.size > 30) {
        const oldest = readmeHtmlFreshCache.keys().next().value
        if (oldest === undefined) break
        readmeHtmlFreshCache.delete(oldest)
      }
      return res
    })
    .finally(() => {
      if (readmeHtmlInFlight.get(key) === promise) {
        readmeHtmlInFlight.delete(key)
      }
    })
  readmeHtmlInFlight.set(key, promise)
  return promise
}

/** 静默预取 GitHub 官方渲染的 README HTML（点击仓库行准备转场时触发） */
export function prefetchRepoReadmeHtml(fullName: string, ref?: string): void {
  const snap = getRepoSnapshot(fullName)
  if (snap && snap.readmeLoaded && snap.readmeHtml !== undefined && Date.now() - snap.updatedAt < 15_000) return
  void getOrFetchRepoReadmeHtml(fullName, ref, false).catch(() => {})
}

export function getRepoSnapshot(fullName: string): RepoDetailSnapshot | undefined {
  return repoDetailCache.get(fullName.toLowerCase())
}

export function saveRepoSnapshot(
  fullName: string,
  snap: Omit<RepoDetailSnapshot, "updatedAt"> & { updatedAt?: number }
): void {
  const key = fullName.toLowerCase()
  if (repoDetailCache.has(key)) repoDetailCache.delete(key)
  repoDetailCache.set(key, { ...snap, updatedAt: snap.updatedAt ?? Date.now() })
  while (repoDetailCache.size > 30) {
    const oldest = repoDetailCache.keys().next().value
    if (oldest === undefined) break
    repoDetailCache.delete(oldest)
  }
}

export function deleteRepoSnapshot(fullName: string): void {
  repoDetailCache.delete(fullName.toLowerCase())
}

export function getGistSnapshot(gistId: string): GistDetailSnapshot | undefined {
  return gistDetailCache.get(gistId)
}

export function saveGistSnapshot(
  gistId: string,
  snap: Omit<GistDetailSnapshot, "updatedAt"> & { updatedAt?: number }
): void {
  if (gistDetailCache.has(gistId)) gistDetailCache.delete(gistId)
  gistDetailCache.set(gistId, { ...snap, updatedAt: snap.updatedAt ?? Date.now() })
  while (gistDetailCache.size > 30) {
    const oldest = gistDetailCache.keys().next().value
    if (oldest === undefined) break
    gistDetailCache.delete(oldest)
  }
}

export function deleteGistSnapshot(gistId: string): void {
  gistDetailCache.delete(gistId)
}

export function clearDetailCaches(): void {
  repoDetailCache.clear()
  gistDetailCache.clear()
  readmeInFlight.clear()
  readmeFreshCache.clear()
  readmeHtmlInFlight.clear()
  readmeHtmlFreshCache.clear()
}
