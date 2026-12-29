/**
 * utils/widgetData.ts - scriptgit 桌面与锁屏小组件数据整合与后台轻量静默刷新
 *
 * - 统一合并我的仓库、手动关注的外部仓库与已置顶的星标仓库，彻底消除置顶计数遗漏
 * - 支持在配置 Token 时做 4 秒短超时轻量后台静默刷新（活跃仓库 Top 30 + 未读通知数），
 *   超时/断网/无权限时零报错瞬退本地缓存，确保小组件永不白屏
 */

import type { GitHubRepo } from "../types/git"
import type { GitHubNotification } from "../types/github"
import { getToken, getVerifiedUser } from "../services/authStore"
import {
  readBookmarkedRepos,
  readPersistedNotifications,
  readCachedRepos,
  readCachedStarredRepos,
  readPinnedRepos,
} from "../services/remoteStore"

const API_BASE = "https://api.github.com"
const REFRESH_COOLDOWN_MS = 2 * 60_000
const REFRESH_TIMEOUT_MS = 4_000
const WIDGET_UNREAD_KEY = "gitgit.v2.widgetUnread"
const WIDGET_REPOS_KEY = "gitgit.v2.widgetTopRepos"
const WIDGET_SYNC_AT_KEY = "gitgit.v2.widgetLastBgSyncAt"

export interface WidgetRepoEntry {
  repo: GitHubRepo
  pinned: boolean
  isForeign: boolean
  displayName: string
}

export interface WidgetSnapshot {
  total: number
  pinnedCount: number
  publicCount: number
  privateCount: number
  starredCount: number
  unreadCount: number
  hasMoreUnread: boolean
  displayRepos: WidgetRepoEntry[]
  updatedAt: number
  syncedLive: boolean
  hasToken: boolean
}

function repoTimestamp(repo: GitHubRepo): number {
  const raw = repo.pushedAt || repo.updatedAt || ""
  if (!raw) return 0
  const ts = Date.parse(raw)
  return Number.isFinite(ts) ? ts : 0
}

/** 合并并去重多个仓库数组（优先保留前者最新数据） */
export function mergeUniqueRepos(...lists: GitHubRepo[][]): GitHubRepo[] {
  const seen = new Map<string, GitHubRepo>()
  for (const list of lists) {
    for (const repo of list) {
      if (!repo?.fullName) continue
      const key = repo.fullName.toLowerCase()
      const prev = seen.get(key)
      if (!prev) {
        seen.set(key, repo)
      } else {
        seen.set(key, {
          ...prev,
          ...repo,
          parent: repo.parent ?? prev.parent,
          topics: repo.topics ?? prev.topics,
          subscribersCount: repo.subscribersCount ?? prev.subscribersCount,
          license: repo.license !== undefined ? repo.license : prev.license,
        })
      }
    }
  }
  return Array.from(seen.values())
}

/** 将最新拉取的 Top N 活跃仓库平滑合并进既有全量缓存（保留其余老仓库不截断） */
export function mergeFreshTopRepos(existing: GitHubRepo[], freshTop: GitHubRepo[]): GitHubRepo[] {
  if (freshTop.length === 0) return existing.slice()
  const merged = mergeUniqueRepos(existing, freshTop)
  return merged.sort((a, b) => repoTimestamp(b) - repoTimestamp(a))
}

