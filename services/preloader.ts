/**
 * services/preloader.ts - 错峰启动后台预加载器
 *
 * 性能优化：
 * - 启动让出首帧 80ms，确保缓存首屏先完成 SwiftUI 绘制再发网络请求；
 * - 第一波优先同步首页仓库与星标；Gist 与消息通知延后 450ms 后台启动，避免启动期主线程拥堵；
 * - 详情快照预热延后 1200ms 且串行温和预热前 2 个最常用仓库/Gist，避免瞬间并发 20+ 请求阻塞交互；
 * - 写入缓存内容与原快照完全一致时跳过 emit 广播，杜绝无意义的整页跨桥重绘。
 */

import { Widget } from "scripting"
import type { GitHubRepo } from "../types/git"
import type { GitHubGist } from "../types/github"
import {
  fetchNotificationActivities,
  getGist,
  getRepo,
  getRepoHomeSummary,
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
  getOrFetchRepoReadmeHtml,
  getRepoSnapshot,
  saveGistSnapshot,
  saveRepoSnapshot,
} from "./detailCache"

export type PreloadChannel = "repos" | "gists" | "notifications"

interface ChannelState {
  inFlight: boolean
  completedAt: number
  pagination?: { page: number; hasMore: boolean; starPage?: number; hasMoreStars?: boolean }
  pageRequest?: symbol
}

const channelStates: Record<PreloadChannel, ChannelState> = {
  repos: { inFlight: false, completedAt: 0 },
  gists: { inFlight: false, completedAt: 0 },
  notifications: { inFlight: false, completedAt: 0 },
}

