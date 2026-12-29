/**
 * services/remoteStore.ts - 纯远端模式轻量化本地缓存与收藏持久化（带进程内写穿缓存）
 *
 * 仅保存：
 * 1. 用户置顶与收藏的仓库 / Gist 列表
 * 2. 最近一次拉取的 GitHub 仓库 / Gist / 消息通知缓存快照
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
  widgetUnread: PREFIX + "widgetUnread",
  widgetTopRepos: PREFIX + "widgetTopRepos",
  widgetLastBgSyncAt: PREFIX + "widgetLastBgSyncAt",
} as const

export interface RemoteReposCache {
  repos: GitHubRepo[]
  updatedAt: number
}

// === 进程内写穿缓存（自动感知 Storage 实例替换） ===
let boundStorageRef: unknown = null
let lastPersistedReposAt = 0
const memCache = new Map<string, unknown>()
const lastWriteSig = new Map<string, string>()

function syncStorageRef(): void {
  const current = typeof Storage !== "undefined" ? Storage : null
  if (current !== boundStorageRef) {
    boundStorageRef = current
    lastPersistedReposAt = 0
    memCache.clear()
    lastWriteSig.clear()
  }
}

function getCached<T>(key: string, loader: () => T, sigFn?: (val: T) => string): T {
  syncStorageRef()
  if (memCache.has(key)) return memCache.get(key) as T
  const value = loader()
  memCache.set(key, value)
  if (sigFn) {
    lastWriteSig.set(key, sigFn(value))
  }
  return value
}

function setCached(key: string, value: unknown, sig?: string): boolean {
  syncStorageRef()
  if (sig !== undefined && lastWriteSig.get(key) === sig && memCache.has(key)) {
    memCache.set(key, value)
    return false
  }
  if (Storage.set(key, value) === false) throw new Error("本地存储写入失败，请检查可用空间后重试")
  memCache.set(key, value)
  if (sig !== undefined) lastWriteSig.set(key, sig)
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
    const perm = r.permissions ? `${r.permissions.admin ? 1 : 0}${r.permissions.push ? 1 : 0}` : ""
    const topicsStr = r.topics?.length ? r.topics.join(",") : ""
    out += `${r.fullName}|${r.fork ? 1 : 0}|${r.private ? 1 : 0}|${r.archived ? 1 : 0}|${r.defaultBranch || ""}|${r.language || ""}|${r.stargazersCount}|${r.forksCount ?? 0}|${r.openIssuesCount ?? 0}|${r.pushedAt || r.updatedAt}|${r.description || ""}|${r.homepage || ""}|${topicsStr}|${r.license?.spdxId || ""}|${perm};`
  }
  return out
}

function gistsSignature(gists: GitHubGist[]): string {
  let out = `${gists.length}:`
  for (let i = 0; i < gists.length; i++) {
    const g = gists[i]
    const fNames = g.files?.map((f) => f.filename).join(",") || ""
    out += `${g.id}|${g.public ? 1 : 0}|${g.updatedAt}|${g.comments ?? 0}|${g.description || ""}|${fNames};`
  }
  return out
}

function notificationsSignature(items: GitHubNotification[]): string {
  let out = `${items.length}:`
  for (let i = 0; i < items.length; i++) {
    const n = items[i]
    out += `${n.id}|${n.unread ? 1 : 0}|${n.reason || ""}|${n.updatedAt}|${n.lastReadAt || ""}|${n.subject.title};`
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
    const seen = new Set<string>()
    const nextPins: string[] = []
    for (const item of pins) {
      const val = sameFullName(item, oldFullName) ? updated.fullName : item
      const lower = val.toLowerCase()
      if (!seen.has(lower)) {
        seen.add(lower)
        nextPins.push(val)
      }
    }
    setCached(KEYS.pinnedRepos, nextPins)
  }
  const books = readBookmarkedRepos()
  if (books.some((item) => sameFullName(item.fullName, oldFullName))) {
    const seen = new Set<string>()
    const nextBooks: GitHubRepo[] = []
    for (const item of books) {
      const val = sameFullName(item.fullName, oldFullName) ? { ...updated } : item
      const lower = val.fullName.toLowerCase()
      if (!seen.has(lower)) {
        seen.add(lower)
        nextBooks.push(val)
      }
    }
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
  const repos = getCached<GitHubRepo[]>(
    KEYS.cachedRepos,
    () => {
      const raw = Storage.get<GitHubRepo[]>(KEYS.cachedRepos)
      return Array.isArray(raw) ? raw : []
    }
  )
  const updatedAt = getCached<number>(KEYS.cachedReposAt, () => {
    const v = Number(Storage.get<number>(KEYS.cachedReposAt) ?? 0)
    const cleanV = Number.isFinite(v) ? v : 0
    lastPersistedReposAt = cleanV
    return cleanV
  })
  return {
    repos: repos.slice(),
    updatedAt,
  }
}

// 仅写回时比较签名，不在首屏读取缓存时遍历全部仓库字段。
function writeRepoList(key: string, repos: GitHubRepo[]): boolean {
  syncStorageRef()
  if (!lastWriteSig.has(key)) {
    const previous = key === KEYS.cachedRepos ? readCachedRepos().repos : readCachedStarredRepos()
    lastWriteSig.set(key, reposSignature(previous))
  }
  return setCached(key, repos.map((r) => ({ ...r })), reposSignature(repos))
}

export function writeCachedRepos(repos: GitHubRepo[]): boolean {
  const changed = writeRepoList(KEYS.cachedRepos, repos)
  const now = Date.now()
  if (changed || now - lastPersistedReposAt > 5 * 60_000) {
    setCached(KEYS.cachedReposAt, now)
    lastPersistedReposAt = now
  } else {
    memCache.set(KEYS.cachedReposAt, now)
  }
  return changed
}

// === 星标仓库列表缓存 ===

export function readCachedStarredRepos(): GitHubRepo[] {
  const repos = getCached<GitHubRepo[]>(
    KEYS.cachedStarredRepos,
    () => {
      const raw = Storage.get<GitHubRepo[]>(KEYS.cachedStarredRepos)
      return Array.isArray(raw) ? raw : []
    }
  )
  return repos.slice()
}

export function writeCachedStarredRepos(repos: GitHubRepo[]): boolean {
  return writeRepoList(KEYS.cachedStarredRepos, repos)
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
  const list = getCached<GitHubGist[]>(
    KEYS.cachedGists,
    () => {
      const raw = Storage.get<GitHubGist[]>(KEYS.cachedGists)
      return Array.isArray(raw) ? raw : []
    },
    gistsSignature
  )
  return list.slice()
}

export function writeCachedGists(gists: GitHubGist[]): boolean {
  if (!memCache.has(KEYS.cachedGists)) readCachedGists()
  return setCached(KEYS.cachedGists, gists, gistsSignature(gists))
}

export function readCachedStarredGists(): GitHubGist[] {
  const list = getCached<GitHubGist[]>(
    KEYS.cachedStarredGists,
    () => {
      const raw = Storage.get<GitHubGist[]>(KEYS.cachedStarredGists)
      return Array.isArray(raw) ? raw : []
    },
    gistsSignature
  )
  return list.slice()
}

export function writeCachedStarredGists(gists: GitHubGist[]): boolean {
  if (!memCache.has(KEYS.cachedStarredGists)) readCachedStarredGists()
  return setCached(KEYS.cachedStarredGists, gists, gistsSignature(gists))
}

// === 消息通知缓存 ===

const notificationsCacheListeners = new Set<(unreadCount: number) => void>()
let notificationsNotifyScheduled = false

function scheduleNotificationsUnreadNotify(): void {
  if (notificationsNotifyScheduled || notificationsCacheListeners.size === 0) return
  notificationsNotifyScheduled = true
  void Promise.resolve().then(() => {
    notificationsNotifyScheduled = false
    const count = getCachedUnreadNotificationCount()
    for (const fn of notificationsCacheListeners) {
      try {
        fn(count)
      } catch {
        // 忽略单个监听异常
      }
    }
  })
}

export function getCachedUnreadNotificationCount(): number {
  const list = readCachedNotifications()
  let count = 0
  for (const item of list) {
    if (item && item.unread) count++
  }
  return count
}

export function subscribeNotificationsCache(
  listener: (unreadCount: number) => void
): () => void {
  notificationsCacheListeners.add(listener)
  return () => {
    notificationsCacheListeners.delete(listener)
  }
}

// 小组件跨进程读取，不能依赖当前 JS 实例的写穿缓存。
export function readPersistedNotifications(): GitHubNotification[] {
  const raw = Storage.get<GitHubNotification[]>(KEYS.cachedNotifications)
  return Array.isArray(raw) ? raw : []
}

export function readCachedNotifications(): GitHubNotification[] {
  const list = getCached<GitHubNotification[]>(
    KEYS.cachedNotifications,
    readPersistedNotifications,
    notificationsSignature
  )
  return list.slice()
}

export function writeCachedNotifications(items: GitHubNotification[]): boolean {
  if (!memCache.has(KEYS.cachedNotifications)) readCachedNotifications()
  const changed = setCached(KEYS.cachedNotifications, items, notificationsSignature(items))
  if (changed) Storage.remove(KEYS.widgetUnread)
  scheduleNotificationsUnreadNotify()
  return changed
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
  // 优先保留当前通知缓存中仍存在的线程，再补齐其余最新项（避免纯数字键按数值升序导致活跃旧线程被丢弃）
  const activeIds = new Set(readCachedNotifications().map((n) => n.id))
  const allKeys = Object.keys(map)
  const prioritized = [
    ...allKeys.filter((k) => activeIds.has(k)),
    ...allKeys.filter((k) => !activeIds.has(k)).slice(-120),
  ].slice(0, 120)
  const trimmed: Record<string, NotificationActivity> = {}
  for (const k of prioritized) trimmed[k] = map[k]
  const sig = prioritized
    .map((k) => {
      const a = trimmed[k]
      return `${k}:${a?.state || ""}:${a?.commentsCount ?? 0}:${a?.actorAvatarUrl || ""}:${a?.summaryText || ""}`
    })
    .join("|")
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

export function addSearchHistory(query: string): string[] {
  const clean = query.trim()
  if (!clean) return readSearchHistory()
  const prev = readSearchHistory().filter((x) => x.toLowerCase() !== clean.toLowerCase())
  const next = [clean, ...prev].slice(0, 15)
  setCached(KEYS.searchHistory, next)
  return [...next]
}

export function clearSearchHistory(): void {
  removeCached(KEYS.searchHistory)
}

const preferences = new Set([KEYS.pinnedRepos, KEYS.bookmarkedRepos, KEYS.pinnedGists, KEYS.bookmarkedGists, KEYS.searchHistory])

export function clearRemoteCaches(keepPreferences = false): void {
  for (const key of Object.values(KEYS)) {
    if (keepPreferences && preferences.has(key)) continue
    removeCached(key)
  }
  lastPersistedReposAt = 0
  scheduleNotificationsUnreadNotify()
}
