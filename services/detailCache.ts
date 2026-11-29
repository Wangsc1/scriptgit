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

export interface RepoDetailSnapshot {
  repo: GitHubRepo
  branches: GitHubBranch[]
  branch: string
  summary: RepoHomeSummary | null
  readme: { path: string; content: string } | null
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

const repoDetailCache = new Map<string, RepoDetailSnapshot>()
const gistDetailCache = new Map<string, GistDetailSnapshot>()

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
}