type PreloadEvent = PreloadChannel | "activities"
const listeners = new Map<PreloadEvent, Set<() => void>>()
const resetListeners = new Set<() => void>()
let startedToken: string | null = null
let runSeq = 0

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function emit(channel: PreloadEvent): void {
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

export function subscribePreload(channel: PreloadEvent, listener: () => void): () => void {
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

export function markChannelSynced(channel: PreloadChannel, pagination?: ChannelState["pagination"]): void {
  channelStates[channel].completedAt = Date.now()
  channelStates[channel].pagination = pagination
}

export function cachedPagination(channel: PreloadChannel) {
  return channelStates[channel].pagination
}

// 页面先于错峰定时器发出首屏请求时，后台不再重复拉取。
export function beginPageSync(channel: PreloadChannel): () => void {
  const state = channelStates[channel]
  const id = Symbol()
  state.pageRequest = id
  return () => {
    if (state.pageRequest === id) state.pageRequest = undefined
  }
}

function shouldSkipPreload(channel: PreloadChannel, force: boolean): boolean {
  return Boolean(channelStates[channel].pageRequest) || (!force && isPreloadFresh(channel))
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

export function warmHomeRepos(mine: GitHubRepo[], starred: GitHubRepo[]): void {
  if (mine.length) void warmTopRepos(mine, starred, runSeq, true)
}

async function warmTopRepos(
  myRepos: GitHubRepo[],
  starredRepos: GitHubRepo[],
  seq: number,
  stagger = true
): Promise<void> {
  if (stagger) await delay(1200)
  if (seq !== runSeq) return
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
  const targets = ordered.slice(0, 2)
  for (const repo of targets) {
    if (seq !== runSeq) return
    const existing = getRepoSnapshot(repo.fullName)
    if (existing && existing.readmeLoaded && existing.readmeHtml !== undefined && Date.now() - existing.updatedAt < 15_000) continue
    const branch = repo.defaultBranch || "main"
    // 分两步温和预热，并复用 getOrFetchRepoReadmeHtml 避免与用户点击进入产生重复请求
    const [detailRes, branchesRes, readmeRes] = await Promise.allSettled([
      repo.fork && !repo.parent ? getRepo(repo.fullName) : Promise.resolve(repo),
      listRepoBranchDetails(repo.fullName),
      getOrFetchRepoReadmeHtml(repo.fullName, branch, false),
    ])
    if (seq !== runSeq) return
    const summaryRes = await Promise.allSettled([
      getRepoHomeSummary(repo.fullName, branch, repo.openIssuesCount),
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
      summary: summaryRes[0].status === "fulfilled" ? summaryRes[0].value : null,
      readmeHtml: rm ? { path: rm.path, html: rm.html } : null,
      readmeLoaded: readmeRes.status === "fulfilled",
      starred: starredSet.has(repo.fullName.toLowerCase()),
    })
  }
}

export function warmHomeGists(mine: GitHubGist[], starred: GitHubGist[]): void {
  if (mine.length) void warmTopGists(mine, starred, runSeq, true)
}

async function warmTopGists(
  myGists: GitHubGist[],
  starredGists: GitHubGist[],
  seq: number,
  stagger = true
): Promise<void> {
  if (stagger) await delay(1500)
  if (seq !== runSeq) return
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
  const targets = ordered.slice(0, 2)
  for (const gist of targets) {
    if (seq !== runSeq) return
    const existing = getGistSnapshot(gist.id)
    if (existing && Date.now() - existing.updatedAt < 15_000) continue
    try {
      const full = await getGist(gist.id)
      if (seq !== runSeq) return
      saveGistSnapshot(gist.id, {
        gist: full,
        starred: starredSet.has(gist.id),
      })
    } catch {
      // 忽略单条预热失败
    }
  }
}

/** 启动全局错峰预加载（幂等：同一 Token 在同一会话内不重复触发） */
export async function startAppPreload(force = false, stagger = true, options: { homeLoadsRepos?: boolean } = {}) {
  if (!hasToken()) return
  const token = getToken()
  if (!force && startedToken === token) return
  startedToken = token
  const seq = ++runSeq

  // 让出首帧绘制，避免启动瞬间抢占 SwiftUI 首次布局
  if (stagger) await delay(80)
  if (seq !== runSeq) return

  const channels = ["仓库", "星标仓库", "Gist", "星标 Gist", "消息"]
  const completed: string[] = []
  function persist(channel: string, write: () => boolean) {
    try {
      const changed = write()
      completed.push(channel)
      return changed
    } catch { return false }
  }

  const preloadRepos = async () => {
    if (shouldSkipPreload("repos", force)) return
    channelStates.repos.inFlight = true
    try {
      const [mineRes, starredRes] = await Promise.allSettled([
        listAllMyRepos(),
        listStarredRepos(),
      ])
      if (seq !== runSeq) return
      const mine = mineRes.status === "fulfilled" ? mineRes.value : []
      const starred = starredRes.status === "fulfilled" ? starredRes.value : []
      const mineChanged = mineRes.status === "fulfilled" && persist("仓库", () => writeCachedRepos(mine))
      const starsChanged = starredRes.status === "fulfilled" && persist("星标仓库", () => writeCachedStarredRepos(starred))
      const changed = mineChanged || starsChanged
      if (mineChanged) {
        try { Widget.reloadAll() } catch { /* 小组件刷新不影响列表 */ }
      }
      if (completed.includes("仓库") && completed.includes("星标仓库")) {
        channelStates.repos.completedAt = Date.now()
      }
      if (changed) emit("repos")
      if (mine.length > 0) {
        void warmTopRepos(mine, starred, seq, stagger)
      }
    } finally {
      if (seq === runSeq) channelStates.repos.inFlight = false
    }
  }

  const preloadGists = async () => {
    if (stagger) await delay(450)
    if (seq !== runSeq) return
    if (shouldSkipPreload("gists", force)) return
    channelStates.gists.inFlight = true
    try {
      const [mineRes, starredRes] = await Promise.allSettled([
        listMyGists(1, 50),
        listStarredGists(1, 50),
      ])
      if (seq !== runSeq) return
      const mine = mineRes.status === "fulfilled" ? mineRes.value.gists : []
      const starred = starredRes.status === "fulfilled" ? starredRes.value.gists : []
      let changed = false
      if (mineRes.status === "fulfilled") {
        if (persist("Gist", () => writeCachedGists(mine))) changed = true
      }
      if (starredRes.status === "fulfilled") {
        if (persist("星标 Gist", () => writeCachedStarredGists(starred))) changed = true
      }
      const prev = cachedPagination("gists")
      const mineOk = mineRes.status === "fulfilled" && completed.includes("Gist")
      const starsOk = starredRes.status === "fulfilled" && completed.includes("星标 Gist")
      if (mineOk || starsOk) {
        const cursor = {
          page: mineOk ? 1 : prev?.page ?? 1,
          hasMore: mineOk ? mineRes.value.hasMore : prev?.hasMore ?? false,
          starPage: starsOk ? 1 : prev?.starPage ?? 1,
          hasMoreStars: starsOk ? starredRes.value.hasMore : prev?.hasMoreStars ?? false,
        }
        if (JSON.stringify(cursor) !== JSON.stringify(prev)) changed = true
        channelStates.gists.pagination = cursor
        if (mineOk && starsOk) markChannelSynced("gists", cursor)
        else channelStates.gists.completedAt = 0
      }
      if (changed) emit("gists")
      if (mine.length > 0) {
        void warmTopGists(mine, starred, seq, stagger)
      }
    } finally {
      if (seq === runSeq) channelStates.gists.inFlight = false
    }
  }

  const preloadNotifications = async () => {
    if (stagger) await delay(550)
    if (seq !== runSeq) return
    if (shouldSkipPreload("notifications", force)) return
    channelStates.notifications.inFlight = true
    try {
      const res = await listNotifications({ all: true, participating: false, page: 1, perPage: 50 })
      if (seq !== runSeq) return
      const listChanged = persist("消息", () => writeCachedNotifications(res.notifications))
      if (!completed.includes("消息")) return
      const prev = cachedPagination("notifications")
      markChannelSynced("notifications", { page: 1, hasMore: res.hasMore })
      if (listChanged || prev?.hasMore !== res.hasMore || prev?.page !== 1) emit("notifications")
      const acts = await fetchNotificationActivities(res.notifications, 50)
      if (seq !== runSeq) return
      let actsChanged = false
      if (Object.keys(acts).length > 0) {
        try {
          actsChanged = writeCachedNotificationActivities({
            ...readCachedNotificationActivities(),
            ...acts,
          })
        } catch {
          // 忽略
        }
      }
      if (actsChanged) emit("activities")
      if (listChanged && typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
        try { Widget.reloadAll() } catch { /* 忽略 */ }
      }
    } catch {
      // Token 未开启 notifications 权限时静默跳过，交由消息页提示
    } finally {
      if (seq === runSeq) channelStates.notifications.inFlight = false
    }
  }

  await Promise.allSettled([options.homeLoadsRepos ? undefined : preloadRepos(), preloadGists(), preloadNotifications()])
  // 若启动时因断网导致全部通道均未成功完成，释放 startedToken 允许恢复网络后重试预热
  if (
    seq === runSeq &&
    channelStates.repos.completedAt === 0 &&
    channelStates.gists.completedAt === 0 &&
    channelStates.notifications.completedAt === 0
  ) {
    startedToken = null
  }
  return { completed, missing: channels.filter(name => !completed.includes(name)), cancelled: seq !== runSeq }
}
