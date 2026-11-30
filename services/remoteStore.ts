/**
 * services/remoteStore.ts - 纯远端模式轻量化本地缓存与收藏持久化（带进程内写穿缓存）
 *
 * 仅保存：
 * 1. 用户置顶与收藏的仓库 / Gist 列表
 * 2. 最近一次拉取的 GitHub 仓库 / Gist / 消息通知缓存快照
 *
 * 性能优化：
 * - 进程内内存写穿缓存（绑定当前 Storage 实例引用，切换或测试替换自动失效），
 *   高频 read* 零跨桥、零重复 JSON 反序列化；
 * - 写盘前做轻量签名去重，数据未变化时跳过同步 Storage.set 磁盘 IO。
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
  pinnedGists: PREFIX + "pinnedGists",
  bookmarkedGists: PREFIX + "bookmarkedGists",
  cachedGists: PREFIX + "cachedGists",
  cachedStarredGists: PREFIX + "cachedStarredGists",
  cachedNotifications: PREFIX + "cachedNotifications",
  cachedNotificationActivities: PREFIX + "cachedNotificationActivities",
  searchHistory: PREFIX + "searchHistory",
} as const

export interface RemoteReposCache {
  repos: GitHubRepo[]
  updatedAt: number
}

// === 进程内写穿缓存（自动感知 Storage 实例替换） ===
let boundStorageRef: unknown = null
const memCache = new Map<string, unknown>()
const lastWriteSig = new Map<string, string>()

function syncStorageRef(): void {
  const current = typeof Storage !== "undefined" ? Storage : null
  if (current !== boundStorageRef) {
    boundStorageRef = current
    memCache.clear()
    lastWriteSig.clear()
  }
}

function getCached<T>(key: string, loader: () => T): T {
  syncStorageRef()
  if (memCache.has(key)) return memCache.get(key) as T
  const value = loader()
  memCache.set(key, value)
  return value
}

function setCached(key: string, value: unknown, sig?: string): boolean {
  syncStorageRef()
  if (sig !== undefined && lastWriteSig.get(key) === sig && memCache.has(key)) {
    memCache.set(key, value)
    return false
  }
  memCache.set(key, value)
  if (sig !== undefined) lastWriteSig.set(key, sig)
  Storage.set(key, value)
  return true
}

function removeCached(key: string): void {
  syncStorageRef()
  memCache.delete(key)
  lastWriteSig.delete(key)
  Storage.remove(key)
}

function reposSignature(repos: GitHubRepo[]): string {
  let out = `${repos.length}:`
  for (let i = 0; i < repos.length; i++) {
    const r = repos[i]
    out += `${r.fullName}|${r.private ? 1 : 0}|${r.stargazersCount}|${r.forksCount ?? 0}|${r.pushedAt || r.updatedAt}|${r.description || ""};`
  }
  return out
}

function gistsSignature(gists: GitHubGist[]): string {
  let out = `${gists.length}:`
  for (let i = 0; i < gists.length; i++) {
    const g = gists[i]
    out += `${g.id}|${g.public ? 1 : 0}|${g.updatedAt}|${g.description || ""}|${g.files?.length || 0};`
  }
  return out
}

function notificationsSignature(items: GitHubNotification[]): string {
  let out = `${items.length}:`
  for (let i = 0; i < items.length; i++) {
    const n = items[i]
    out += `${n.id}|${n.unread ? 1 : 0}|${n.updatedAt}|${n.subject.title};`
  }
  return out
}

function normFullName(fullName: string): string {
  return String(fullName || "").trim()
}

function sameFullName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

// === 置顶仓库 ===

export function readPinnedRepos(): string[] {
  const list = getCached<string[]>(KEYS.pinnedRepos, () => {
    const raw = Storage.get<string[]>(KEYS.pinnedRepos)
    return Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.includes("/")) : []
  })
  return [...list]
}

export function isRepoPinned(fullName: string): boolean {
  return getCached<string[]>(KEYS.pinnedRepos, () => {
    const raw = Storage.get<string[]>(KEYS.pinnedRepos)
    return Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.includes("/")) : []
  }).some((item) => sameFullName(item, fullName))
}

export function togglePinnedRepo(fullName: string): string[] {
  const normalized = normFullName(fullName)
  if (!normalized) return readPinnedRepos()
  const current = readPinnedRepos()
  const exists = current.some((item) => sameFullName(item, normalized))
  const next = exists
    ? current.filter((item) => !sameFullName(item, normalized))
    : [normalized, ...current]
  setCached(KEYS.pinnedRepos, next)
  return [...next]
}

export function removePinnedRepo(fullName: string): string[] {
  const current = readPinnedRepos()
  const next = current.filter((item) => !sameFullName(item, fullName))
  if (next.length !== current.length) setCached(KEYS.pinnedRepos, next)
  return [...next]
}

export function renamePinnedAndBookmarkedRepo(oldFullName: string, updated: GitHubRepo): void {
  if (!oldFullName || sameFullName(oldFullName, updated.fullName)) return
  const pins = readPinnedRepos()
  if (pins.some((item) => sameFullName(item, oldFullName))) {
    const nextPins = Array.from(
      new Set(pins.map((item) => (sameFullName(item, oldFullName) ? updated.fullName : item)))
    )
    setCached(KEYS.pinnedRepos, nextPins)
  }
  const books = readBookmarkedRepos()
  if (books.some((item) => sameFullName(item.fullName, oldFullName))) {
    const nextBooks = books.map((item) =>
      sameFullName(item.fullName, oldFullName) ? { ...updated } : item
    )
    setCached(KEYS.bookmarkedRepos, nextBooks)
  }
}

// === 手动添加的外部仓库（如非本人的开源仓库） ===

export function readBookmarkedRepos(): GitHubRepo[] {
  const list = getCached<GitHubRepo[]>(KEYS.bookmarkedRepos, () => {
    const raw = Storage.get<GitHubRepo[]>(KEYS.bookmarkedRepos)
    return Array.isArray(raw) ? raw : []
  })
  return list.map((r) => ({ ...r }))
}

export function upsertBookmarkedRepo(repo: GitHubRepo): GitHubRepo[] {
  const current = readBookmarkedRepos()
  const filtered = current.filter((item) => !sameFullName(item.fullName, repo.fullName))
  const next = [{ ...repo }, ...filtered]
  setCached(KEYS.bookmarkedRepos, next)
  return next.map((r) => ({ ...r }))
}

export function removeBookmarkedRepo(fullName: string): GitHubRepo[] {
  const current = readBookmarkedRepos()
  const next = current.filter((item) => !sameFullName(item.fullName, fullName))
  if (next.length !== current.length) setCached(KEYS.bookmarkedRepos, next)
  return next.map((r) => ({ ...r }))
}

// === 仓库列表快照（首屏秒开 + 桌面小组件） ===

export function readCachedRepos(): RemoteReposCache {
  const repos = getCached<GitHubRepo[]>(KEYS.cachedRepos, () => {
    const raw = Storage.get<GitHubRepo[]>(KEYS.cachedRepos)
    return Array.isArray(raw) ? raw : []
  })
  const updatedAt = getCached<number>(KEYS.cachedReposAt, () => {
    const v = Number(Storage.get<number>(KEYS.cachedReposAt) ?? 0)
    return Number.isFinite(v) ? v : 0
  })
  return {
    repos: repos.slice(),
    updatedAt,
  }
}

export function writeCachedRepos(repos: GitHubRepo[]): boolean {
  const clean = repos.map((r) => ({ ...r }))
  const changed = setCached(KEYS.cachedRepos, clean, reposSignature(clean))
  const now = Date.now()
  if (changed) {
    setCached(KEYS.cachedReposAt, now)
  } else {
    memCache.set(KEYS.cachedReposAt, now)
  }
  return changed
}

// === 星标仓库列表缓存 ===

export function readCachedStarredRepos(): GitHubRepo[] {
  const repos = getCached<GitHubRepo[]>(KEYS.cachedStarredRepos, () => {
    const raw = Storage.get<GitHubRepo[]>(KEYS.cachedStarredRepos)
    return Array.isArray(raw) ? raw : []
  })
  return repos.slice()
}

export function writeCachedStarredRepos(repos: GitHubRepo[]): boolean {
  const clean = repos.map((r) => ({ ...r }))
  return setCached(KEYS.cachedStarredRepos, clean, reposSignature(clean))
}

// === Gist 置顶、外部关注与列表缓存 ===

export function readPinnedGists(): string[] {
  const list = getCached<string[]>(KEYS.pinnedGists, () => {
    const raw = Storage.get<string[]>(KEYS.pinnedGists)
    return Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.trim().length > 0) : []
  })
  return [...list]
}

export function isGistPinned(gistId: string): boolean {
  const id = String(gistId || "").trim()
  return Boolean(id) && readPinnedGists().includes(id)
}

export function togglePinnedGist(gistId: string): string[] {
  const id = String(gistId || "").trim()
  if (!id) return readPinnedGists()
  const current = readPinnedGists()
  const next = current.includes(id) ? current.filter((x) => x !== id) : [id, ...current]
  setCached(KEYS.pinnedGists, next)
  return [...next]
}

export function removePinnedGist(gistId: string): string[] {
  const id = String(gistId || "").trim()
  const current = readPinnedGists()
  const next = current.filter((x) => x !== id)
  if (next.length !== current.length) setCached(KEYS.pinnedGists, next)
  return [...next]
}

export function readBookmarkedGists(): GitHubGist[] {
  const list = getCached<GitHubGist[]>(KEYS.bookmarkedGists, () => {
    const raw = Storage.get<GitHubGist[]>(KEYS.bookmarkedGists)
    return Array.isArray(raw) ? raw : []
  })
  return list.slice()
}

export function upsertBookmarkedGist(gist: GitHubGist): GitHubGist[] {
  const current = readBookmarkedGists()
  const next = [
    { ...gist, files: [...(gist.files || [])] },
    ...current.filter((g) => g.id !== gist.id),
  ]
  setCached(KEYS.bookmarkedGists, next)
  return next.slice()
}

export function removeBookmarkedGist(gistId: string): GitHubGist[] {
  const current = readBookmarkedGists()
  const next = current.filter((g) => g.id !== gistId)
  if (next.length !== current.length) setCached(KEYS.bookmarkedGists, next)
  return next.slice()
}

export function readCachedGists(): GitHubGist[] {
  const list = getCached<GitHubGist[]>(KEYS.cachedGists, () => {
    const raw = Storage.get<GitHubGist[]>(KEYS.cachedGists)
    return Array.isArray(raw) ? raw : []
  })
  return list.slice()
}

export function writeCachedGists(gists: GitHubGist[]): boolean {
  return setCached(KEYS.cachedGists, gists, gistsSignature(gists))
}

export function readCachedStarredGists(): GitHubGist[] {
  const list = getCached<GitHubGist[]>(KEYS.cachedStarredGists, () => {
    const raw = Storage.get<GitHubGist[]>(KEYS.cachedStarredGists)
    return Array.isArray(raw) ? raw : []
  })
  return list.slice()
}

export function writeCachedStarredGists(gists: GitHubGist[]): boolean {
  return setCached(KEYS.cachedStarredGists, gists, gistsSignature(gists))
}

// === 消息通知缓存 ===

export function readCachedNotifications(): GitHubNotification[] {
  const list = getCached<GitHubNotification[]>(KEYS.cachedNotifications, () => {
    const raw = Storage.get<GitHubNotification[]>(KEYS.cachedNotifications)
    return Array.isArray(raw) ? raw : []
  })
  return list.slice()
}

export function writeCachedNotifications(items: GitHubNotification[]): boolean {
  return setCached(KEYS.cachedNotifications, items, notificationsSignature(items))
}

export function readCachedNotificationActivities(): Record<string, NotificationActivity> {
  const map = getCached<Record<string, NotificationActivity>>(KEYS.cachedNotificationActivities, () => {
    const raw = Storage.get<Record<string, NotificationActivity>>(KEYS.cachedNotificationActivities)
    return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {}
  })
  return { ...map }
}

export function writeCachedNotificationActivities(
  map: Record<string, NotificationActivity>
): boolean {
  const keys = Object.keys(map)
  const trimmed: Record<string, NotificationActivity> = {}
  const slice = keys.length > 120 ? keys.slice(keys.length - 120) : keys
  for (const k of slice) trimmed[k] = map[k]
  const sig = slice.map((k) => `${k}:${trimmed[k]?.state || ""}:${trimmed[k]?.summaryText || ""}`).join("|")
  return setCached(KEYS.cachedNotificationActivities, trimmed, sig)
}

// === GitHub 搜索历史 ===

export function readSearchHistory(): string[] {
  const list = getCached<string[]>(KEYS.searchHistory, () => {
    const raw = Storage.get<string[]>(KEYS.searchHistory)
    return Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.trim().length > 0) : []
  })
  return [...list]
}

export function addSearchHistory(term: string): string[] {
  const clean = term.trim()
  if (!clean) return readSearchHistory()
  const current = readSearchHistory()
  const next = [
    clean,
    ...current.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
  ].slice(0, 8)
  setCached(KEYS.searchHistory, next)
  return [...next]
}

export function clearSearchHistory(): void {
  removeCached(KEYS.searchHistory)
}

export function clearRemoteCaches(): void {
  removeCached(KEYS.cachedRepos)
  removeCached(KEYS.cachedReposAt)
  removeCached(KEYS.cachedStarredRepos)
  removeCached(KEYS.cachedGists)
  removeCached(KEYS.cachedStarredGists)
  removeCached(KEYS.cachedNotifications)
  removeCached(KEYS.cachedNotificationActivities)
}
