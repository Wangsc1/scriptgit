/**
 * services/preloader.ts - 启动并行预加载器
 *
 * 进入 App 时在后台并发预加载：
 * - 第一波：仓库 + 星标仓库、Gist + 星标 Gist、消息通知 + GraphQL 动态摘要（同步落盘 Storage 缓存）
 * - 第二波：自动预热排在最前的若干个仓库详情（分支/统计/README）与 Gist 详情（完整文件内容）
 *
 * 切换到 Gist / 消息 Tab 或点进常用仓库/Gist 时，首帧直接命中预加载结果，无需再次等待加载。
 */

import { Widget } from "scripting"
import type { GitHubRepo } from "../types/git"
import type { GitHubGist } from "../types/github"
import {
  fetchNotificationActivities,
  getGist,
  getRepo,
  getRepoHomeSummary,
  getRepoReadme,
  listAllMyRepos,
  listMyGists,
  listNotifications,
  listRepoBranchDetails,
  listStarredGists,
  listStarredRepos,
} from "../api/githubApi"
import { getToken, hasToken } from "./authStore"
import {
  readCachedNotificationActivities,
  readPinnedGists,
  readPinnedRepos,
  writeCachedGists,
  writeCachedNotificationActivities,
  writeCachedNotifications,
  writeCachedRepos,
  writeCachedStarredGists,
  writeCachedStarredRepos,
} from "./remoteStore"
import {
  clearDetailCaches,
  getGistSnapshot,
  getRepoSnapshot,
  saveGistSnapshot,
  saveRepoSnapshot,
} from "./detailCache"

export type PreloadChannel = "repos" | "gists" | "notifications"

interface ChannelState {
  inFlight: boolean
  completedAt: number
}

const channelStates: Record<PreloadChannel, ChannelState> = {
  repos: { inFlight: false, completedAt: 0 },
  gists: { inFlight: false, completedAt: 0 },
  notifications: { inFlight: false, completedAt: 0 },
}

const listeners = new Map<PreloadChannel, Set<() => void>>()
const resetListeners = new Set<() => void>()
let startedToken: string | null = null
let runSeq = 0

function emit(channel: PreloadChannel): void {
  const set = listeners.get(channel)
  if (!set) return
  for (const fn of set) {
    try {
      fn()
    } catch {
      // 忽略单个订阅者异常
    }
  }
}