/** 纯函数：构建桌面与锁屏小组件所需完整视图模型 */
export function buildWidgetSnapshot(input: {
  myRepos: GitHubRepo[]
  starredRepos: GitHubRepo[]
  bookmarkedRepos: GitHubRepo[]
  pinnedFullNames: string[]
  notifications: GitHubNotification[]
  updatedAt: number
  currentLogin?: string
  unreadCountOverride?: number | null
  hasMoreUnread?: boolean
  syncedLive?: boolean
  hasToken?: boolean
}): WidgetSnapshot {
  const loginLower = String(input.currentLogin || "").trim().toLowerCase()
  const pinnedOrder = new Map<string, number>()
  input.pinnedFullNames.forEach((name, idx) => {
    const key = String(name || "").trim().toLowerCase()
    if (key && !pinnedOrder.has(key)) pinnedOrder.set(key, idx)
  })

  // 与 App 首页一致：我的仓库 + 手动关注仓库 = 个人仓库总集
  const personalRepos = mergeUniqueRepos(input.myRepos, input.bookmarkedRepos)
  const personalSet = new Set(personalRepos.map((r) => r.fullName.toLowerCase()))

  // 若用户置顶了某个仅存在于星标列表的开源仓库，一并纳入置顶展示池，避免置顶遗漏
  const pinnedStarredExtras = input.starredRepos.filter(
    (r) => pinnedOrder.has(r.fullName.toLowerCase()) && !personalSet.has(r.fullName.toLowerCase())
  )
  const displayPool = [...personalRepos, ...pinnedStarredExtras]

  displayPool.sort((a, b) => {
    const ka = a.fullName.toLowerCase()
    const kb = b.fullName.toLowerCase()
    const pa = pinnedOrder.has(ka) ? pinnedOrder.get(ka)! : Number.MAX_SAFE_INTEGER
    const pb = pinnedOrder.has(kb) ? pinnedOrder.get(kb)! : Number.MAX_SAFE_INTEGER
    if (pa !== pb) return pa - pb
    return repoTimestamp(b) - repoTimestamp(a)
  })

  const displayRepos: WidgetRepoEntry[] = displayPool.map((repo) => {
    const key = repo.fullName.toLowerCase()
    const owner = (repo.ownerLogin || repo.fullName.split("/")[0] || "").toLowerCase()
    const isForeign = Boolean(loginLower && owner && owner !== loginLower)
    return {
      repo,
      pinned: pinnedOrder.has(key),
      isForeign,
      displayName: isForeign ? repo.fullName : repo.name,
    }
  })

  let publicCount = 0
  let privateCount = 0
  for (const r of personalRepos) {
    if (r.private) privateCount++
    else publicCount++
  }

  const knownPinnedCount = displayRepos.filter((entry) => entry.pinned).length
  const cachedUnread = input.notifications.filter((n) => n.unread).length
  const unreadCount =
    input.unreadCountOverride != null && Number.isFinite(input.unreadCountOverride)
      ? Math.max(0, Math.floor(input.unreadCountOverride))
      : cachedUnread

  return {
    total: personalRepos.length,
    pinnedCount: Math.max(knownPinnedCount, pinnedOrder.size),
    publicCount,
    privateCount,
    starredCount: input.starredRepos.length,
    unreadCount,
    hasMoreUnread: Boolean(input.hasMoreUnread),
    displayRepos,
    updatedAt: input.updatedAt,
    syncedLive: Boolean(input.syncedLive),
    hasToken: input.hasToken !== undefined ? Boolean(input.hasToken) : true,
  }
}

function mapRawRepo(raw: any): GitHubRepo | null {
  if (!raw || typeof raw !== "object" || !raw.full_name || raw.disabled) return null
  return {
    name: String(raw.name || ""),
    fullName: String(raw.full_name),
    ownerLogin: String(raw.owner?.login || ""),
    ownerAvatarUrl: String(raw.owner?.avatar_url || ""),
    description: raw.description ? String(raw.description) : null,
    homepage: raw.homepage ? String(raw.homepage) : null,
    url: String(raw.clone_url || raw.html_url || ""),
    htmlUrl: String(raw.html_url || ""),
    private: Boolean(raw.private),
    fork: Boolean(raw.fork),
    archived: Boolean(raw.archived),
    defaultBranch: String(raw.default_branch || "main"),
    language: raw.language ? String(raw.language) : null,
    stargazersCount: Number(raw.stargazers_count || 0),
    forksCount: Number(raw.forks_count || 0),
    openIssuesCount: Number(raw.open_issues_count || 0),
    updatedAt: String(raw.updated_at || ""),
    pushedAt: String(raw.pushed_at || raw.updated_at || ""),
    topics: Array.isArray(raw.topics) ? raw.topics.map(String) : undefined,
    license: raw.license
      ? {
          key: String(raw.license.key || ""),
          name: String(raw.license.name || ""),
          spdxId: raw.license.spdx_id ? String(raw.license.spdx_id) : null,
        }
      : null,
    permissions: raw.permissions
      ? {
          admin: Boolean(raw.permissions.admin),
          push: Boolean(raw.permissions.push),
          pull: Boolean(raw.permissions.pull),
        }
      : undefined,
  }
}

