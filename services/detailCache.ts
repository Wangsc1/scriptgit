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
import { getRepoReadmeHtml } from "../api/githubApi"
import { setLruEntry } from "../utils/lru"

export interface RepoDetailSnapshot {
  repo: GitHubRepo
  branches: GitHubBranch[]
  branch: string
  summary: RepoHomeSummary | null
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

type ReadmeHtmlValue = { path: string; html: string } | null

let cacheEpoch = 0
const repoDetailCache = new Map<string, RepoDetailSnapshot>()
const gistDetailCache = new Map<string, GistDetailSnapshot>()
const readmeHtmlInFlight = new Map<string, Promise<ReadmeHtmlValue>>()
const readmeHtmlFreshCache = new Map<string, { value: ReadmeHtmlValue; at: number }>()

function readmeCacheKey(fullName: string, ref?: string): string {
  return `${fullName.toLowerCase()}::${(ref || "").trim()}`
}

/**
 * 在途去重拉取 GitHub 官方渲染的 README HTML：
 * - 点击仓库行时可先调 prefetchRepoReadmeHtml 利用转场动画提前发起请求；
 * - RepoDetailPage 进入时直接复用同一在途 Promise 或 15 秒内已就绪的结果，零重复请求；
 * - 携带代数 cacheEpoch 与在途一致性守卫，防止旧请求覆盖新请求或切账号后跨账号缓存污染。
 */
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
  const reqEpoch = cacheEpoch
  const promise = getRepoReadmeHtml(fullName, ref)
    .then((res) => {
      if (reqEpoch === cacheEpoch && readmeHtmlInFlight.get(key) === promise) {
        setLruEntry(readmeHtmlFreshCache, key, { value: res, at: Date.now() }, 30)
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

/** 静默预取 GitHub 官方渲染的 README HTML（点击仓库行准备转场时触发，失败静默忽略） */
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
  setLruEntry(repoDetailCache, key, { ...snap, updatedAt: snap.updatedAt ?? Date.now() }, 20)
}

export function deleteRepoSnapshot(fullName: string): void {
  const lower = fullName.toLowerCase()
  repoDetailCache.delete(lower)
  const prefix = `${lower}::`
  for (const k of Array.from(readmeHtmlFreshCache.keys())) {
    if (k.startsWith(prefix)) readmeHtmlFreshCache.delete(k)
  }
  for (const k of Array.from(readmeHtmlInFlight.keys())) {
    if (k.startsWith(prefix)) readmeHtmlInFlight.delete(k)
  }
}

export function getGistSnapshot(gistId: string): GistDetailSnapshot | undefined {
  return gistDetailCache.get(gistId)
}

export function saveGistSnapshot(
  gistId: string,
  snap: Omit<GistDetailSnapshot, "updatedAt"> & { updatedAt?: number }
): void {
  setLruEntry(gistDetailCache, gistId, { ...snap, updatedAt: snap.updatedAt ?? Date.now() }, 20)
}

export function deleteGistSnapshot(gistId: string): void {
  gistDetailCache.delete(gistId)
}

export function clearDetailCaches(): void {
  cacheEpoch++
  repoDetailCache.clear()
  gistDetailCache.clear()
  readmeHtmlInFlight.clear()
  readmeHtmlFreshCache.clear()
}
