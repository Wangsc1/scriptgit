/**
 * services/remoteStore.ts - 纯远端模式轻量化本地缓存与收藏持久化
 *
 * 仅保存：
 * 1. 用户置顶的仓库 fullName 列表（pinnedRepos）
 * 2. 用户手动关注/打开的外部仓库 fullName 列表（bookmarkedRepos）
 * 3. 最近一次拉取的 GitHub 仓库列表快照（供首屏秒开与桌面小组件使用）
 * 4. 最近一次拉取的 Gist 列表缓存（供 Gist Tab 首屏秒开）
 */

import type { GitHubRepo } from "../types/git"
import type { GitHubGist, GitHubNotification, NotificationActivity } from "../types/github"

const PREFIX = "gitgit.v2."

const KEYS = {
  pinnedRepos: PREFIX + "pinnedRepos",
  bookmarkedRepos: PREFIX + "bookmarkedRepos",
  cachedRepos: PREFIX + "cachedRepos",
  cachedReposAt: PREFIX + "cachedReposAt",
  cachedStarredRepos: PREFIX + "cachedStarredRepos",
  cachedGists: PREFIX + "cachedGists",
  cachedNotifications: PREFIX + "cachedNotifications",
  cachedNotificationActivities: PREFIX + "cachedNotificationActivities",
} as const

export interface RemoteReposCache {
  repos: GitHubRepo[]
  updatedAt: number
}

function normFullName(fullName: string): string {
  return String(fullName || "").trim()
}

function sameFullName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

// === 置顶仓库 ===

export function readPinnedRepos(): string[] {
  const raw = Storage.get<string[]>(KEYS.pinnedRepos)
  return Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.includes("/")) : []
}

export function isRepoPinned(fullName: string): boolean {
  return readPinnedRepos().some((item) => sameFullName(item, fullName))
}

export function togglePinnedRepo(fullName: string): string[] {
  const normalized = normFullName(fullName)
  if (!normalized) return readPinnedRepos()
  const current = readPinnedRepos()
  const exists = current.some((item) => sameFullName(item, normalized))
  const next = exists
    ? current.filter((item) => !sameFullName(item, normalized))
    : [normalized, ...current]
  Storage.set(KEYS.pinnedRepos, next)
  return next
}

export function removePinnedRepo(fullName: string): string[] {
  const current = readPinnedRepos()
  const next = current.filter((item) => !sameFullName(item, fullName))
  if (next.length !== current.length) Storage.set(KEYS.pinnedRepos, next)
  return next
}

// === 手动添加的外部仓库（如非本人的开源仓库） ===

export function readBookmarkedRepos(): GitHubRepo[] {
  const raw = Storage.get<GitHubRepo[]>(KEYS.bookmarkedRepos)
  return Array.isArray(raw) ? raw.map((r) => ({ ...r })) : []
}

export function upsertBookmarkedRepo(repo: GitHubRepo): GitHubRepo[] {
  const current = readBookmarkedRepos()
  const filtered = current.filter((item) => !sameFullName(item.fullName, repo.fullName))
  const next = [{ ...repo }, ...filtered]
  Storage.set(KEYS.bookmarkedRepos, next)
  return next
}

export function removeBookmarkedRepo(fullName: string): GitHubRepo[] {
  const current = readBookmarkedRepos()
  const next = current.filter((item) => !sameFullName(item.fullName, fullName))
  if (next.length !== current.length) Storage.set(KEYS.bookmarkedRepos, next)
  return next
}

// === 仓库列表快照（首屏秒开 + 桌面小组件） ===

export function readCachedRepos(): RemoteReposCache {
  const raw = Storage.get<GitHubRepo[]>(KEYS.cachedRepos)
  const updatedAt = Number(Storage.get<number>(KEYS.cachedReposAt) ?? 0)
  return {
    repos: Array.isArray(raw) ? raw.map((r) => ({ ...r })) : [],
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
  }
}

export function writeCachedRepos(repos: GitHubRepo[]): void {
  Storage.set(KEYS.cachedRepos, repos.map((r) => ({ ...r })))
  Storage.set(KEYS.cachedReposAt, Date.now())
}

// === 星标仓库列表缓存 ===

export function readCachedStarredRepos(): GitHubRepo[] {
  const raw = Storage.get<GitHubRepo[]>(KEYS.cachedStarredRepos)
  return Array.isArray(raw) ? raw.map((r) => ({ ...r })) : []
}

export function writeCachedStarredRepos(repos: GitHubRepo[]): void {
  Storage.set(KEYS.cachedStarredRepos, repos.map((r) => ({ ...r })))
}

// === Gist 列表缓存 ===

export function readCachedGists(): GitHubGist[] {
  const raw = Storage.get<GitHubGist[]>(KEYS.cachedGists)
  return Array.isArray(raw) ? raw.map((g) => ({ ...g, files: [...(g.files || [])] })) : []
}

export function writeCachedGists(gists: GitHubGist[]): void {
  Storage.set(KEYS.cachedGists, gists)
}

// === 消息通知缓存 ===

export function readCachedNotifications(): GitHubNotification[] {
  const raw = Storage.get<GitHubNotification[]>(KEYS.cachedNotifications)
  return Array.isArray(raw) ? raw : []
}

export function writeCachedNotifications(items: GitHubNotification[]): void {
  Storage.set(KEYS.cachedNotifications, items)
}

export function readCachedNotificationActivities(): Record<string, NotificationActivity> {
  const raw = Storage.get<Record<string, NotificationActivity>>(KEYS.cachedNotificationActivities)
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {}
}

export function writeCachedNotificationActivities(
  map: Record<string, NotificationActivity>
): void {
  const keys = Object.keys(map)
  const trimmed: Record<string, NotificationActivity> = {}
  const slice = keys.length > 120 ? keys.slice(keys.length - 120) : keys
  for (const k of slice) trimmed[k] = map[k]
  Storage.set(KEYS.cachedNotificationActivities, trimmed)
}

export function clearRemoteCaches(): void {
  Storage.remove(KEYS.cachedRepos)
  Storage.remove(KEYS.cachedReposAt)
  Storage.remove(KEYS.cachedStarredRepos)
  Storage.remove(KEYS.cachedGists)
  Storage.remove(KEYS.cachedNotifications)
  Storage.remove(KEYS.cachedNotificationActivities)
}