function mapRawNotification(data: any): GitHubNotification {
  const repo = data?.repository || {}
  const subj = data?.subject || {}
  const fullName = String(repo.full_name || "")
  return {
    id: String(data?.id || ""),
    unread: Boolean(data?.unread),
    reason: String(data?.reason || ""),
    updatedAt: String(data?.updated_at || ""),
    lastReadAt: data?.last_read_at ? String(data.last_read_at) : null,
    subject: {
      title: String(subj.title || ""),
      url: subj.url ? String(subj.url) : null,
      latestCommentUrl: subj.latest_comment_url ? String(subj.latest_comment_url) : null,
      type: String(subj.type || ""),
    },
    repository: {
      fullName,
      name: String(repo.name || fullName.split("/")[1] || ""),
      ownerLogin: String(repo.owner?.login || fullName.split("/")[0] || ""),
      ownerAvatarUrl: String(repo.owner?.avatar_url || ""),
      private: Boolean(repo.private),
    },
  }
}

async function fetchJsonWithTimeout(
  url: string,
  token: string,
  timeoutMs = REFRESH_TIMEOUT_MS
): Promise<{ data: any; link: string | null } | null> {
  if (typeof fetch !== "function") return null
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    Authorization: `Bearer ${token}`,
  }
  const req = (async () => {
    const res = await fetch(url, {
      method: "GET",
      headers,
      timeout: Math.max(2, Math.ceil(timeoutMs / 1000)),
      debugLabel: "scriptgit widget refresh",
    })
    if (!res || !res.ok) return null
    let link: string | null = null
    try {
      if (res.headers && typeof res.headers.get === "function") {
        link = res.headers.get("link") || res.headers.get("Link") || null
      }
    } catch {
      // 忽略头部读取异常
    }
    const data = typeof res.text === "function" ? JSON.parse((await res.text()) || "null") : await res.json()
    return { data, link }
  })()

  let timer: ReturnType<typeof setTimeout> | null = null
  const guard = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    return await Promise.race([req.catch(() => null), guard])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

function readLastBgSyncAt(): number {
  try {
    const v = Number(Storage.get<number>(WIDGET_SYNC_AT_KEY) ?? 0)
    return Number.isFinite(v) ? v : 0
  } catch {
    return 0
  }
}

function writeLastBgSyncAt(ts: number): void {
  try {
    Storage.set(WIDGET_SYNC_AT_KEY, ts)
  } catch {
    // 忽略小组件写盘异常
  }
}

/** 安全触发系统小组件刷新（供 App 内数据变更后调用） */
export function reloadWidgetsSafely(): void {
  try {
    if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
      Widget.reloadAll()
    }
  } catch {
    // 忽略不支持或权限受限场景
  }
}

/**
 * 加载小组件完整视图快照：
 * 1. 先立即读取本地缓存（我的仓库、星标仓库、关注仓库、置顶列表、通知缓存）；
 * 2. 若已配置 Token 且距上次刷新超过冷却期（2 分钟），静默并发拉取 Top 30 活跃仓库与未读通知（4 秒硬超时），
 *    只写入小组件专用摘要，不回写主应用列表；失败/断网/超时无缝回退本地缓存，绝不阻塞或白屏。
 */