export function subscribePreload(channel: PreloadChannel, listener: () => void): () => void {
  let set = listeners.get(channel)
  if (!set) {
    set = new Set()
    listeners.set(channel, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
  }
}

export function isPreloadInFlight(channel: PreloadChannel): boolean {
  return channelStates[channel].inFlight
}

export function isPreloadFresh(channel: PreloadChannel, maxAgeMs = 15_000): boolean {
  const at = channelStates[channel].completedAt
  return at > 0 && Date.now() - at < maxAgeMs
}

export function markChannelSynced(channel: PreloadChannel): void {
  channelStates[channel].completedAt = Date.now()
}

export function subscribeCacheReset(listener: () => void): () => void {
  resetListeners.add(listener)
  return () => {
    resetListeners.delete(listener)
  }
}

export function resetPreloadState(): void {
  runSeq++
  startedToken = null
  channelStates.repos = { inFlight: false, completedAt: 0 }
  channelStates.gists = { inFlight: false, completedAt: 0 }
  channelStates.notifications = { inFlight: false, completedAt: 0 }
  clearDetailCaches()
  for (const fn of resetListeners) {
    try {
      fn()
    } catch {
      // 忽略单个监听异常
    }
  }
}

async function warmTopRepos(
  myRepos: GitHubRepo[],
  starredRepos: GitHubRepo[],
  seq: number
): Promise<void> {
  const pinnedSet = new Set(readPinnedRepos().map((s) => s.toLowerCase()))
  const starredSet = new Set(starredRepos.map((r) => r.fullName.toLowerCase()))
  const ordered = [...myRepos].sort((a, b) => {
    const pa = pinnedSet.has(a.fullName.toLowerCase()) ? 0 : 1
    const pb = pinnedSet.has(b.fullName.toLowerCase()) ? 0 : 1
    if (pa !== pb) return pa - pb
    const ta = new Date(a.pushedAt || a.updatedAt || 0).getTime() || 0
    const tb = new Date(b.pushedAt || b.updatedAt || 0).getTime() || 0
    return tb - ta
  })
  const targets = ordered.slice(0, 4)
  await Promise.allSettled(
    targets.map(async (repo) => {
      if (seq !== runSeq) return
      const existing = getRepoSnapshot(repo.fullName)
      if (existing && Date.now() - existing.updatedAt < 15_000) return
      const branch = repo.defaultBranch || "main"
      const [detailRes, branchesRes, summaryRes, readmeRes] = await Promise.allSettled([
        repo.fork && !repo.parent ? getRepo(repo.fullName) : Promise.resolve(repo),
        listRepoBranchDetails(repo.fullName),
        getRepoHomeSummary(repo.fullName, branch, repo.openIssuesCount),
        getRepoReadme(repo.fullName, branch),
      ])
      if (seq !== runSeq) return
      const resolvedRepo = detailRes.status === "fulfilled" ? detailRes.value : repo
      const branchList =
        branchesRes.status === "fulfilled" && branchesRes.value.length > 0
          ? branchesRes.value
          : [{ name: branch, sha: "", protected: false }]
      const rm = readmeRes.status === "fulfilled" ? readmeRes.value : null
      saveRepoSnapshot(repo.fullName, {
        repo: resolvedRepo,
        branches: branchList,
        branch,
        summary: summaryRes.status === "fulfilled" ? summaryRes.value : null,
        readme: rm ? { path: rm.path, content: rm.content } : null,
        readmeLoaded: readmeRes.status === "fulfilled",
        starred: starredSet.has(repo.fullName.toLowerCase()),
      })
    })
  )
}

async function warmTopGists(
  myGists: GitHubGist[],
  starredGists: GitHubGist[],
  seq: number
): Promise<void> {
  const pinnedSet = new Set(readPinnedGists())
  const starredSet = new Set(starredGists.map((g) => g.id))
  const ordered = [...myGists].sort((a, b) => {
    const pa = pinnedSet.has(a.id) ? 0 : 1
    const pb = pinnedSet.has(b.id) ? 0 : 1
    if (pa !== pb) return pa - pb
    const ta = new Date(a.updatedAt || 0).getTime() || 0
    const tb = new Date(b.updatedAt || 0).getTime() || 0
    return tb - ta
  })
  const targets = ordered.slice(0, 4)
  await Promise.allSettled(
    targets.map(async (gist) => {
      if (seq !== runSeq) return
      const existing = getGistSnapshot(gist.id)
      if (existing && Date.now() - existing.updatedAt < 15_000) return
      const full = await getGist(gist.id)
      if (seq !== runSeq) return
      saveGistSnapshot(gist.id, {
        gist: full,
        starred: starredSet.has(gist.id),
      })
    })
  )
}

/** 启动全局并行预加载（幂等：同一 Token 在同一会话内不重复触发） */
export async function startAppPreload(force = false): Promise<void> {
  if (!hasToken()) return
  const token = getToken()
  if (!force && startedToken === token) return
  startedToken = token
  const seq = ++runSeq

  const preloadRepos = async () => {
    channelStates.repos.inFlight = true
    try {
      const [mineRes, starredRes] = await Promise.allSettled([
        listAllMyRepos(),
        listStarredRepos(),
      ])
      if (seq !== runSeq) return
      const mine = mineRes.status === "fulfilled" ? mineRes.value : []
      const starred = starredRes.status === "fulfilled" ? starredRes.value : []
      if (mineRes.status === "fulfilled") {
        try {
          writeCachedRepos(mine)
          if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
            Widget.reloadAll()
          }
        } catch {
          // 忽略缓存或小组件异常
        }
      }
      if (starredRes.status === "fulfilled") {
        try { writeCachedStarredRepos(starred) } catch { /* 忽略 */ }
      }
      if (mineRes.status === "fulfilled" || starredRes.status === "fulfilled") {
        channelStates.repos.completedAt = Date.now()
        emit("repos")
      }
      if (mine.length > 0) {
        void warmTopRepos(mine, starred, seq)
      }
    } finally {
      if (seq === runSeq) channelStates.repos.inFlight = false
    }
  }

  const preloadGists = async () => {
    channelStates.gists.inFlight = true
    try {
      const [mineRes, starredRes] = await Promise.allSettled([
        listMyGists(1, 50),
        listStarredGists(1, 50),
      ])
      if (seq !== runSeq) return
      const mine = mineRes.status === "fulfilled" ? mineRes.value.gists : []
      const starred = starredRes.status === "fulfilled" ? starredRes.value.gists : []
      if (mineRes.status === "fulfilled") {
        try { writeCachedGists(mine) } catch { /* 忽略 */ }
      }
      if (starredRes.status === "fulfilled") {
        try { writeCachedStarredGists(starred) } catch { /* 忽略 */ }
      }
      if (mineRes.status === "fulfilled" || starredRes.status === "fulfilled") {
        channelStates.gists.completedAt = Date.now()
        emit("gists")
      }
      if (mine.length > 0) {
        void warmTopGists(mine, starred, seq)
      }
    } finally {
      if (seq === runSeq) channelStates.gists.inFlight = false
    }
  }

  const preloadNotifications = async () => {
    channelStates.notifications.inFlight = true
    try {
      const res = await listNotifications({ all: true, participating: false, page: 1, perPage: 50 })
      if (seq !== runSeq) return
      try { writeCachedNotifications(res.notifications) } catch { /* 忽略 */ }
      channelStates.notifications.completedAt = Date.now()
      emit("notifications")
      const acts = await fetchNotificationActivities(res.notifications)
      if (seq !== runSeq) return
      if (Object.keys(acts).length > 0) {
        try {
          writeCachedNotificationActivities({ ...readCachedNotificationActivities(), ...acts })
        } catch {
          // 忽略
        }
        emit("notifications")
      }
    } catch {
      // Token 未开启 notifications 权限时静默跳过，交由消息页提示
    } finally {
      if (seq === runSeq) channelStates.notifications.inFlight = false
    }
  }

  await Promise.allSettled([preloadRepos(), preloadGists(), preloadNotifications()])
}