export async function loadWidgetSnapshot(options?: {
  allowNetwork?: boolean
  timeoutMs?: number
}): Promise<WidgetSnapshot> {
  const allowNetwork = options?.allowNetwork !== false
  const timeoutMs = options?.timeoutMs ?? REFRESH_TIMEOUT_MS
  const cachedReposRes = readCachedRepos()
  let myRepos = cachedReposRes.repos
  let updatedAt = cachedReposRes.updatedAt
  const starredRepos = readCachedStarredRepos()
  const bookmarkedRepos = readBookmarkedRepos()
  const pinnedFullNames = readPinnedRepos()
  let notifications = readPersistedNotifications()
  const verifiedUser = getVerifiedUser()
  const token = getToken()

  let unreadCountOverride: number | null = null
  let hasMoreUnread = false
  let syncedLive = false
  const account = String(verifiedUser?.id || verifiedUser?.login || "")
  const baseline = (rows: GitHubNotification[]) => JSON.stringify(rows.map(n => [n.id, n.updatedAt, n.unread]))
  const unreadBaseline = baseline(notifications)
  let repoRefreshAt = 0
  try {
    const saved = Storage.get<{ account: string; at: number; sourceAt: number; repos: GitHubRepo[] }>(WIDGET_REPOS_KEY)
    if (token && saved?.account === account && saved.sourceAt === updatedAt && Array.isArray(saved.repos)) {
      myRepos = mergeFreshTopRepos(myRepos, saved.repos)
      repoRefreshAt = saved.at
      updatedAt = Math.max(updatedAt, saved.at)
    }
  } catch { /* 无独立摘要时沿用应用列表 */ }
  try {
    const saved = Storage.get<{ account: string; baseline: string; count: number; more: boolean }>(WIDGET_UNREAD_KEY)
    if (token && saved?.account === account && saved.baseline === unreadBaseline) {
      unreadCountOverride = saved.count
      hasMoreUnread = saved.more
    }
  } catch { /* 使用应用缓存 */ }

  const lastFreshAt = Math.max(cachedReposRes.updatedAt, Math.min(repoRefreshAt, readLastBgSyncAt()))
  const needNetworkRefresh = allowNetwork && Boolean(token) && Date.now() - lastFreshAt >= REFRESH_COOLDOWN_MS

  if (needNetworkRefresh && token) {
    const [reposRes, notifRes] = await Promise.all([
      fetchJsonWithTimeout(
        `${API_BASE}/user/repos?sort=updated&direction=desc&affiliation=owner,collaborator,organization_member&per_page=30&page=1`,
        token,
        timeoutMs
      ),
      fetchJsonWithTimeout(
        `${API_BASE}/notifications?all=false&per_page=50&page=1`,
        token,
        timeoutMs
      ),
    ])

    if (token !== getToken()) {
      return buildWidgetSnapshot({
        myRepos: [], starredRepos: [], bookmarkedRepos: [], pinnedFullNames: [],
        notifications: [], updatedAt: 0, hasToken: Boolean(getToken()),
      })
    }
    let didUpdate = false
    if (reposRes && Array.isArray(reposRes.data)) {
      const freshTop = reposRes.data
        .map(mapRawRepo)
        .filter((r: GitHubRepo | null): r is GitHubRepo => r !== null)
      if (freshTop.length > 0 || myRepos.length === 0) {
        myRepos = mergeFreshTopRepos(cachedReposRes.repos, freshTop)
        updatedAt = Date.now()
        try {
          Storage.set(WIDGET_REPOS_KEY, { account, sourceAt: cachedReposRes.updatedAt, at: updatedAt, repos: freshTop })
        } catch { /* 摘要写入失败时下次允许重新拉取 */ }
        didUpdate = true
      }
    }

    const latestNotifications = readPersistedNotifications()
    if (baseline(latestNotifications) !== unreadBaseline) {
      notifications = latestNotifications
      unreadCountOverride = null
      hasMoreUnread = false
    } else if (notifRes && Array.isArray(notifRes.data)) {
      const unreadList: GitHubNotification[] = notifRes.data.map(mapRawNotification)
      unreadCountOverride = unreadList.length
      hasMoreUnread = Boolean(notifRes.link && /rel=["']?next["']?/i.test(notifRes.link)) || unreadList.length >= 50
      try {
        Storage.set(WIDGET_UNREAD_KEY, { account, baseline: unreadBaseline, count: unreadCountOverride, more: hasMoreUnread })
      } catch { /* 只影响小组件离线回退 */ }
      didUpdate = true
    }

    if (didUpdate) {
      syncedLive = true
      writeLastBgSyncAt(Date.now())
    }
  }

  return buildWidgetSnapshot({
    myRepos,
    starredRepos,
    bookmarkedRepos,
    pinnedFullNames,
    notifications,
    updatedAt,
    currentLogin: verifiedUser?.login || "",
    unreadCountOverride,
    hasMoreUnread,
    syncedLive,
    hasToken: Boolean(token),
  })
}
