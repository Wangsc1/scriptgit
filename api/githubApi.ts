/**
 * api/githubApi.ts - GitHub API 客户端
 *
 * 用于 GitHub REST 与 GraphQL 数据查询。
 * 认证：Bearer token（来自 authStore）。
 */

import {
  parseMarkdownIssueTemplate,
  parseYamlIssueTemplate,
  type ParsedIssueTemplate,
} from "../utils/issueTemplate"
import { getToken, guardAccount } from "../services/authStore"
import { setLruEntry } from "../utils/lru"
import type { GitHubUser, GitHubRepo } from "../types/git"
import type {
  CreateGitHubIssueInput,
  CreateGitHubReleaseInput,
  CreatePullRequestInput,
  GitHubActor,
  GitHubActionsSecret,
  GitHubActionsVariable,
  GitHubBranchCompare,
  GitHubBranchProtection,
  GitHubCollaborator,
  GitHubComment,
  GitHubCommitComment,
  GitHubCodeSearchHit,
  GitHubContributionDay,
  GitHubDependabotAlert,
  GitHubDiscussionCategory,
  GitHubDiscussionComment,
  GitHubDiscussionDetail,
  GitHubDiscussionReply,
  GitHubDiscussionSummary,
  GitHubForkStatus,
  GitHubIssueFilter,
  GitHubIssueItem,
  GitHubIssuePage,
  GitHubLabel,
  GitHubLanguageStat,
  GitHubMilestone,
  GitHubPullCheckItem,
  GitHubPullReview,
  GitHubPullReviewComment,
  GitHubPullReviewEvent,
  GitHubReaction,
  GitHubReactionContent,
  GitHubRepoFeatureFlags,
  GitHubSubscriptionLevel,
  GitHubTag,
  GitHubTrafficSummary,
  GitHubTreeItem,
  GitHubUserEvent,
  GitHubUserShowcase,
  GitHubWebhook,
  UpdateGitHubReleaseInput,
  CommitCheckState,
  CommitCheckStatusMap,
  ActionRun,
  ActionRunPage,
  ActionJob,
  ActionJobLog,
  ActionWorkflow,
  DispatchWorkflowInput,
  ActionArtifact,
  ActionAnnotation,
  AnnotationLevel,
  GitHubBranch,
  GitHubCommitSummary,
  GitHubCommitFile,
  GitHubCommitDetail,
  GitHubContributor,
  GitHubRepoLicense,
  GitHubRelease,
  GitHubReleaseAsset,
  GitHubGist,
  GitHubGistComment,
  GitHubGistFile,
  GitHubGistFork,
  GitHubGistRevision,
  GitHubNotification,
  NotificationActivity,
} from "../types/github"

const API_BASE = "https://api.github.com"
const GRAPHQL_URL = "https://api.github.com/graphql"
const MAX_AUTO_PAGINATION_PAGES = 50
const notificationActivityCache = new Map<string, NotificationActivity>()
let cachedTokenSnapshot: string | null | undefined = undefined
let cacheEpoch = 0

function syncTokenBoundCaches(): void {
  const current = getToken() || null
  if (cachedTokenSnapshot !== undefined && cachedTokenSnapshot !== current) {
    commitCheckCache.clear()
    notificationActivityCache.clear()
    cacheEpoch++
  }
  cachedTokenSnapshot = current
}

export function clearGitHubApiCaches(): void {
  commitCheckCache.clear()
  notificationActivityCache.clear()
  cacheEpoch++
}

function readResponseHeader(res: any, name: string): string | null {
  const headers = res?.headers
  if (!headers) return null
  const lower = name.toLowerCase()
  if (typeof headers.get === "function") {
    const val = headers.get(lower) || headers.get(name)
    return typeof val === "string" && val.trim() ? val.trim() : null
  }
  if (typeof headers.forEach === "function") {
    let found: string | null = null
    headers.forEach((value: string, key: string) => {
      if (String(key).toLowerCase() === lower && value) found = String(value).trim()
    })
    return found
  }
  if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower && typeof v === "string" && v.trim()) {
        return v.trim()
      }
    }
  }
  return null
}

function readRedirectLocation(res: any): string | null {
  return readResponseHeader(res, "location")
}

export function parseLastPageFromLink(linkHeader: string | null): number | null {
  if (!linkHeader) return null
  const m = linkHeader.match(/<[^>]*[?&]page=(\d+)[^>]*>;\s*rel=["']?last["']?/i)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** 创建仓库时的表单字段（对齐 GitHub 新建仓库页） */
export interface CreateRepoInput {
  name: string
  description?: string
  private?: boolean
  homepage?: string
}

function mapRepo(data: any): GitHubRepo {
  const parent = data.parent || data.source
  return {
    name: data.name,
    fullName: data.full_name,
    url: data.clone_url,
    htmlUrl: data.html_url || `https://github.com/${data.full_name}`,
    ownerLogin: data.owner?.login || String(data.full_name || "").split("/")[0] || "",
    ownerAvatarUrl: data.owner?.avatar_url || "",
    private: !!data.private,
    description: data.description ?? null,
    defaultBranch: data.default_branch || "main",
    updatedAt: data.updated_at || data.pushed_at || "",
    pushedAt: data.pushed_at || data.updated_at || "",
    stargazersCount: Number(data.stargazers_count || 0),
    forksCount: Number(data.forks_count || 0),
    subscribersCount:
      data.subscribers_count != null ? Number(data.subscribers_count) : undefined,
    openIssuesCount: Number(data.open_issues_count || 0),
    language: data.language ?? null,
    topics: Array.isArray(data.topics)
      ? data.topics.map((t: any) => String(t || "").trim()).filter(Boolean)
      : undefined,
    license:
      data.license && typeof data.license === "object"
        ? {
            key: String(data.license.key || ""),
            name: String(data.license.name || ""),
            spdxId: data.license.spdx_id ? String(data.license.spdx_id) : null,
          }
        : data.license === null
          ? null
          : undefined,
    archived: !!data.archived,
    homepage: data.homepage ?? null,
    fork: !!data.fork,
    permissions: data.permissions && typeof data.permissions === "object"
      ? {
          admin: !!data.permissions.admin,
          push: !!(data.permissions.push || data.permissions.maintain || data.permissions.admin),
          pull: data.permissions.pull !== false,
        }
      : undefined,
    parent: parent
      ? {
          fullName: parent.full_name,
          url: parent.clone_url,
          defaultBranch: parent.default_branch || "main",
        }
      : undefined,
  }
}

function encodeRepo(fullName: string): string {
  const normalized = String(fullName || "").trim()
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalized)) {
    throw new Error("GitHub 仓库名称无效")
  }
  const parts = normalized.split("/")
  if (parts.length !== 2 || parts.some((p) => !p || p === "." || p === "..")) {
    throw new Error("GitHub 仓库名称无效")
  }
  return parts.map(encodeURIComponent).join("/")
}

function encodeSafeLogin(login: string): string {
  const clean = String(login || "").trim()
  if (!clean || clean === "." || clean === ".." || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(clean)) {
    throw new Error("GitHub 用户名格式无效")
  }
  return encodeURIComponent(clean)
}

function encodeSafeThreadId(threadId: string): string {
  const clean = String(threadId || "").trim()
  if (!clean || clean === "." || clean === ".." || !/^[A-Za-z0-9_-]{1,64}$/.test(clean)) {
    throw new Error("通知 ID 格式无效")
  }
  return encodeURIComponent(clean)
}

function encodeGitRefPath(ref: string): string {
  const clean = String(ref || "").trim()
  if (!clean) throw new Error("分支或引用名称不能为空")
  const segs = clean.split("/")
  if (segs.some((s) => !s || s === "." || s === "..")) {
    throw new Error("分支或引用名称无效")
  }
  return segs.map(encodeURIComponent).join("/")
}

function mapActor(data: any) {
  return {
    login: String(data?.login || "unknown"),
    avatarUrl: String(data?.avatar_url || ""),
  }
}

function mapMilestone(data: any): GitHubMilestone {
  return {
    number: Number(data?.number || 0),
    title: String(data?.title || ""),
    description: String(data?.description || ""),
    state: data?.state === "closed" ? "closed" : "open",
    openIssues: Number(data?.open_issues || 0),
    closedIssues: Number(data?.closed_issues || 0),
    dueOn: data?.due_on ? String(data.due_on) : null,
  }
}

function mapIssue(data: any): GitHubIssueItem {
  return {
    number: Number(data.number),
    nodeId: data.node_id ? String(data.node_id) : undefined,
    title: String(data.title || ""),
    body: String(data.body || ""),
    state: data.state === "closed" ? "closed" : "open",
    author: mapActor(data.user),
    labels: Array.isArray(data.labels)
      ? data.labels.map((label: any) => ({
          name: String(label?.name || ""),
          color: String(label?.color || ""),
        })).filter((label: { name: string }) => label.name)
      : [],
    assignees: Array.isArray(data.assignees)
      ? data.assignees.map((a: any) => mapActor(a)).filter((a: GitHubActor) => a.login)
      : [],
    milestone: data.milestone && typeof data.milestone === "object" ? mapMilestone(data.milestone) : null,
    locked: !!data.locked,
    comments: Number(data.comments || 0),
    createdAt: String(data.created_at || ""),
    updatedAt: String(data.updated_at || ""),
    closedAt: data.closed_at ? String(data.closed_at) : null,
    htmlUrl: String(data.html_url || ""),
    isPullRequest: !!data.pull_request || (!!data.head && !!data.base),
    draft: !!data.draft,
    merged: !!data.merged_at,
    headRef: data.head?.ref ? String(data.head.ref) : undefined,
    headSha: data.head?.sha ? String(data.head.sha) : undefined,
    headRepoFullName: data.head?.repo?.full_name ? String(data.head.repo.full_name) : undefined,
    baseSha: data.base?.sha || undefined,
    baseRepoFullName: data.base?.repo?.full_name || undefined,
    baseRef: data.base?.ref ? String(data.base.ref) : undefined,
    requestedReviewers: Array.isArray(data.requested_reviewers)
      ? data.requested_reviewers.map((r: any) => mapActor(r)).filter((a: GitHubActor) => a.login)
      : undefined,
  }
}

function mapComment(data: any): GitHubComment {
  return {
    id: Number(data.id),
    body: String(data.body || ""),
    author: mapActor(data.user),
    createdAt: String(data.created_at || ""),
    updatedAt: String(data.updated_at || ""),
    htmlUrl: String(data.html_url || ""),
  }
}

async function githubFetchCore(
  url: string,
  options?: { method?: string; body?: unknown; requireToken?: boolean; accept?: string }
): Promise<{ data: any; link: string | null }> {
  const token = getToken()
  const method = options?.method || "GET"
  if (!token && (options?.requireToken !== false || method !== "GET")) {
    throw new Error("未配置 GitHub Token")
  }
  const headers: Record<string, string> = {
    Accept: options?.accept || "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  }
  if (token) headers.Authorization = `Bearer ${token}`
  let body: string | undefined
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json"
    body = JSON.stringify(options.body)
  }
  const res = await fetch(url, {
    method,
    headers,
    body,
    timeout: 20,
    debugLabel: "scriptgit GitHub API",
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    let accessBlocked = false
    let blockReason = ""
    try {
      const err = typeof res.text === "function" ? JSON.parse((await res.text()) || "{}") : await res.json()
      if (err?.message) msg = err.message
      accessBlocked = res.status === 403 && /^Repository access blocked\b/i.test(String(err?.message || ""))
      if (accessBlocked) {
        const reasons: Record<string, string> = { tos: "服务条款限制", dmca: "版权投诉限制", legal: "法律限制" }
        const reason = typeof err?.block?.reason === "string" ? err.block.reason.toLowerCase() : ""
        blockReason = Object.prototype.hasOwnProperty.call(reasons, reason) ? reasons[reason] : "原因未明确"
      }
      if (err?.errors && Array.isArray(err.errors) && err.errors.length > 0) {
        const details = err.errors
          .map((e: any) => e.message || `${e.resource}: ${e.code}`)
          .join("; ")
        if (details) msg = `${msg}（${details}）`
      }
    } catch (_e) {
      // 响应不是 JSON 时保留 HTTP 状态信息
    }
    let hint = ""
    if (accessBlocked) hint = `GitHub 已阻止访问此仓库（${blockReason}），并非普通 API 限流。配置或更换 Token 不保证解除限制，请查看 GitHub 仓库状态或联系 GitHub 支持。`
    else if (res.status === 401) hint = token ? "Token 无效或已过期，请在设置更新；未降级为匿名访问。" : "匿名访问被拒绝，请检查仓库是否公开。"
    else if (res.status === 429 || (res.status === 403 && /rate.?limit/i.test(msg))) hint = token ? "GitHub API 限流，请稍后重试；未降级为匿名访问。" : "匿名 GitHub API 限流，请稍后重试或配置 Token 提高限额。"
    else if (res.status === 403) hint = token ? "请检查 Token 权限、组织策略或 API 限流；未降级为匿名访问。" : "匿名访问受限或触发限流，请稍后重试或配置 Token。"
    else if (res.status === 404) hint = "用户名/仓库不存在或当前凭据无权访问。"
    const error = new Error(`GitHub API 请求失败（HTTP ${res.status}）：${msg}${hint ? "；" + hint : ""}`) as Error & { status: number }
    error.status = res.status
    throw error
  }
  const link = readResponseHeader(res, "link")
  if (res.status === 204 || res.status === 205) return { data: null, link }
  if (typeof res.text === "function") {
    const text = await res.text()
    if (!text || !text.trim()) return { data: null, link }
    return { data: JSON.parse(text), link }
  }
  return { data: await res.json(), link }
}

/** 默认要求认证；仅明确标记的公开 GET 可匿名，已有 Token 失败绝不降级。 */
async function githubFetch(
  url: string,
  options?: { method?: string; body?: unknown; requireToken?: boolean; accept?: string }
): Promise<any> {
  const { data } = await githubFetchCore(url, options)
  return data
}

async function ghFetch(
  path: string,
  options?: { method?: string; body?: unknown; requireToken?: boolean; accept?: string }
): Promise<any> {
  return await githubFetch(API_BASE + path, options)
}

async function ghFetchWithLink(
  path: string,
  options?: { requireToken?: boolean }
): Promise<{ data: any; link: string | null }> {
  return await githubFetchCore(API_BASE + path, options)
}

function hasMoreFromLink(link: string | null, count: number, perPage: number): boolean {
  if (link !== null && link.trim().length > 0) {
    return /rel=["']?next["']?/i.test(link)
  }
  return count >= perPage
}

// 只读取 Link 的下一页标志，始终基于原 API 路径生成页码。
async function collectPages(path: string, field?: string, requireToken = false, limit = MAX_AUTO_PAGINATION_PAGES) {
  const rows: any[] = []
  const token = getToken()
  const base = `${path}${path.includes("?") ? "&" : "?"}per_page=100`
  let first: any
  for (let page = 1; page <= limit; page++) {
    const { data, link } = await ghFetchWithLink(page === 1 ? base : `${base}&page=${page}`, { requireToken })
    if (getToken() !== token) throw new Error("账号已切换，请重新加载")
    if (page === 1) first = data
    const batch = field ? data?.[field] : data
    if (!Array.isArray(batch)) {
      if (field === "files" && data?.sha && page === 1 && batch == null) break
      throw new Error("GitHub 分页响应缺少列表，请刷新后重试")
    }
    rows.push(...batch)
    if (!batch.length) break
    const more = link || data?.total_count == null
      ? hasMoreFromLink(link, batch.length, 100)
      : rows.length < Number(data.total_count)
    if (!more) break
    if (page === limit && limit === MAX_AUTO_PAGINATION_PAGES) {
      throw new Error(`列表超过 ${rows.length} 条，请在 GitHub 网页中查看完整内容`)
    }
  }
  return { rows, first }
}

const COMMIT_CHECK_CACHE_LIMIT = 500
const commitCheckCache = new Map<string, CommitCheckState>()

function commitCheckCacheKey(fullName: string, oid: string): string {
  return `${fullName.toLowerCase()}:${oid.toLowerCase()}`
}

/**
 * 批量查询提交的 GitHub Actions / Checks 合并状态（StatusState rollup）。
 * 仅 success/failure/pending/queued 会被缓存；无 rollup 的提交返回空且不缓存，
 * 避免对未配置 CI 的仓库错误缓存。无 Token、网络失败返回空映射不阻断。
 */
export async function getCommitCheckStatuses(
  fullName: string,
  oids: string[]
): Promise<CommitCheckStatusMap> {
  syncTokenBoundCaches()
  const encoded = encodeRepo(fullName)
  const [owner, name] = encoded.split("/").map(decodeURIComponent)
  const uniqueOids = Array.from(
    new Set(
      oids
        .map((oid) => oid.trim().toLowerCase())
        .filter((oid) => /^[0-9a-f]{40}$/.test(oid))
    )
  ).slice(0, 100)
  const result: CommitCheckStatusMap = {}
  const missing: string[] = []
  for (const oid of uniqueOids) {
    const cached = commitCheckCache.get(commitCheckCacheKey(fullName, oid))
    if (cached !== undefined) result[oid] = cached
    else missing.push(oid)
  }
  if (missing.length === 0) return result

  // 没有 Token 时直接返回缓存部分，其余空位不缓存
  const token = getToken()
  if (!token) return result
  const reqEpoch = cacheEpoch
  const reqToken = token

  const fields = missing
    .map(
      (oid, index) =>
        `c${index}: object(expression: "${oid}") { ... on Commit { oid statusCheckRollup { state } } }`
    )
    .join("\n")
  const query = `query CommitChecks($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      ${fields}
    }
  }`
  try {
    const data = await githubFetch(GRAPHQL_URL, {
      method: "POST",
      body: { query, variables: { owner, name } },
    })
    if (reqEpoch !== cacheEpoch || reqToken !== getToken()) {
      return {}
    }
    const repository = data?.data?.repository
    if (!repository) {
      // GraphQL 出错时不缓存，下次请求保留缓存部分
      return result
    }
    missing.forEach((oid, index) => {
      const raw = String(
        repository[`c${index}`]?.statusCheckRollup?.state || ""
      ).toUpperCase()
      let state: CommitCheckState | null = null
      switch (raw) {
        case "SUCCESS":
          state = "success"
          break
        case "FAILURE":
        case "ERROR":
          state = "failure"
          break
        case "PENDING":
          state = "pending"
          break
        case "EXPECTED":
          state = "queued"
          break
        default:
          state = null
      }
      if (state) {
        // 仅缓存终态（success/failure），避免运行中的 pending/queued 在本次会话永久卡住
        if (state === "success" || state === "failure") {
          setLruEntry(
            commitCheckCache,
            commitCheckCacheKey(fullName, oid),
            state,
            COMMIT_CHECK_CACHE_LIMIT
          )
        }
        result[oid] = state
      }
    })
  } catch (_e) {
    // 有 Token 但请求失败时不缓存剩余查询，仅返回已缓存结果
  }
  return result
}

/** 获取仓库详情；fork 仓库包含 parent/source 信息 */
export async function getRepo(fullName: string): Promise<GitHubRepo> {
  return mapRepo(await ghFetch(`/repos/${encodeRepo(fullName)}`, { requireToken: false }))
}

/** 在 GitHub 上为当前用户创建仓库 */
export async function createRepo(input: CreateRepoInput): Promise<GitHubRepo> {
  const name = input.name.trim()
  if (!name) throw new Error("仓库名称不能为空")
  // 对齐 GitHub：仅允许字母数字 . _ -，不能以 . 开头
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) {
    throw new Error("仓库名称仅允许字母、数字、.、_、-，且不能以 . 开头")
  }
  const data = await ghFetch("/user/repos", {
    method: "POST",
    body: {
      name,
      description: (input.description || "").trim() || undefined,
      homepage: (input.homepage || "").trim() || undefined,
      private: !!input.private,
      auto_init: false,
    },
  })
  return mapRepo(data)
}

/** Token 校验结果：区分有效 / 无效（被撤销或过期）/ 无法校验（网络等） */
export type TokenCheckResult =
  | { status: "valid"; user: GitHubUser }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string }

/**
 * 校验当前 Token 是否仍有效。
 * 直接读 HTTP 状态码区分：401/403 为无效（凭据错误/权限不足），
 * 其余非 2xx 与 fetch 抛异常（超时/断网）归为无法校验，不误删已验证状态。
 */
export async function checkTokenValidity(candidateToken?: string): Promise<TokenCheckResult> {
  const token = candidateToken !== undefined ? candidateToken.trim() : getToken()
  if (!token) return { status: "invalid", message: "未配置 Token" }
  try {
    const res = await fetch(`${API_BASE}/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      timeout: 20,
      debugLabel: "scriptgit token check",
    })
    if (res.status === 401 || res.status === 403) {
      let msg = res.status === 401 ? "Token 无效或已过期" : "Token 权限不足或已被撤销"
      try {
        const err = await res.json()
        if (err?.message) msg = String(err.message)
      } catch (_e) {
        // 响应非 JSON 时保留默认文案
      }
      if (res.status === 403 && /rate.?limit|secondary rate|abuse/i.test(msg)) {
        return { status: "error", message: "GitHub API 限流，暂时无法校验：" + msg }
      }
      return { status: "invalid", message: msg }
    }
    if (!res.ok) {
      return { status: "error", message: `HTTP ${res.status}` }
    }
    const data = await res.json()
    return {
      status: "valid",
      user: {
        id: data.id,
        login: data.login,
        name: data.name,
        avatarUrl: data.avatar_url,
        bio: data.bio,
        publicRepos: data.public_repos,
        followers: data.followers,
      },
    }
  } catch (e: any) {
    return { status: "error", message: String(e?.message || e) }
  }
}

// 搜索最多可访问前 1000 条；固定选取能整除上限的页长，避免尾页越界。
function searchPageSize(requested: number, max: number): number {
  const size = Math.min(max, Math.floor(requested))
  return [100, 50, 40, 25, 20, 10, 8, 5, 4, 2, 1].find(n => n <= size) ?? 1
}

export async function listIssuesOrPulls(
  fullName: string,
  kind: "issue" | "pr",
  state: GitHubIssueFilter = "open",
  page = 1,
  perPage = 25,
  label?: string,
  extra?: {
    query?: string
    sort?: "updated" | "created" | "comments"
    assignee?: string
    author?: string
    milestone?: string
  }
): Promise<GitHubIssuePage> {
  const safePerPage = searchPageSize(perPage, 100)
  const maxPage = Math.max(1, Math.floor(1000 / safePerPage))
  const safePage = Math.min(maxPage, Math.max(1, Math.floor(page)))
  if (Math.floor(page) > maxPage) {
    return { items: [], hasMore: false }
  }
  encodeRepo(fullName)
  const qualifiers = [`repo:${fullName.trim()}`, `is:${kind}`]
  if (state !== "all") qualifiers.push(`state:${state}`)
  if (label && label.trim()) {
    const cleanLabel = label.trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    qualifiers.push(`label:"${cleanLabel}"`)
  }
  if (extra?.assignee && extra.assignee.trim()) {
    qualifiers.push(`assignee:${extra.assignee.trim()}`)
  }
  if (extra?.author && extra.author.trim()) {
    qualifiers.push(`author:${extra.author.trim()}`)
  }
  if (extra?.milestone && extra.milestone.trim()) {
    const cleanMs = extra.milestone.trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    qualifiers.push(`milestone:"${cleanMs}"`)
  }
  if (extra?.query && extra.query.trim()) {
    qualifiers.push(extra.query.trim())
  }
  const sort = extra?.sort || "updated"
  const query = encodeURIComponent(qualifiers.join(" "))
  const data = await ghFetch(
    `/search/issues?q=${query}&sort=${sort}&order=desc&per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  const items = Array.isArray(data.items) ? data.items.map(mapIssue) : []
  const total = Math.min(1000, Math.max(0, Number(data.total_count || 0)))
  return { items, hasMore: safePage * safePerPage < total && items.length >= safePerPage }
}

export async function getIssueOrPull(
  fullName: string,
  number: number
): Promise<GitHubIssueItem> {
  const issue = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}`,
    { requireToken: false }
  )
  if (!issue.pull_request) return mapIssue(issue)
  return mapIssue(
    await ghFetch(`/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}`, {
      requireToken: false,
    })
  )
}

export async function listIssueComments(
  fullName: string,
  number: number
): Promise<GitHubComment[]> {
  const comments: GitHubComment[] = []
  let page = 1
  while (page <= MAX_AUTO_PAGINATION_PAGES) {
    const data = await ghFetch(
      `/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}/comments?per_page=100&page=${page}`,
      { requireToken: false }
    )
    const batch = (data as any[]).map(mapComment)
    comments.push(...batch)
    if (batch.length < 100) return comments
    page += 1
  }
  return comments
}

export async function createIssue(
  fullName: string,
  input: CreateGitHubIssueInput
): Promise<GitHubIssueItem> {
  const title = input.title.trim()
  if (!title) throw new Error("Issue 标题不能为空")
  return mapIssue(
    await ghFetch(`/repos/${encodeRepo(fullName)}/issues`, {
      method: "POST",
      body: {
        title,
        body: (input.body || "").trim() || undefined,
      },
    })
  )
}

// ===== GitHub Actions API =====

/** 将状态字符串映射为联合类型 */
function mapRunStatus(value: unknown): ActionRun["status"] {
  return value === "completed" ? "completed" : value === "in_progress" ? "in_progress" : "queued"
}

/** 将结论字符串映射为联合类型或 null */
function mapRunConclusion(value: unknown): ActionRun["conclusion"] {
  if (!value) return null
  const v = String(value)
  const valid = ["success", "failure", "startup_failure", "cancelled", "neutral", "skipped", "timed_out", "action_required", "stale"]
  return (valid.includes(v) ? v : null) as ActionRun["conclusion"]
}

function mapRun(data: any): ActionRun {
  const sha = String(data.head_sha || "")
  return {
    id: Number(data.id),
    name: String(data.name || ""),
    workflowName: String(data.workflow_name || data.display_title || ""),
    headBranch: String(data.head_branch || ""),
    displayTitle: String(data.display_title || data.name || ""),
    status: mapRunStatus(data.status),
    conclusion: mapRunConclusion(data.conclusion),
    event: String(data.event || ""),
    actorLogin: String(data.actor?.login || ""),
    actorAvatarUrl: String(data.actor?.avatar_url || ""),
    createdAt: String(data.created_at || ""),
    updatedAt: String(data.updated_at || ""),
    htmlUrl: String(data.html_url || ""),
    headShaShort: sha.slice(0, 7),
  }
}

function mapJob(data: any): ActionJob {
  const steps = Array.isArray(data.steps)
    ? data.steps.map((s: any) => ({
        name: String(s.name || ""),
        status: mapRunStatus(s.status),
        conclusion: mapRunConclusion(s.conclusion),
        number: Number(s.number || 0),
        startedAt: String(s.started_at || ""),
        completedAt: String(s.completed_at || ""),
      }))
    : []
  // 从 check_run_url 中提取 check-run ID（用于获取注解）
  let checkRunId: number | undefined
  const checkRunUrl = String(data.check_run_url || "")
  const match = checkRunUrl.match(/\/check-runs\/(\d+)/)
  if (match) checkRunId = Number(match[1])
  return {
    id: Number(data.id),
    name: String(data.name || ""),
    status: mapRunStatus(data.status),
    conclusion: mapRunConclusion(data.conclusion),
    startedAt: String(data.started_at || ""),
    completedAt: String(data.completed_at || ""),
    steps,
    checkRunId,
  }
}

/** 列出仓库的工作流运行列表
 *  可选按工作流 ID 筛选。
 */
export async function listWorkflowRuns(
  fullName: string,
  page = 1,
  perPage = 30,
  workflowId?: number,
  filters?: { branch?: string; status?: string }
): Promise<ActionRunPage> {
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.min(100, Math.max(1, Math.floor(perPage)))
  const basePath = workflowId
    ? `/repos/${encodeRepo(fullName)}/actions/workflows/${Math.floor(workflowId)}/runs`
    : `/repos/${encodeRepo(fullName)}/actions/runs`
  const params = [`per_page=${safePerPage}`, `page=${safePage}`]
  if (filters?.branch && filters.branch.trim()) {
    params.push(`branch=${encodeURIComponent(filters.branch.trim())}`)
  }
  if (filters?.status && filters.status.trim() && filters.status !== "all") {
    params.push(`status=${encodeURIComponent(filters.status.trim())}`)
  }
  const data = await ghFetch(
    `${basePath}?${params.join("&")}`,
    { requireToken: false }
  )
  const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs.map(mapRun) : []
  const total = Number(data.total_count || 0)
  return { runs, hasMore: safePage * safePerPage < total }
}

/** 获取单个工作流运行详情 */
export async function getWorkflowRun(
  fullName: string,
  runId: number
): Promise<ActionRun> {
  return mapRun(
    await ghFetch(`/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}`, {
      requireToken: false,
    })
  )
}

/** 获取工作流运行下的 Jobs 列表 */
export async function listWorkflowJobs(
  fullName: string,
  runId: number
): Promise<ActionJob[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}/jobs`, "jobs")
  return data.map(mapJob)
}

/** 获取 Job 日志（纯文本） */
export async function getJobLog(
  fullName: string,
  jobId: number
): Promise<ActionJobLog> {
  // 日志端点返回 302 重定向到外部存储 SAS 链接；先手动拦截重定向，避免把 Bearer Token 发往跨域存储
  const token = getToken()
  if (!token) throw new Error("未配置 GitHub Token")
  const url = `${API_BASE}/repos/${encodeRepo(fullName)}/actions/jobs/${Math.floor(jobId)}/logs`
  const res = await fetch(url, {
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    timeout: 20,
    debugLabel: "scriptgit GitHub Actions log",
  })
  if (res.status >= 300 && res.status < 400) {
    const location = readRedirectLocation(res)
    if (!location || !/^https:\/\//i.test(location)) {
      throw new Error("日志重定向地址无效")
    }
    const redirected = await fetch(location, {
      timeout: 30,
      debugLabel: "scriptgit GitHub Actions log content",
    })
    if (!redirected.ok) {
      if (redirected.status === 410) throw new Error("日志已过期或已被删除")
      throw new Error(`获取日志失败：HTTP ${redirected.status}`)
    }
    return await redirected.text()
  }
  if (!res.ok) {
    if (res.status === 410) throw new Error("日志已过期或已被删除")
    throw new Error(`获取日志失败：HTTP ${res.status}`)
  }
  return await res.text()
}

/** 获取 Job 的注解列表（类似 GitHub 网页 Annotations 区域）
 *  需要传入 Job 的 checkRunId（从 mapJob 解析）。
 *  端点：GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations
 */
export async function getJobAnnotations(
  fullName: string,
  checkRunId: number
): Promise<ActionAnnotation[]> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/check-runs/${Math.floor(checkRunId)}/annotations`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return []
  return data.map(mapAnnotation)
}

function mapAnnotation(data: any): ActionAnnotation {
  const level = String(data.annotation_level || "notice") as AnnotationLevel
  return {
    level: (level === "warning" || level === "failure") ? level : "notice",
    title: data.title ? String(data.title) : undefined,
    message: String(data.message || ""),
    path: data.path ? String(data.path) : undefined,
    startLine: data.start_line != null ? Number(data.start_line) : undefined,
    endLine: data.end_line != null ? Number(data.end_line) : undefined,
    rawDetails: data.raw_details ? String(data.raw_details) : undefined,
  }
}

function mapWorkflow(data: any): ActionWorkflow {
  return {
    id: Number(data.id),
    name: String(data.name || ""),
    displayName: String(data.display_name || data.name || ""),
    path: String(data.path || ""),
    state: String(data.state || "active"),
  }
}

/** 列出仓库的工作流定义（用于筛选与手动触发） */
export async function listWorkflows(
  fullName: string
): Promise<ActionWorkflow[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/actions/workflows`, "workflows")
  return data.map(mapWorkflow)
}

/** 手动触发工作流（workflow_dispatch）
 *  GitHub dispatch 端点使用工作流 ID（数字）。
 *  返回 true 表示触发成功（HTTP 204）。
 */
export async function dispatchWorkflow(
  fullName: string,
  workflowId: number,
  input: DispatchWorkflowInput
): Promise<boolean> {
  if (!input.ref.trim()) throw new Error("必须指定目标分支或标签")
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/workflows/${Math.floor(workflowId)}/dispatches`,
    {
      method: "POST",
      body: {
        ref: input.ref.trim(),
        inputs: input.inputs || undefined,
      },
    }
  )
  return true
}

function mapArtifact(data: any): ActionArtifact {
  return {
    id: Number(data.id),
    name: String(data.name || ""),
    sizeInBytes: Number(data.size_in_bytes || 0),
    archiveDownloadUrl: String(data.archive_download_url || ""),
    expired: !!data.expired,
    createdAt: String(data.created_at || ""),
    expiresAt: String(data.expires_at || ""),
  }
}

/** 列出工作流运行的工件 */
export async function listArtifacts(
  fullName: string,
  runId: number
): Promise<ActionArtifact[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}/artifacts`, "artifacts")
  return data.map(mapArtifact)
}

/** 统计某个运行的工件数量（列表页标识用：只取 total_count，不拉取明细） */
export async function countRunArtifacts(
  fullName: string,
  runId: number
): Promise<number> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}/artifacts?per_page=1`,
    { requireToken: false }
  )
  return Math.max(0, Number(data?.total_count || 0))
}

function buildArtifactDownloadInfo(
  fullName: string,
  artifactId: number
): { url: string; headers: Record<string, string> } {
  const token = getToken()
  if (!token) throw new Error("未配置 GitHub Token")
  return {
    url: `${API_BASE}/repos/${encodeRepo(fullName)}/actions/artifacts/${Math.floor(artifactId)}/zip`,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  }
}

/** 先向 api.github.com 解析工件 302 签名链接，使跨域下载无需携带 Authorization 头 */
export async function resolveArtifactDownload(
  fullName: string,
  artifactId: number
): Promise<{ url: string; headers: Record<string, string> }> {
  const info = buildArtifactDownloadInfo(fullName, artifactId)
  const res = await fetch(info.url, {
    redirect: "manual",
    headers: info.headers,
    timeout: 20,
    debugLabel: "scriptgit GitHub artifact redirect",
  })
  if (res.status >= 300 && res.status < 400) {
    const location = readRedirectLocation(res)
    if (!location || !/^https:\/\//i.test(location) || /^https:\/\/api\.github\.com(?:\/|$)/i.test(location)) {
      throw new Error("工件下载重定向地址无效")
    }
    return { url: location, headers: {} }
  }
  if (res.status === 410) {
    throw new Error("工件已过期或已被删除")
  }
  if (!res.ok) {
    throw new Error(`获取工件下载链接失败：HTTP ${res.status}`)
  }
  // 仅当宿主已跟随重定向并明确暴露非 api.github.com 的免鉴权直链时返回，严禁回退携带 Authorization
  const finalUrl = typeof res.url === "string" && /^https:\/\//i.test(res.url) ? res.url : ""
  if (finalUrl && !/^https:\/\/api\.github\.com(?:\/|$)/i.test(finalUrl)) {
    return { url: finalUrl, headers: {} }
  }
  throw new Error("未能解析工件免鉴权下载直链（已拦截跨源透传凭证）")
}

/** 解析 Release 资产下载链接（兼容私有仓库：有 Token 时通过 API 资产端点换取免鉴权 302 签名直链） */
export async function resolveReleaseAssetDownload(
  fullName: string,
  assetId: number,
  fallbackBrowserUrl: string
): Promise<{ url: string; headers: Record<string, string> }> {
  const token = getToken()
  if (!token || !assetId || assetId <= 0) {
    return { url: fallbackBrowserUrl, headers: {} }
  }
  const apiUrl = `${API_BASE}/repos/${encodeRepo(fullName)}/releases/assets/${Math.floor(assetId)}`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/octet-stream",
    "X-GitHub-Api-Version": "2022-11-28",
  }
  const res = await fetch(apiUrl, {
    redirect: "manual",
    headers,
    timeout: 20,
    debugLabel: "scriptgit release asset redirect",
  })
  if (res.status >= 300 && res.status < 400) {
    const location = readRedirectLocation(res)
    if (location && /^https:\/\//i.test(location) && !/^https:\/\/api\.github\.com(?:\/|$)/i.test(location)) {
      return { url: location, headers: {} }
    }
  }
  if (!res.ok) {
    throw new Error(`获取 Release 附件下载链接失败：HTTP ${res.status}`)
  }
  const finalUrl = typeof res.url === "string" && /^https:\/\//i.test(res.url) ? res.url : ""
  if (finalUrl && !/^https:\/\/api\.github\.com(?:\/|$)/i.test(finalUrl)) {
    return { url: finalUrl, headers: {} }
  }
  if (fallbackBrowserUrl && /^https?:\/\//i.test(fallbackBrowserUrl) && !/^https:\/\/api\.github\.com(?:\/|$)/i.test(fallbackBrowserUrl)) {
    return { url: fallbackBrowserUrl, headers: {} }
  }
  throw new Error("未能解析 Release 附件免鉴权下载直链（已拦截跨源透传凭证）")
}

/** 删除工作流运行 */
export async function deleteWorkflowRun(
  fullName: string,
  runId: number
): Promise<boolean> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}`,
    { method: "DELETE" }
  )
  return true
}

/**
 * 重新运行工作流的全部 Job。
 * 仅对已结束的运行有效，进行中的运行 GitHub 会返回 403。
 */
export async function rerunWorkflowRun(
  fullName: string,
  runId: number
): Promise<boolean> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}/rerun`,
    { method: "POST" }
  )
  return true
}

/**
 * 仅重新运行工作流中失败的 Job（含其依赖 Job）。
 * 运行中没有失败 Job 时 GitHub 会返回 403。
 */
export async function rerunFailedJobs(
  fullName: string,
  runId: number
): Promise<boolean> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}/rerun-failed-jobs`,
    { method: "POST" }
  )
  return true
}

// ===== GitHub 远端文件（Contents API；不触碰本地工作区） =====
export const REMOTE_TEXT_LIMIT = 512 * 1024
export interface GitHubContentEntry {
  name: string
  path: string
  type: "file" | "dir" | "symlink" | "submodule" | string
  sha: string
  size: number
  lastModified?: string
  target?: string
  submoduleGitUrl?: string
  downloadUrl?: string
  htmlUrl?: string
}

/** 批量补充每个文件的最后提交日期；目录/子模块跳过，失败不阻断列表。 */
async function enrichLastModified(fullName: string, branch: string, entries: GitHubContentEntry[]) {
  // GraphQL API 强制需要 Token，匿名浏览直接跳过避免无谓抛错
  if (!getToken() || !branch) return
  const files = entries.filter((e) => e.type === "file").slice(0, 100)
  if (files.length === 0) return
  const [owner, name] = fullName.split("/")
  if (!owner || !name) return
  const batchSize = 50
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize)
    const fields = batch
      .map((entry, idx) => `  f${idx}: history(path: ${JSON.stringify(entry.path)}, first: 1) { nodes { committedDate } }`)
      .join("\n")
    const query = `query($owner: String!, $name: String!, $expr: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $expr) {
      ... on Commit {
${fields}
      }
      ... on Tag {
        target {
          ... on Commit {
${fields}
          }
        }
      }
    }
  }
}`
    try {
      const data = await githubFetch(GRAPHQL_URL, {
        method: "POST",
        body: { query, variables: { owner, name, expr: branch } },
      })
      if (Array.isArray(data?.errors) && data.errors.length > 0 && !data?.data?.repository) {
        continue
      }
      const rawObj = data?.data?.repository?.object
      const target = rawObj?.target ?? rawObj
      batch.forEach((entry, idx) => {
        const nodes = target?.[`f${idx}`]?.nodes
        if (Array.isArray(nodes) && nodes.length > 0 && nodes[0]?.committedDate) {
          entry.lastModified = String(nodes[0].committedDate)
        }
      })
    } catch (_e) {
      // 任一批次失败仅放弃该批次日期，不阻断整体列表
    }
  }
}

function contentPath(path: string): string {
  if (path.split("/").some((part) => part === "." || part === ".." || !part) && path !== "") {
    throw new Error("文件路径无效")
  }
  return path.split("/").map(encodeURIComponent).join("/")
}

export async function listRepoBranches(fullName: string): Promise<string[]> {
  const branches: string[] = []
  for (let page = 1; page <= MAX_AUTO_PAGINATION_PAGES; page++) {
    const data = await ghFetch(`/repos/${encodeRepo(fullName)}/branches?per_page=100&page=${page}`, {
      requireToken: false,
    })
    if (!Array.isArray(data)) throw new Error("分支响应格式无效")
    branches.push(...data.map((item: any) => String(item.name)))
    if (data.length < 100) return branches
  }
  return branches
}

async function readContents(fullName: string, branch: string, path: string): Promise<any> {
  const cleanRef = String(branch || "").trim()
  const qs = cleanRef ? `?ref=${encodeURIComponent(cleanRef)}` : ""
  return await ghFetch(
    `/repos/${encodeRepo(fullName)}/contents/${contentPath(path)}${qs}`,
    { requireToken: false }
  )
}

/** 探测指定分支路径上的文件 SHA（不存在时返回 null，用于上传覆盖前确认） */
export async function probeRepoFileSha(
  fullName: string,
  branch: string,
  path: string
): Promise<string | null> {
  try {
    const data = await readContents(fullName, branch, path)
    if (data && !Array.isArray(data) && typeof data.sha === "string") {
      return data.sha
    }
    return null
  } catch (e: any) {
    if (e?.status === 404) return null
    throw e
  }
}

export async function listRepoContents(fullName: string, branch: string, path = ""): Promise<GitHubContentEntry[]> {
  const data = await readContents(fullName, branch, path)
  if (!Array.isArray(data)) throw new Error("该路径不是目录")
  const rank = (t: string) => (t === "dir" ? 0 : t === "submodule" ? 1 : 2)
  const entries: GitHubContentEntry[] = data
    .map((item: any): GitHubContentEntry => ({
      name: String(item.name),
      path: String(item.path),
      type: String(item.type || "file"),
      sha: String(item.sha || ""),
      size: Number(item.size || 0),
      target: typeof item.target === "string" && item.target ? item.target : undefined,
      submoduleGitUrl:
        typeof item.submodule_git_url === "string" && item.submodule_git_url
          ? item.submodule_git_url
          : undefined,
      downloadUrl:
        typeof item.download_url === "string" && /^https?:\/\//i.test(item.download_url)
          ? item.download_url
          : undefined,
      htmlUrl:
        typeof item.html_url === "string" && /^https?:\/\//i.test(item.html_url)
          ? item.html_url
          : undefined,
    }))
    .sort((a, b) => rank(a.type) - rank(b.type) || a.name.localeCompare(b.name))
  await enrichLastModified(fullName, branch, entries)
  return entries
}

/** 探测单路径内容元信息（用于解析符号链接目标究竟是文件还是目录） */
export async function inspectRepoContentEntry(
  fullName: string,
  ref: string,
  path: string
): Promise<{ isDir: boolean; entry?: GitHubContentEntry }> {
  const data = await readContents(fullName, ref, path)
  if (Array.isArray(data)) {
    return { isDir: true }
  }
  return {
    isDir: false,
    entry: {
      name: String(data?.name || path.split("/").pop() || path),
      path: String(data?.path || path),
      type: String(data?.type || "file"),
      sha: String(data?.sha || ""),
      size: Number(data?.size || 0),
      target: typeof data?.target === "string" ? data.target : undefined,
      submoduleGitUrl: typeof data?.submodule_git_url === "string" ? data.submodule_git_url : undefined,
      downloadUrl: typeof data?.download_url === "string" ? data.download_url : undefined,
      htmlUrl: typeof data?.html_url === "string" ? data.html_url : undefined,
    },
  }
}

/** 解析当前分支/Tag 源码 ZIP 打包下载直链（兼容私有仓库：通过 zipball API 换取免鉴权 302 签名地址，绝不跨域透传 Token） */
export async function resolveRepoArchiveDownload(
  fullName: string,
  ref: string
): Promise<{ url: string; headers: Record<string, string>; filename: string }> {
  const encodedRepo = encodeRepo(fullName)
  const cleanRef = String(ref || "").trim()
  const refSeg = cleanRef ? `/${encodeGitRefPath(cleanRef)}` : ""
  const repoShort = fullName.split("/")[1] || "repo"
  const safeRefName = (cleanRef || "archive").replace(/[^A-Za-z0-9._-]+/g, "-")
  const filename = `${repoShort}-${safeRefName}.zip`
  const apiUrl = `${API_BASE}/repos/${encodedRepo}/zipball${refSeg}`
  const token = getToken()
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(apiUrl, {
    redirect: "manual",
    headers,
    timeout: 20,
    debugLabel: "scriptgit repo zipball redirect",
  })
  if (res.status >= 300 && res.status < 400) {
    const location = readRedirectLocation(res)
    if (location && /^https:\/\//i.test(location) && !/^https:\/\/api\.github\.com(?:\/|$)/i.test(location)) {
      return { url: location, headers: {}, filename }
    }
  }
  if (!res.ok) {
    throw new Error(`获取源码压缩包链接失败：HTTP ${res.status}`)
  }
  const finalUrl = typeof res.url === "string" && /^https:\/\//i.test(res.url) ? res.url : ""
  if (finalUrl && !/^https:\/\/api\.github\.com(?:\/|$)/i.test(finalUrl)) {
    return { url: finalUrl, headers: {}, filename }
  }
  // 严禁向自动跟随重定向的下载器回退携带 Authorization 的请求头
  if (!token) {
    return {
      url: finalUrl || apiUrl,
      headers: {},
      filename,
    }
  }
  throw new Error("未能解析源码压缩包免鉴权直链（已拦截跨源透传凭证）")
}

/** 解析单文件下载载荷（兼容公开/私有仓及大文件：优先返回免鉴权 download_url，回退 Base64 内容） */
export async function resolveRepoFileDownload(
  fullName: string,
  ref: string,
  path: string
): Promise<{ kind: "url"; url: string; filename: string } | { kind: "base64"; base64: string; filename: string }> {
  const data = await readContents(fullName, ref, path)
  if (!data || Array.isArray(data) || data.type !== "file") {
    throw new Error("目标不是可下载的普通文件")
  }
  const filename = String(data.name || path.split("/").pop() || "file.bin")
  if (typeof data.download_url === "string" && /^https?:\/\//i.test(data.download_url)) {
    return { kind: "url", url: data.download_url, filename }
  }
  let base64 = typeof data.content === "string" ? data.content.replace(/\s/g, "") : ""
  if (!base64 && typeof data.sha === "string" && data.sha) {
    const blob = await ghFetch(
      `/repos/${encodeRepo(fullName)}/git/blobs/${encodeURIComponent(data.sha)}`,
      { requireToken: false }
    )
    if (blob && typeof blob.content === "string") {
      base64 = blob.content.replace(/\s/g, "")
    }
  }
  if (!base64) throw new Error("无法获取文件下载内容")
  return { kind: "base64", base64, filename }
}

/** 通过 GraphQL 拉取单文件的逐行 Blame 归属（作者、提交 SHA、提交信息与行号范围；需要 Token） */
export async function getRepoFileBlame(
  fullName: string,
  ref: string,
  path: string
): Promise<import("../types/github").GitHubBlameRange[]> {
  if (!getToken()) throw new Error("查看逐行 Blame 需要先配置 GitHub Token")
  const [owner, name] = encodeRepo(fullName).split("/").map(decodeURIComponent)
  const expr = String(ref || "HEAD").trim()
  const cleanPath = String(path || "").replace(/^\/+/, "")
  if (!cleanPath) throw new Error("文件路径不能为空")
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `query($owner: String!, $name: String!, $expr: String!, $path: String!) {
        repository(owner: $owner, name: $name) {
          object(expression: $expr) {
            ... on Commit {
              blame(path: $path) {
                ranges {
                  startingLine
                  endingLine
                  commit {
                    oid
                    messageHeadline
                    committedDate
                    author {
                      name
                      user { login avatarUrl }
                    }
                  }
                }
              }
            }
            ... on Tag {
              target {
                ... on Commit {
                  blame(path: $path) {
                    ranges {
                      startingLine
                      endingLine
                      commit {
                        oid
                        messageHeadline
                        committedDate
                        author {
                          name
                          user { login avatarUrl }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }`,
      variables: { owner, name, expr, path: cleanPath },
    },
  })
  const rawObj = resp?.data?.repository?.object
  const commitObj = rawObj?.target ?? rawObj
  const ranges = commitObj?.blame?.ranges
  if (!Array.isArray(ranges)) {
    if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
      throw new Error(String(resp.errors[0]?.message || "读取 Blame 失败"))
    }
    return []
  }
  return ranges.map((r: any) => ({
    startingLine: Number(r?.startingLine || 1),
    endingLine: Number(r?.endingLine || r?.startingLine || 1),
    sha: String(r?.commit?.oid || ""),
    messageHeadline: String(r?.commit?.messageHeadline || ""),
    authorName: String(r?.commit?.author?.name || r?.commit?.author?.user?.login || "未知作者"),
    authorLogin: r?.commit?.author?.user?.login ? String(r.commit.author.user.login) : undefined,
    authorAvatarUrl: r?.commit?.author?.user?.avatarUrl ? String(r.commit.author.user.avatarUrl) : undefined,
    committedDate: String(r?.commit?.committedDate || ""),
  }))
}

/** 将文件改动提交到新建分支并自动发起 Pull Request（用于受保护分支或代码审查流程） */
export async function commitRepoFileToNewBranchAndPr(
  fullName: string,
  input: {
    baseBranch: string
    newBranch: string
    path: string
    sha?: string
    isNew: boolean
    text: string
    commitMessage: string
    prTitle?: string
    prBody?: string
  }
): Promise<{ branchName: string; fileSha: string; pullRequest: GitHubIssueItem }> {
  const checkAccount = guardAccount()
  const baseBranch = input.baseBranch.trim()
  const newBranch = input.newBranch.trim().replace(/^refs\/heads\//, "")
  if (!baseBranch || !newBranch) throw new Error("请填写源分支与新分支名称")
  if (baseBranch === newBranch) throw new Error("新分支名称不能与当前分支相同")
  if (!input.isNew && !input.sha) throw new Error("缺少编辑基线，请先重新加载文件")
  // 1. 获取基准分支最新 Commit SHA
  const refData = await ghFetch(
    `/repos/${encodeRepo(fullName)}/git/ref/heads/${encodeGitRefPath(baseBranch)}`
  )
  const baseSha = String(refData?.object?.sha || "")
  if (!baseSha) throw new Error(`无法读取基准分支「${baseBranch}」的最新提交 SHA`)
  checkAccount()
  try {
    await createRepoBranch(fullName, newBranch, baseSha)
  } catch (e: any) {
    throw new Error(`新分支「${newBranch}」未确认创建，请核对同名分支，不会复用或覆盖：${e?.message || e}`)
  }
  // 3. 在新分支上提交文件改动
  let fileSha: string
  try {
    checkAccount()
    if (input.isNew) {
      fileSha = await createRepoTextFile(fullName, {
        path: input.path,
        branch: newBranch,
        text: input.text,
        message: input.commitMessage,
      })
      if (!fileSha) throw new Error("缺少文件 SHA")
    } else {
      fileSha = await saveRepoTextFile(fullName, {
        path: input.path,
        branch: newBranch,
        sha: input.sha!,
        text: input.text,
        message: input.commitMessage,
      })
    }
  } catch (e: any) {
    throw new Error(`分支「${newBranch}」已创建，文件提交未确认，请先核对该分支的 ${input.path}：${e?.message || e}`)
  }
  // 4. 创建指向原分支的 Pull Request
  try { checkAccount() } catch {
    throw new Error(`文件已提交到「${newBranch}」，账号已变化，未发起 PR`)
  }
  const pullRequest = await createPullRequest(fullName, {
    title: (input.prTitle || "").trim() || input.commitMessage.trim(),
    body: input.prBody?.trim() || `通过 scriptgit 编辑 \`${input.path}\` 发起的改动。`,
    head: newBranch,
    base: baseBranch,
  }).catch((e: any) => {
    throw new Error(`文件已提交到「${newBranch}」，PR 未确认。请先查已有 PR，若不存在仅需从此分支向「${baseBranch}」提 PR：${e?.message || e}`)
  })
  return { branchName: newBranch, fileSha, pullRequest }
}

export async function loadRepoTextFile(fullName: string, branch: string, path: string): Promise<import("../services/githubFileSession").RemoteTextFile> {
  const data = await readContents(fullName, branch, path)
  const result = { path, sha: String(data.sha || ""), text: null as string | null, readOnlyReason: undefined as string | undefined }
  if (data.type !== "file" || data.submodule_git_url || data.target) result.readOnlyReason = "符号链接、子模块或非普通文件，只读"
  else if (!result.sha) throw new Error("文件响应缺少 SHA")
  else if (Number(data.size) > REMOTE_TEXT_LIMIT || data.encoding !== "base64" || typeof data.content !== "string") result.readOnlyReason = "文件过大或 API 未提供文本内容，只读（上限 512 KiB）"
  else {
    const raw = Data.fromBase64String(data.content.replace(/\s/g, ""))
    if (!raw) throw new Error("文件 Base64 解码失败")
    const text = raw.toRawString("utf-8")
    // 严格 UTF-8 且编码往返一致，防止替换字符或 BOM/编码转换损坏原文件。
    const roundTrip = text === null ? null : Data.fromRawString(text, "utf-8")
    if (text === null || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || roundTrip?.toBase64String() !== raw.toBase64String()) {
      result.readOnlyReason = "二进制或非无损 UTF-8 文本，只读"
    } else result.text = text
  }
  return result
}

export async function saveRepoTextFile(fullName: string, input: {
  path: string; branch: string; sha: string; text: string; message: string
}): Promise<string> {
  if (!input.path || !input.branch || !input.sha || !input.message.trim()) throw new Error("保存需要文件路径、分支、原 SHA 和提交消息")
  const content = Data.fromRawString(input.text, "utf-8")
  if (!content) throw new Error("文本无法编码为 UTF-8")
  if (content.size > REMOTE_TEXT_LIMIT) throw new Error("文本超过 512 KiB 编辑上限")
  try {
    const data = await ghFetch(`/repos/${encodeRepo(fullName)}/contents/${contentPath(input.path)}`, {
      method: "PUT",
      body: { message: input.message.trim(), content: content.toBase64String(), branch: input.branch, sha: input.sha },
    })
    if (!data?.content?.sha) throw new Error("保存响应缺少文件 SHA，请核对远端状态后重新加载")
    return String(data.content.sha)
  } catch (e: any) {
    if (e?.status === 409 || e?.status === 422) throw new Error("保存冲突或提交被拒绝：远端文件可能已更新，或分支有保护规则。草稿已保留，请复制草稿后关闭并重新加载比较。" + String(e.message))
    throw e
  }
}

export interface GitHubAccountSummary {
  login: string
  avatarUrl: string
  type: "User" | "Organization"
  htmlUrl: string
}

export interface GitHubProfile {
  login: string
  name: string | null
  avatarUrl: string
  bio: string | null
  company: string | null
  location: string | null
  blog: string | null
  type: "User" | "Organization"
  publicRepos: number
  followers: number
  following: number
  htmlUrl: string
}

/** 搜索 GitHub 仓库（公开及当前 Token 有权访问的仓库） */
export async function searchRepositories(
  query: string,
  page = 1,
  perPage = 25
): Promise<{ repos: GitHubRepo[]; total: number; hasMore: boolean }> {
  const q = query.trim()
  if (!q) return { repos: [], total: 0, hasMore: false }
  const safePerPage = searchPageSize(perPage, 50)
  const maxPage = Math.max(1, Math.floor(1000 / safePerPage))
  const rawPage = Math.max(1, Math.floor(page))
  if (rawPage > maxPage) return { repos: [], total: 0, hasMore: false }
  const safePage = rawPage
  const data = await ghFetch(
    `/search/repositories?q=${encodeURIComponent(q)}&per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  const items = Array.isArray(data?.items) ? data.items : []
  const total = Math.max(0, Number(data?.total_count || 0))
  return {
    repos: items.filter((item: any) => !item?.disabled).map(mapRepo),
    total,
    hasMore: safePage < maxPage && safePage * safePerPage < Math.min(total, 1000) && items.length >= safePerPage,
  }
}

/** 搜索 GitHub 人员（type:user）或组织（type:org） */
export async function searchAccounts(
  query: string,
  kind: "user" | "org",
  page = 1,
  perPage = 25
): Promise<{ items: GitHubAccountSummary[]; total: number; hasMore: boolean }> {
  const q = query.trim()
  if (!q) return { items: [], total: 0, hasMore: false }
  const safePerPage = searchPageSize(perPage, 50)
  const maxPage = Math.max(1, Math.floor(1000 / safePerPage))
  const rawPage = Math.max(1, Math.floor(page))
  if (rawPage > maxPage) return { items: [], total: 0, hasMore: false }
  const safePage = rawPage
  const fullQuery = `${q} type:${kind}`
  const data = await ghFetch(
    `/search/users?q=${encodeURIComponent(fullQuery)}&per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  const raw = Array.isArray(data?.items) ? data.items : []
  const total = Math.max(0, Number(data?.total_count || 0))
  const items: GitHubAccountSummary[] = raw
    .map((item: any) => ({
      login: String(item.login || ""),
      avatarUrl: String(item.avatar_url || ""),
      type: item.type === "Organization" ? ("Organization" as const) : ("User" as const),
      htmlUrl: String(item.html_url || (item.login ? `https://github.com/${item.login}` : "")),
    }))
    .filter((a: GitHubAccountSummary) => a.login)
  return {
    items,
    total,
    hasMore: safePage < maxPage && safePage * safePerPage < Math.min(total, 1000) && raw.length >= safePerPage,
  }
}

/** 获取指定 GitHub 人员或组织的公开主页资料 */
export async function getGitHubProfile(login: string): Promise<GitHubProfile> {
  const clean = login.trim()
  if (!clean) throw new Error("用户名不能为空")
  const data = await ghFetch(`/users/${encodeSafeLogin(clean)}`, { requireToken: false })
  return {
    login: String(data?.login || clean),
    name: data?.name ? String(data.name) : null,
    avatarUrl: String(data?.avatar_url || ""),
    bio: data?.bio ? String(data.bio) : null,
    company: data?.company ? String(data.company) : null,
    location: data?.location ? String(data.location) : null,
    blog: data?.blog ? String(data.blog) : null,
    type: data?.type === "Organization" ? "Organization" : "User",
    publicRepos: Number(data?.public_repos || 0),
    followers: Number(data?.followers || 0),
    following: Number(data?.following || 0),
    htmlUrl: String(data?.html_url || `https://github.com/${clean}`),
  }
}

/** 拉取指定人员或组织的公开仓库列表（按最近更新倒序） */
export async function listAccountRepos(
  login: string,
  kind: "user" | "org",
  page = 1,
  perPage = 30
): Promise<{ repos: GitHubRepo[]; hasMore: boolean }> {
  const clean = login.trim()
  if (!clean) return { repos: [], hasMore: false }
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)))
  const safeLogin = encodeSafeLogin(clean)
  const base = kind === "org" ? `/orgs/${safeLogin}/repos` : `/users/${safeLogin}/repos`
  const { data, link } = await ghFetchWithLink(
    `${base}?sort=updated&direction=desc&per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { repos: [], hasMore: false }
  return {
    repos: data.filter((item: any) => !item?.disabled).map(mapRepo),
    hasMore: hasMoreFromLink(link, data.length, safePerPage),
  }
}

/** 分页获取指定用户的粉丝列表（followers） */
export async function listUserFollowers(
  login: string,
  page = 1,
  perPage = 30
): Promise<{ items: GitHubAccountSummary[]; hasMore: boolean }> {
  const clean = login.trim()
  if (!clean) return { items: [], hasMore: false }
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/users/${encodeSafeLogin(clean)}/followers?per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { items: [], hasMore: false }
  const items: GitHubAccountSummary[] = data
    .map((item: any) => ({
      login: String(item.login || ""),
      avatarUrl: String(item.avatar_url || ""),
      type: item.type === "Organization" ? ("Organization" as const) : ("User" as const),
      htmlUrl: String(item.html_url || (item.login ? `https://github.com/${item.login}` : "")),
    }))
    .filter((a: GitHubAccountSummary) => a.login)
  const hasMore = hasMoreFromLink(link, data.length, safePerPage)
  return { items, hasMore }
}

/** 分页获取指定用户正在关注的账号列表（following） */
export async function listUserFollowing(
  login: string,
  page = 1,
  perPage = 30
): Promise<{ items: GitHubAccountSummary[]; hasMore: boolean }> {
  const clean = login.trim()
  if (!clean) return { items: [], hasMore: false }
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/users/${encodeSafeLogin(clean)}/following?per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { items: [], hasMore: false }
  const items: GitHubAccountSummary[] = data
    .map((item: any) => ({
      login: String(item.login || ""),
      avatarUrl: String(item.avatar_url || ""),
      type: item.type === "Organization" ? ("Organization" as const) : ("User" as const),
      htmlUrl: String(item.html_url || (item.login ? `https://github.com/${item.login}` : "")),
    }))
    .filter((a: GitHubAccountSummary) => a.login)
  const hasMore = hasMoreFromLink(link, data.length, safePerPage)
  return { items, hasMore }
}

// ===== 纯远端仓库管理、提交、分支、对比、Releases 与 Gists API =====

/** 拉取当前登录账号的全部可访问仓库（按最近更新倒序；自动过滤 GitHub 已禁用的 disabled 仓库以与网页端一致） */
export async function listAllMyRepos(): Promise<GitHubRepo[]> {
  const all: GitHubRepo[] = []
  for (let page = 1; page <= MAX_AUTO_PAGINATION_PAGES; page++) {
    const data = await ghFetch(
      `/user/repos?sort=updated&direction=desc&affiliation=owner,collaborator,organization_member&per_page=100&page=${page}`
    )
    if (!Array.isArray(data)) throw new Error("仓库列表响应格式无效")
    all.push(...data.filter((item: any) => !item?.disabled).map(mapRepo))
    if (data.length < 100) break
  }
  return all
}

/** 拉取当前登录账号点过星标的仓库（按最近点星标倒序；过滤已禁用仓库） */
export async function listStarredRepos(maxPages = MAX_AUTO_PAGINATION_PAGES): Promise<GitHubRepo[]> {
  const { rows } = await collectPages("/user/starred?sort=created&direction=desc", undefined, true,
    Math.min(maxPages, MAX_AUTO_PAGINATION_PAGES))
  return rows.filter(item => !item?.disabled).map(mapRepo)
}

/** 查询当前账号是否已为目标仓库点星标 */
export async function isRepoStarred(fullName: string): Promise<boolean> {
  if (!getToken()) return false
  try {
    await ghFetch(`/user/starred/${encodeRepo(fullName)}`)
    return true
  } catch (e: any) {
    if (e?.status === 404) return false
    throw e
  }
}

/** 为仓库点星标 */
export async function starRepo(fullName: string): Promise<void> {
  await ghFetch(`/user/starred/${encodeRepo(fullName)}`, { method: "PUT" })
}

/** 取消仓库星标 */
export async function unstarRepo(fullName: string): Promise<void> {
  await ghFetch(`/user/starred/${encodeRepo(fullName)}`, { method: "DELETE" })
}

/** 将目标仓库 Fork 到当前登录账号 */
export async function forkRepo(fullName: string): Promise<GitHubRepo> {
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/forks`, { method: "POST" })
  return mapRepo(data)
}

/** 更新仓库元信息（重命名 / 简介 / 可见性 / 默认分支 / 主页 / 归档） */
export async function updateRepoSettings(
  fullName: string,
  patch: {
    name?: string
    description?: string
    private?: boolean
    default_branch?: string
    homepage?: string
    archived?: boolean
  }
): Promise<GitHubRepo> {
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}`, {
    method: "PATCH",
    body: patch,
  })
  return mapRepo(data)
}

/** 删除远端 GitHub 仓库（需要 delete_repo 权限，不可恢复） */
export async function deleteRepo(fullName: string): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}`, { method: "DELETE" })
}

/** 获取仓库贡献者总数（仅拉取 1 条并解析 Link 分页头，空仓库返回 0） */
export async function getRepoContributorsCount(fullName: string): Promise<number> {
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/contributors?per_page=1&anon=false`,
    { requireToken: false }
  )
  if (!Array.isArray(data) || data.length === 0) return 0
  const lastPage = parseLastPageFromLink(link)
  return lastPage !== null ? lastPage : data.length
}

/** 分页获取仓库贡献者列表 */
export async function listRepoContributors(
  fullName: string,
  page = 1,
  perPage = 30
): Promise<{ items: GitHubContributor[]; hasMore: boolean }> {
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.min(100, Math.max(1, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/contributors?per_page=${safePerPage}&page=${safePage}&anon=false`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { items: [], hasMore: false }
  const items: GitHubContributor[] = data
    .map((item: any) => ({
      login: String(item.login || ""),
      avatarUrl: String(item.avatar_url || ""),
      contributions: Number(item.contributions || 0),
      type: String(item.type || "User"),
      htmlUrl: String(item.html_url || (item.login ? `https://github.com/${item.login}` : "")),
    }))
    .filter((c: GitHubContributor) => c.login)
  const hasMore = hasMoreFromLink(link, data.length, safePerPage)
  return { items, hasMore }
}

/** 分页获取仓库关注者（Watchers / Subscribers）列表 */
export async function listRepoWatchers(
  fullName: string,
  page = 1,
  perPage = 30
): Promise<{ items: GitHubAccountSummary[]; hasMore: boolean }> {
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.min(100, Math.max(1, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/subscribers?per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { items: [], hasMore: false }
  const items: GitHubAccountSummary[] = data
    .map((item: any) => ({
      login: String(item.login || ""),
      avatarUrl: String(item.avatar_url || ""),
      type: item.type === "Organization" ? ("Organization" as const) : ("User" as const),
      htmlUrl: String(item.html_url || (item.login ? `https://github.com/${item.login}` : "")),
    }))
    .filter((a: GitHubAccountSummary) => a.login)
  const hasMore = hasMoreFromLink(link, data.length, safePerPage)
  return { items, hasMore }
}

/** 读取仓库开源许可详情与完整 LICENSE 正文；无许可返回 null */
export async function getRepoLicense(fullName: string): Promise<GitHubRepoLicense | null> {
  try {
    const data = await ghFetch(`/repos/${encodeRepo(fullName)}/license`, {
      requireToken: false,
    })
    if (!data || typeof data !== "object") return null
    let content = ""
    if (typeof data.content === "string" && data.content.trim()) {
      const raw = Data.fromBase64String(data.content.replace(/\s/g, ""))
      content = raw?.toRawString("utf-8") ?? ""
    }
    return {
      key: String(data.license?.key || ""),
      name: String(data.license?.name || data.name || "开源许可"),
      spdxId: data.license?.spdx_id ? String(data.license.spdx_id) : null,
      path: String(data.path || data.name || "LICENSE"),
      content,
      htmlUrl: String(data.html_url || ""),
    }
  } catch (e: any) {
    if (e?.status === 404) return null
    throw e
  }
}

/** 读取 GitHub 服务端官方渲染的 README 成品 HTML（与 github.com 网页版一致；仅 404 返回 null，偶发波动自动重试一次） */
export async function getRepoReadmeHtml(
  fullName: string,
  ref?: string
): Promise<{ path: string; html: string } | null> {
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : ""
  const url = `${API_BASE}/repos/${encodeRepo(fullName)}/readme${qs}`
  const attemptFetch = async (): Promise<{ path: string; html: string } | null> => {
    const token = getToken()
    const headers: Record<string, string> = {
      Accept: "application/vnd.github.html+json",
      "X-GitHub-Api-Version": "2022-11-28",
    }
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(url, {
      method: "GET",
      headers,
      timeout: 20,
      debugLabel: "scriptgit GitHub API",
    })
    if (res.status === 404) return null
    if (!res.ok) {
      let msg = `HTTP ${res.status}`
      try {
        const err = typeof res.text === "function" ? JSON.parse((await res.text()) || "{}") : await res.json()
        if (err?.message) msg = String(err.message)
      } catch {
        // 忽略错误体解析失败
      }
      const error = new Error(`读取 README 失败（HTTP ${res.status}）：${msg}`) as Error & { status: number }
      error.status = res.status
      throw error
    }
    const bodyText = typeof res.text === "function" ? await res.text() : JSON.stringify(await res.json())
    // 兜底：若代理无视 Accept 头返回了标准 JSON 响应，解码 Base64 内容转义包裹展示，不把裸 JSON 渲染到页面
    if (bodyText.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(bodyText)
        if (parsed && typeof parsed.content === "string") {
          const raw = Data.fromBase64String(parsed.content.replace(/\s/g, ""))
          const decoded = (raw?.toRawString("utf-8") ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
          return {
            path: String(parsed.path || "README.md"),
            html: `<div class="markdown-body"><pre>${decoded}</pre></div>`,
          }
        }
      } catch {
        // 解析失败则按 HTML 处理
      }
    }
    const pathMatch = bodyText.match(/data-path=["']([^"']+)["']/i)
    return {
      path: pathMatch?.[1] || "README.md",
      html: bodyText,
    }
  }

  try {
    return await attemptFetch()
  } catch (e: any) {
    const status = Number(e?.status || 0)
    if (status === 404 || status === 401 || status === 403) throw e
    await new Promise((resolve) => setTimeout(resolve, 250))
    return await attemptFetch()
  }
}

/** 读取仓库中指定文档（如 docs/LITE.md）的 GitHub 官方渲染成品 HTML（用于仓内相对文档链接原生浏览） */
export async function getRepoFileHtml(
  fullName: string,
  ref: string,
  filePath: string
): Promise<{ path: string; html: string }> {
  const cleanPath = String(filePath || "").replace(/^\/+/, "")
  if (!cleanPath) throw new Error("文档路径为空")
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : ""
  const url = `${API_BASE}/repos/${encodeRepo(fullName)}/contents/${contentPath(cleanPath)}${qs}`
  const token = getToken()
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.html+json",
    "X-GitHub-Api-Version": "2022-11-28",
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(url, {
    method: "GET",
    headers,
    timeout: 20,
    debugLabel: "scriptgit GitHub API",
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const err = typeof res.text === "function" ? JSON.parse((await res.text()) || "{}") : await res.json()
      if (err?.message) msg = String(err.message)
    } catch {
      // 忽略解析失败
    }
    const error = new Error(`读取文档失败（HTTP ${res.status}）：${msg}`) as Error & { status: number }
    error.status = res.status
    throw error
  }
  const bodyText = typeof res.text === "function" ? await res.text() : JSON.stringify(await res.json())
  if (bodyText.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(bodyText)
      if (parsed && typeof parsed.content === "string") {
        const raw = Data.fromBase64String(parsed.content.replace(/\s/g, ""))
        const decoded = (raw?.toRawString("utf-8") ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
        return {
          path: String(parsed.path || cleanPath),
          html: `<div class="markdown-body"><pre>${decoded}</pre></div>`,
        }
      }
    } catch {
      // 忽略
    }
  }
  return {
    path: cleanPath,
    html: bodyText,
  }
}

/** 读取并解析仓库 .github/ISSUE_TEMPLATE 下的 Issue 模板（支持 .yml/.yaml 与 .md） */
export async function loadRepoIssueTemplate(
  fullName: string,
  templateName: string,
  ref?: string
): Promise<ParsedIssueTemplate | null> {
  const cleanName = String(templateName || "").trim().replace(/^\/+/, "")
  if (!cleanName) return null
  const candidates = [
    `.github/ISSUE_TEMPLATE/${cleanName}`,
    `docs/ISSUE_TEMPLATE/${cleanName}`,
    `ISSUE_TEMPLATE/${cleanName}`,
  ]
  for (const path of candidates) {
    try {
      const data = await readContents(fullName, ref || "", path)
      if (!data || typeof data.content !== "string") continue
      const raw = Data.fromBase64String(data.content.replace(/\s/g, ""))
      const text = raw?.toRawString("utf-8") ?? ""
      if (!text.trim()) continue
      if (/\.ya?ml$/i.test(path)) {
        return parseYamlIssueTemplate(text)
      }
      return parseMarkdownIssueTemplate(text)
    } catch {
      // 尝试下一个标准目录
    }
  }
  return null
}

/** 在远端分支创建新文本文件并提交 */
export async function createRepoTextFile(
  fullName: string,
  input: { path: string; branch: string; text: string; message: string }
): Promise<string> {
  if (!input.path || !input.branch || !input.message.trim()) {
    throw new Error("新建文件需要路径、分支和提交消息")
  }
  const content = Data.fromRawString(input.text, "utf-8")
  if (!content) throw new Error("文本无法编码为 UTF-8")
  if (content.size > REMOTE_TEXT_LIMIT) throw new Error("文本超过 512 KiB 限制")
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/contents/${contentPath(input.path)}`,
    {
      method: "PUT",
      body: {
        message: input.message.trim(),
        content: content.toBase64String(),
        branch: input.branch,
      },
    }
  )
  return String(data?.content?.sha || "")
}

/** 上传二进制或任意文件（Base64）到远端分支 */
export async function uploadRepoBinaryFile(
  fullName: string,
  input: {
    path: string
    branch: string
    base64Content: string
    message: string
    sha?: string
  }
): Promise<string> {
  if (!input.path || !input.branch || !input.message.trim()) {
    throw new Error("上传文件需要路径、分支和提交消息")
  }
  const body: Record<string, unknown> = {
    message: input.message.trim(),
    content: input.base64Content.replace(/\s/g, ""),
    branch: input.branch,
  }
  if (input.sha) body.sha = input.sha
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/contents/${contentPath(input.path)}`,
    { method: "PUT", body }
  )
  return String(data?.content?.sha || "")
}

/** 删除远端分支中的单个文件并提交 */
export async function deleteRepoFile(
  fullName: string,
  input: { path: string; branch: string; sha: string; message: string }
): Promise<void> {
  if (!input.path || !input.branch || !input.sha || !input.message.trim()) {
    throw new Error("删除文件需要路径、分支、SHA 和提交消息")
  }
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/contents/${contentPath(input.path)}`,
    {
      method: "DELETE",
      body: {
        message: input.message.trim(),
        sha: input.sha,
        branch: input.branch,
      },
    }
  )
}

/** 重命名/移动远端文件（校验目标不存在与源内容完整后再执行，防止 >1MB 空内容覆盖） */
export async function renameRepoFile(
  fullName: string,
  input: {
    oldPath: string
    newPath: string
    branch: string
    oldSha: string
    message: string
  }
): Promise<void> {
  if (!input.oldPath || !input.newPath || input.oldPath === input.newPath) {
    throw new Error("新路径无效或与原路径相同")
  }
  // 1. 确认目标路径不存在，防止误覆盖已有文件
  const checkAccount = guardAccount()
  let targetExists = false
  try {
    await readContents(fullName, input.branch, input.newPath)
    targetExists = true
  } catch (e: any) {
    if (e?.status !== 404) throw e
  }
  if (targetExists) {
    throw new Error(`目标路径「${input.newPath}」已存在，未执行覆盖`)
  }

  // 2. 读取源文件并严格校验完整性（>1MB 文件 Contents API 返回空串，改走 Git Blobs API）
  checkAccount()
  const source = await readContents(fullName, input.branch, input.oldPath)
  if (!source || source.type !== "file") {
    throw new Error("原路径不是普通文件，无法重命名")
  }
  if (!source.sha || (input.oldSha && source.sha !== input.oldSha)) {
    throw new Error("源文件已更新或版本未知，请刷新核对后重命名")
  }
  const expectedSize = Number(source.size || 0)
  if (expectedSize > 20 * 1024 * 1024) {
    throw new Error("文件超过 20 MB，不支持通过 REST API 在线重命名")
  }
  let base64 =
    source.encoding === "base64" && typeof source.content === "string"
      ? source.content.replace(/\s/g, "")
      : ""
  if (!base64 && expectedSize > 0 && typeof source.sha === "string" && source.sha) {
    checkAccount()
    const blob = await ghFetch(
      `/repos/${encodeRepo(fullName)}/git/blobs/${encodeURIComponent(source.sha)}`
    )
    if (blob?.encoding === "base64" && typeof blob.content === "string") {
      base64 = blob.content.replace(/\s/g, "")
    }
  }
  const decoded = expectedSize > 0 && base64 ? Data.fromBase64String(base64) : null
  if (expectedSize > 0 && (!base64 || !decoded || decoded.size !== expectedSize)) {
    throw new Error("无法完整读取原文件内容，已中止重命名以保护原文件")
  }

  checkAccount()
  const newSha = await uploadRepoBinaryFile(fullName, {
    path: input.newPath,
    branch: input.branch,
    base64Content: base64,
    message: input.message.trim(),
  }).catch((e: any) => {
    throw new Error(`目标「${input.newPath}」创建未确认，未删除原文件，请核对后再试：${e?.message || e}`)
  })
  if (!newSha) {
    throw new Error("目标文件创建未返回有效 SHA，已中止删除原文件")
  }
  try { checkAccount() } catch {
    throw new Error(`已创建「${input.newPath}」，账号已变化，未删除原文件`)
  }
  await deleteRepoFile(fullName, {
    path: input.oldPath,
    branch: input.branch,
    sha: source.sha,
    message: input.message.trim(),
  }).catch((e: any) => {
    throw new Error(`已创建「${input.newPath}」，「${input.oldPath}」删除未确认。请刷新核对两个路径，不要重复移动：${e?.message || e}`)
  })
}

/** 读取远端图片为 data URL（>1MB 时自动回退 Git Blobs API，兼容私有仓库与 SVG/大图预览） */
export async function loadRepoImageDataUrl(
  fullName: string,
  branch: string,
  path: string
): Promise<string> {
  const data = await readContents(fullName, branch, path)
  if (!data || typeof data !== "object") {
    throw new Error("无法读取远端图片信息")
  }
  const ext = path.split(".").pop()?.toLowerCase() || "png"
  const mime =
    ext === "jpg" || ext === "jpeg"
      ? "image/jpeg"
      : ext === "gif"
        ? "image/gif"
        : ext === "webp"
          ? "image/webp"
          : ext === "svg"
            ? "image/svg+xml"
            : ext === "bmp"
              ? "image/bmp"
              : ext === "ico"
                ? "image/x-icon"
                : ext === "heic"
                  ? "image/heic"
                  : ext === "heif"
                    ? "image/heif"
                    : ext === "tif" || ext === "tiff"
                      ? "image/tiff"
                      : ext === "avif"
                        ? "image/avif"
                        : "image/png"

  const imageSize = Number(data.size || 0)
  const MAX_INLINE_IMAGE_BYTES = 15 * 1024 * 1024
  if (imageSize > MAX_INLINE_IMAGE_BYTES) {
    if (typeof data.download_url === "string" && /^https?:\/\//i.test(data.download_url)) {
      return data.download_url
    }
    throw new Error("图片体积超过 15 MB，无法在内存中内联预览")
  }
  let base64 = typeof data.content === "string" ? data.content.replace(/\s/g, "") : ""
  // GitHub Contents API 对超过 1MB 的文件返回空 content，改走 Git Blobs API（支持私有仓且上限 100MB）
  if (!base64 && typeof data.sha === "string" && data.sha) {
    const blob = await ghFetch(
      `/repos/${encodeRepo(fullName)}/git/blobs/${encodeURIComponent(data.sha)}`,
      { requireToken: false }
    )
    if (blob && typeof blob.content === "string") {
      base64 = blob.content.replace(/\s/g, "")
    }
  }
  if (base64) {
    return `data:${mime};base64,${base64}`
  }
  if (typeof data.download_url === "string" && /^https?:\/\//i.test(data.download_url)) {
    return data.download_url
  }
  throw new Error("图片内容为空或无法通过 API 读取")
}

/** 列出远端分支详情（含最新提交 SHA 与保护标记） */
export async function listRepoBranchDetails(
  fullName: string
): Promise<GitHubBranch[]> {
  const branches: GitHubBranch[] = []
  for (let page = 1; page <= MAX_AUTO_PAGINATION_PAGES; page++) {
    const data = await ghFetch(
      `/repos/${encodeRepo(fullName)}/branches?per_page=100&page=${page}`,
      { requireToken: false }
    )
    if (!Array.isArray(data)) throw new Error("分支响应格式无效")
    branches.push(
      ...data.map((item: any) => ({
        name: String(item.name || ""),
        sha: String(item.commit?.sha || ""),
        protected: !!item.protected,
      }))
    )
    if (data.length < 100) break
  }
  return branches
}

function mapCommitSummary(item: any): GitHubCommitSummary {
  return {
    sha: String(item.sha || ""),
    message: String(item.commit?.message || ""),
    authorName: String(
      item.commit?.author?.name || item.author?.login || "unknown"
    ),
    authorEmail: String(item.commit?.author?.email || ""),
    authorLogin: item.author?.login ? String(item.author.login) : undefined,
    authorAvatarUrl: item.author?.avatar_url
      ? String(item.author.avatar_url)
      : undefined,
    date: String(
      item.commit?.author?.date || item.commit?.committer?.date || ""
    ),
    htmlUrl: String(item.html_url || ""),
    parents: Array.isArray(item.parents)
      ? item.parents.map((p: any) => String(p.sha || "")).filter(Boolean)
      : [],
  }
}

function mapCommitFile(item: any): GitHubCommitFile {
  return {
    filename: String(item.filename || ""),
    previousFilename: item.previous_filename
      ? String(item.previous_filename)
      : undefined,
    status: (item.status || "modified") as GitHubCommitFile["status"],
    additions: Number(item.additions || 0),
    deletions: Number(item.deletions || 0),
    changes: Number(item.changes || 0),
    patch: typeof item.patch === "string" ? item.patch : undefined,
    rawUrl: item.raw_url ? String(item.raw_url) : undefined,
    blobUrl: item.blob_url ? String(item.blob_url) : undefined,
  }
}

/** 分页拉取远端提交历史 */
export async function listRepoCommits(
  fullName: string,
  options: { sha?: string; path?: string; author?: string; page?: number; perPage?: number } = {}
): Promise<{ commits: GitHubCommitSummary[]; hasMore: boolean }> {
  const page = options.page ?? 1
  const perPage = options.perPage ?? 30
  const params = [`per_page=${perPage}`, `page=${page}`]
  if (options.sha) params.push(`sha=${encodeURIComponent(options.sha)}`)
  if (options.path) params.push(`path=${encodeURIComponent(options.path)}`)
  if (options.author && options.author.trim()) {
    params.push(`author=${encodeURIComponent(options.author.trim())}`)
  }
  try {
    const { data, link } = await ghFetchWithLink(
      `/repos/${encodeRepo(fullName)}/commits?${params.join("&")}`,
      { requireToken: false }
    )
    if (!Array.isArray(data)) return { commits: [], hasMore: false }
    return {
      commits: data.map(mapCommitSummary),
      hasMore: hasMoreFromLink(link, data.length, perPage),
    }
  } catch (e: any) {
    if (e?.status === 409) return { commits: [], hasMore: false }
    throw e
  }
}

/** 精准查询指定分支 / 文件路径 / 作者筛选下的真实提交总数（轻量 per_page=1 + Link rel="last"） */
export async function getRepoCommitsCount(
  fullName: string,
  options: { sha?: string; path?: string; author?: string } = {}
): Promise<number | null> {
  const params = ["per_page=1"]
  if (options.sha) params.push(`sha=${encodeURIComponent(options.sha)}`)
  if (options.path) params.push(`path=${encodeURIComponent(options.path)}`)
  if (options.author && options.author.trim()) {
    params.push(`author=${encodeURIComponent(options.author.trim())}`)
  }
  try {
    const { data, link } = await ghFetchWithLink(
      `/repos/${encodeRepo(fullName)}/commits?${params.join("&")}`,
      { requireToken: false }
    )
    if (!Array.isArray(data)) return null
    const lastPage = parseLastPageFromLink(link)
    return lastPage !== null ? lastPage : data.length
  } catch (e: any) {
    if (e?.status === 409) return 0
    return null
  }
}

/** 读取单次远端提交详情及逐文件 Diff */
export async function getRepoCommit(
  fullName: string,
  sha: string
): Promise<GitHubCommitDetail> {
  const { first: data, rows } = await collectPages(`/repos/${encodeRepo(fullName)}/commits/${encodeGitRefPath(sha)}`, "files", false, 30)
  const base = mapCommitSummary(data)
  return {
    ...base,
    stats: {
      total: Number(data.stats?.total || 0),
      additions: Number(data.stats?.additions || 0),
      deletions: Number(data.stats?.deletions || 0),
    },
    files: rows.map(mapCommitFile),
  }
}

/** 发表 Issue / PR 评论 */
export async function addIssueComment(
  fullName: string,
  number: number,
  body: string
): Promise<GitHubComment> {
  const trimmed = body.trim()
  if (!trimmed) throw new Error("评论内容不能为空")
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${number}/comments`,
    { method: "POST", body: { body: trimmed } }
  )
  return mapComment(data)
}

/** 关闭或重新打开 Issue / PR */
export async function updateIssueState(
  fullName: string,
  number: number,
  state: "open" | "closed"
): Promise<GitHubIssueItem> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${number}`,
    { method: "PATCH", body: { state } }
  )
  return mapIssue(data)
}

/** 拉取 PR 改动文件列表（GitHub 最多返回 3000 个文件） */
export async function listPullFiles(
  fullName: string,
  number: number
): Promise<GitHubCommitFile[]> {
  const { rows } = await collectPages(`/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/files`, undefined, false, 30)
  return rows.map(mapCommitFile)
}

/** 合并 Pull Request */
export async function mergePullRequest(
  fullName: string,
  number: number,
  mergeMethod: "merge" | "squash" | "rebase",
  expectedHead: string,
  commitTitle?: string
): Promise<{ sha: string; merged: boolean; message: string }> {
  if (!expectedHead) throw new Error("请先刷新 PR 并核对提交版本")
  const body: Record<string, unknown> = { merge_method: mergeMethod, sha: expectedHead }
  if (commitTitle?.trim()) body.commit_title = commitTitle.trim()
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/pulls/${number}/merge`,
    { method: "PUT", body }
  )
  return {
    sha: String(data?.sha || ""),
    merged: !!data?.merged,
    message: String(data?.message || (data?.merged ? "已合并" : "GitHub 未确认合并")),
  }
}

function mapRelease(item: any): GitHubRelease {
  return {
    id: Number(item.id || 0),
    tagName: String(item.tag_name || ""),
    name: String(item.name || item.tag_name || ""),
    body: String(item.body || ""),
    draft: !!item.draft,
    prerelease: !!item.prerelease,
    publishedAt: String(item.published_at || item.created_at || ""),
    createdAt: String(item.created_at || ""),
    htmlUrl: String(item.html_url || ""),
    author: mapActor(item.author),
    assets: Array.isArray(item.assets)
      ? item.assets.map(
          (a: any): GitHubReleaseAsset => ({
            id: Number(a.id || 0),
            name: String(a.name || ""),
            size: Number(a.size || 0),
            downloadCount: Number(a.download_count || 0),
            contentType: String(a.content_type || ""),
            browserDownloadUrl: String(a.browser_download_url || ""),
          })
        )
      : [],
  }
}

/** 仓库首页各模块摘要（提交数/最新提交、开放 Issues/PR 数、最新 Actions 运行、Releases 数与最新版） */
export interface RepoHomeSummary {
  commitsCount: number | null
  latestCommit: { sha: string; message: string; date: string; authorName: string } | null
  openPullsCount: number | null
  openIssuesCount: number | null
  actionsTotalCount: number | null
  latestActionRun: ActionRun | null
  releasesCount: number | null
  latestRelease: GitHubRelease | null
}

/** 仅查询指定分支的提交总数与最新一条提交 */
export async function getBranchCommitStats(
  fullName: string,
  branch?: string
): Promise<{ commitsCount: number | null; latestCommit: RepoHomeSummary["latestCommit"] }> {
  const qs = branch ? `?sha=${encodeURIComponent(branch)}&per_page=1` : "?per_page=1"
  try {
    const { data, link } = await ghFetchWithLink(`/repos/${encodeRepo(fullName)}/commits${qs}`, {
      requireToken: false,
    })
    if (!Array.isArray(data)) return { commitsCount: null, latestCommit: null }
    const lastPage = parseLastPageFromLink(link)
    const count = lastPage !== null ? lastPage : data.length
    const first = data[0]
    const latestCommit = first
      ? {
          sha: String(first.sha || ""),
          message: String(first.commit?.message || ""),
          date: String(first.commit?.author?.date || first.commit?.committer?.date || ""),
          authorName: String(first.author?.login || first.commit?.author?.name || ""),
        }
      : null
    return { commitsCount: count, latestCommit }
  } catch (e: any) {
    if (e?.status === 409) return { commitsCount: 0, latestCommit: null }
    return { commitsCount: null, latestCommit: null }
  }
}

/** 并发拉取仓库首页 4 个轻量摘要（均为 per_page=1） */
export async function getRepoHomeSummary(
  fullName: string,
  branch?: string,
  repoOpenIssuesAndPrs?: number
): Promise<RepoHomeSummary> {
  const encoded = encodeRepo(fullName)
  const [commitsRes, pullsRes, actionsRes, releasesRes] = await Promise.allSettled([
    getBranchCommitStats(fullName, branch),
    ghFetchWithLink(`/repos/${encoded}/pulls?state=open&per_page=1`, { requireToken: false }),
    ghFetch(`/repos/${encoded}/actions/runs?per_page=1`, { requireToken: false }),
    ghFetchWithLink(`/repos/${encoded}/releases?per_page=1`, { requireToken: false }),
  ])

  let commitsCount: number | null = null
  let latestCommit: RepoHomeSummary["latestCommit"] = null
  if (commitsRes.status === "fulfilled") {
    commitsCount = commitsRes.value.commitsCount
    latestCommit = commitsRes.value.latestCommit
  }

  let openPullsCount: number | null = null
  if (pullsRes.status === "fulfilled" && Array.isArray(pullsRes.value.data)) {
    const lastPage = parseLastPageFromLink(pullsRes.value.link)
    openPullsCount = lastPage !== null ? lastPage : pullsRes.value.data.length
  }

  const openIssuesCount = typeof repoOpenIssuesAndPrs === "number" && openPullsCount !== null
    ? Math.max(0, repoOpenIssuesAndPrs - openPullsCount)
    : null

  let actionsTotalCount: number | null = null
  let latestActionRun: ActionRun | null = null
  if (actionsRes.status === "fulfilled" && actionsRes.value && typeof actionsRes.value === "object") {
    actionsTotalCount = Number(actionsRes.value.total_count ?? 0)
    const runs = Array.isArray(actionsRes.value.workflow_runs) ? actionsRes.value.workflow_runs : []
    if (runs[0]) latestActionRun = mapRun(runs[0])
  }

  let releasesCount: number | null = null
  let latestRelease: GitHubRelease | null = null
  if (releasesRes.status === "fulfilled" && Array.isArray(releasesRes.value.data)) {
    const lastPage = parseLastPageFromLink(releasesRes.value.link)
    releasesCount = lastPage !== null ? lastPage : releasesRes.value.data.length
    if (releasesRes.value.data[0]) latestRelease = mapRelease(releasesRes.value.data[0])
  }

  return {
    commitsCount,
    latestCommit,
    openPullsCount,
    openIssuesCount,
    actionsTotalCount,
    latestActionRun,
    releasesCount,
    latestRelease,
  }
}

/** 拉取仓库 Releases 列表 */
export async function listRepoReleases(
  fullName: string,
  page = 1,
  perPage = 30
): Promise<{ releases: GitHubRelease[]; hasMore: boolean }> {
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/releases?per_page=${perPage}&page=${page}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { releases: [], hasMore: false }
  const releases: GitHubRelease[] = data.map(mapRelease)
  return { releases, hasMore: hasMoreFromLink(link, data.length, perPage) }
}

// ===== GitHub Gists API =====

function mapGist(data: any): GitHubGist {
  const filesObj = data.files && typeof data.files === "object" ? data.files : {}
  const files: GitHubGistFile[] = Object.values(filesObj)
    .filter((f: any) => f && typeof f === "object")
    .map((f: any) => ({
      filename: String(f.filename || ""),
      type: String(f.type || "text/plain"),
      language: f.language ? String(f.language) : null,
      rawUrl: String(f.raw_url || ""),
      size: Number(f.size || 0),
      truncated: !!f.truncated,
      content: typeof f.content === "string" ? f.content : undefined,
    }))
    .sort((a, b) => a.filename.localeCompare(b.filename))
  const forkOfRaw = data.fork_of && typeof data.fork_of === "object" ? data.fork_of : null
  const historyList = Array.isArray(data.history) ? data.history : null
  const forksList = Array.isArray(data.forks) ? data.forks : null
  return {
    id: String(data.id || ""),
    description: String(data.description || ""),
    public: !!data.public,
    htmlUrl: String(data.html_url || ""),
    gitPullUrl: data.git_pull_url ? String(data.git_pull_url) : undefined,
    gitPushUrl: data.git_push_url ? String(data.git_push_url) : undefined,
    createdAt: String(data.created_at || ""),
    updatedAt: String(data.updated_at || data.created_at || ""),
    comments: Number(data.comments || 0),
    owner: mapActor(data.owner),
    files,
    forkOf: forkOfRaw?.id
      ? {
          id: String(forkOfRaw.id),
          ownerLogin: String(forkOfRaw.owner?.login || ""),
          description: String(forkOfRaw.description || ""),
          htmlUrl: String(forkOfRaw.html_url || `https://gist.github.com/${forkOfRaw.id}`),
        }
      : null,
    forksCount: forksList ? forksList.length : undefined,
    historyCount: historyList ? historyList.length : undefined,
    latestVersion: historyList?.[0]?.version ? String(historyList[0].version) : undefined,
  }
}

/** 分页拉取当前账号的 Gist 列表（含公开与私密） */
export async function listMyGists(
  page = 1,
  perPage = 30
): Promise<{ gists: GitHubGist[]; hasMore: boolean }> {
  const { data, link } = await ghFetchWithLink(`/gists?per_page=${perPage}&page=${page}`)
  if (!Array.isArray(data)) return { gists: [], hasMore: false }
  return {
    gists: data.map(mapGist),
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** 分页发现全网最新公开 Gist（对应 gist.github.com/discover） */
export async function listPublicGists(
  page = 1,
  perPage = 30
): Promise<{ gists: GitHubGist[]; hasMore: boolean }> {
  const { data, link } = await ghFetchWithLink(`/gists/public?per_page=${perPage}&page=${page}`, {
    requireToken: false,
  })
  if (!Array.isArray(data)) return { gists: [], hasMore: false }
  return {
    gists: data.map(mapGist),
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** 分页拉取指定用户的公开 Gist 列表 */
export async function listUserGists(
  username: string,
  page = 1,
  perPage = 30
): Promise<{ gists: GitHubGist[]; hasMore: boolean }> {
  const clean = username.trim()
  if (!clean) throw new Error("用户名不能为空")
  const { data, link } = await ghFetchWithLink(
    `/users/${encodeSafeLogin(clean)}/gists?per_page=${perPage}&page=${page}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { gists: [], hasMore: false }
  return {
    gists: data.map(mapGist),
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** 读取单个 Gist 详情（含全部文件正文） */
export async function getGist(gistId: string): Promise<GitHubGist> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const data = await ghFetch(`/gists/${encodeURIComponent(id)}`, { requireToken: false })
  return mapGist(data)
}

/** 创建新 Gist */
export async function createGist(input: {
  description?: string
  public: boolean
  files: Record<string, { content: string }>
}): Promise<GitHubGist> {
  const entries = Object.entries(input.files).filter(([k]) => k.trim())
  if (entries.length === 0) throw new Error("请至少提供一个文件名与内容")
  const normalized: Record<string, { content: string }> = {}
  for (const [name, val] of entries) {
    if (!val.content) throw new Error(`文件「${name}」内容不能为空（GitHub Gist 不允许空文件）`)
    normalized[name.trim()] = { content: val.content }
  }
  const data = await ghFetch("/gists", {
    method: "POST",
    body: {
      description: (input.description || "").trim(),
      public: input.public,
      files: normalized,
    },
  })
  return mapGist(data)
}

/** 更新 Gist（修改描述、编辑/新增/重命名/删除文件；传 null 删除指定文件） */
export async function updateGist(
  gistId: string,
  input: {
    description?: string
    files?: Record<string, { content?: string; filename?: string } | null>
  }
): Promise<GitHubGist> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const body: Record<string, unknown> = {}
  if (input.description !== undefined) body.description = input.description.trim()
  if (input.files) body.files = input.files
  const data = await ghFetch(`/gists/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body,
  })
  return mapGist(data)
}

/** 删除 Gist（不可恢复） */
export async function deleteGist(gistId: string): Promise<void> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  await ghFetch(`/gists/${encodeURIComponent(id)}`, { method: "DELETE" })
}

/** 拉取当前账号点过星标的 Gist 列表 */
export async function listStarredGists(
  page = 1,
  perPage = 30
): Promise<{ gists: GitHubGist[]; hasMore: boolean }> {
  const { data, link } = await ghFetchWithLink(`/gists/starred?per_page=${perPage}&page=${page}`)
  if (!Array.isArray(data)) return { gists: [], hasMore: false }
  return { gists: data.map(mapGist), hasMore: hasMoreFromLink(link, data.length, perPage) }
}

/** 查询当前账号是否已为目标 Gist 点星标 */
export async function isGistStarred(gistId: string): Promise<boolean> {
  if (!getToken()) return false
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return false
  try {
    await ghFetch(`/gists/${encodeURIComponent(id)}/star`)
    return true
  } catch (e: any) {
    if (e?.status === 404) return false
    throw e
  }
}

/** 为 Gist 点星标 */
export async function starGist(gistId: string): Promise<void> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  await ghFetch(`/gists/${encodeURIComponent(id)}/star`, { method: "PUT" })
}

/** 取消 Gist 星标 */
export async function unstarGist(gistId: string): Promise<void> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  await ghFetch(`/gists/${encodeURIComponent(id)}/star`, { method: "DELETE" })
}

function mapGistComment(data: any): GitHubGistComment {
  return {
    id: Number(data?.id || 0),
    body: String(data?.body || ""),
    createdAt: String(data?.created_at || ""),
    updatedAt: String(data?.updated_at || data?.created_at || ""),
    authorAssociation: String(data?.author_association || ""),
    user: mapActor(data?.user),
  }
}

/** 分页拉取 Gist 评论列表 */
export async function listGistComments(
  gistId: string,
  page = 1,
  perPage = 30
): Promise<{ comments: GitHubGistComment[]; hasMore: boolean }> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const { data, link } = await ghFetchWithLink(
    `/gists/${encodeURIComponent(id)}/comments?per_page=${perPage}&page=${page}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { comments: [], hasMore: false }
  return {
    comments: data.map(mapGistComment),
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** 发表 Gist 评论 */
export async function createGistComment(gistId: string, body: string): Promise<GitHubGistComment> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const trimmed = body.trim()
  if (!trimmed) throw new Error("评论内容不能为空")
  const data = await ghFetch(`/gists/${encodeURIComponent(id)}/comments`, {
    method: "POST",
    body: { body: trimmed },
  })
  return mapGistComment(data)
}

/** 编辑自己的 Gist 评论 */
export async function updateGistComment(
  gistId: string,
  commentId: number,
  body: string
): Promise<GitHubGistComment> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const trimmed = body.trim()
  if (!trimmed) throw new Error("评论内容不能为空")
  const data = await ghFetch(`/gists/${encodeURIComponent(id)}/comments/${commentId}`, {
    method: "PATCH",
    body: { body: trimmed },
  })
  return mapGistComment(data)
}

/** 删除 Gist 评论 */
export async function deleteGistComment(gistId: string, commentId: number): Promise<void> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  await ghFetch(`/gists/${encodeURIComponent(id)}/comments/${commentId}`, { method: "DELETE" })
}

/** 分页拉取 Gist 修订历史（Revisions） */
export async function listGistCommits(
  gistId: string,
  page = 1,
  perPage = 30
): Promise<{ revisions: GitHubGistRevision[]; hasMore: boolean }> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const { data, link } = await ghFetchWithLink(
    `/gists/${encodeURIComponent(id)}/commits?per_page=${perPage}&page=${page}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { revisions: [], hasMore: false }
  const revisions: GitHubGistRevision[] = data.map((item: any) => ({
    version: String(item?.version || ""),
    committedAt: String(item?.committed_at || ""),
    url: String(item?.url || ""),
    user: mapActor(item?.user),
    changeStatus: {
      total: Number(item?.change_status?.total || 0),
      additions: Number(item?.change_status?.additions || 0),
      deletions: Number(item?.change_status?.deletions || 0),
    },
  }))
  return {
    revisions,
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** 读取 Gist 某个历史修订版本的完整文件快照 */
export async function getGistRevision(gistId: string, sha: string): Promise<GitHubGist> {
  const id = gistId.trim()
  const rev = sha.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  if (!/^[a-fA-F0-9]{4,64}$/.test(rev)) throw new Error("修订版本号无效")
  const data = await ghFetch(`/gists/${encodeURIComponent(id)}/${encodeURIComponent(rev)}`, {
    requireToken: false,
  })
  return mapGist(data)
}

/** 分页拉取 Gist 的 Forks 列表 */
export async function listGistForks(
  gistId: string,
  page = 1,
  perPage = 30
): Promise<{ forks: GitHubGistFork[]; hasMore: boolean }> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const { data, link } = await ghFetchWithLink(
    `/gists/${encodeURIComponent(id)}/forks?per_page=${perPage}&page=${page}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { forks: [], hasMore: false }
  const forks: GitHubGistFork[] = data.map((item: any) => ({
    id: String(item?.id || ""),
    htmlUrl: String(item?.html_url || `https://gist.github.com/${item?.id || ""}`),
    createdAt: String(item?.created_at || ""),
    updatedAt: String(item?.updated_at || item?.created_at || ""),
    user: mapActor(item?.owner || item?.user),
  }))
  return {
    forks,
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** Fork 他人的 Gist 到当前账号 */
export async function forkGist(gistId: string): Promise<GitHubGist> {
  const id = gistId.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Gist ID 无效")
  const data = await ghFetch(`/gists/${encodeURIComponent(id)}/forks`, { method: "POST" })
  return mapGist(data)
}

/** 读取被 GitHub 截断的 Gist Raw 全文（限制 1.5 MiB 防内存过大） */
export async function fetchGistRawContent(rawUrl: string): Promise<string> {
  const url = rawUrl.trim()
  if (!/^https:\/\/gist\.githubusercontent\.com\//i.test(url)) {
    throw new Error("无效的 Gist Raw 地址")
  }
  const res = await fetch(url, {
    headers: { Accept: "text/plain, */*" },
    timeout: 20,
    debugLabel: "scriptgit gist raw content",
  })
  if (!res.ok) throw new Error(`拉取 Raw 内容失败（HTTP ${res.status}）`)
  const len = Number(readResponseHeader(res, "content-length") || 0)
  if (len > 1.5 * 1024 * 1024) {
    throw new Error("文件超过 1.5 MB，建议复制 Raw 链接在浏览器查看")
  }
  const text = await res.text()
  if (text.length > 1.5 * 1024 * 1024) {
    throw new Error("文件超过 1.5 MB，建议复制 Raw 链接在浏览器查看")
  }
  return text
}

/** 生成网页版 Gist Embed 嵌入脚本代码 */
export function getGistEmbedCode(gistId: string, ownerLogin?: string): string {
  const id = gistId.trim()
  const owner = (ownerLogin || "").trim()
  const src = owner
    ? `https://gist.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(id)}.js`
    : `https://gist.github.com/${encodeURIComponent(id)}.js`
  return `<script src="${src}"></script>`
}

/** 生成网页版 Gist ZIP 归档下载地址 */
export function getGistZipDownloadUrl(gistId: string, ownerLogin?: string, sha?: string): string {
  const id = gistId.trim()
  const owner = (ownerLogin || "").trim()
  const rev = (sha || "").trim()
  if (owner && rev) {
    return `https://gist.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(id)}/archive/${encodeURIComponent(rev)}.zip`
  }
  return `https://gist.github.com/${encodeURIComponent(id)}/download`
}

// ===== GitHub Notifications（消息通知 / 收件箱）API =====

function mapNotification(data: any): GitHubNotification {
  const repo = data.repository || {}
  const subj = data.subject || {}
  const fullName = String(repo.full_name || "")
  return {
    id: String(data.id || ""),
    unread: !!data.unread,
    reason: String(data.reason || ""),
    updatedAt: String(data.updated_at || ""),
    lastReadAt: data.last_read_at ? String(data.last_read_at) : null,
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
      private: !!repo.private,
    },
  }
}

export type NotificationRouteTarget =
  | { kind: "issue_or_pr"; fullName: string; number: number; isPullRequest: boolean }
  | { kind: "commit"; fullName: string; sha: string }
  | { kind: "release"; fullName: string }
  | { kind: "actions"; fullName: string }
  | { kind: "repo"; fullName: string }

/** 将通知的 subject.url + subject.type 解析为应用内跳转目标 */
export function parseNotificationTarget(n: GitHubNotification): NotificationRouteTarget {
  const fullName = n.repository.fullName
  const url = n.subject.url || ""
  const type = n.subject.type

  const issueOrPr = url.match(/\/repos\/([^/]+\/[^/]+)\/(issues|pulls)\/(\d+)$/i)
  if (issueOrPr) {
    return {
      kind: "issue_or_pr",
      fullName: issueOrPr[1] || fullName,
      number: Number(issueOrPr[3]),
      isPullRequest: issueOrPr[2].toLowerCase() === "pulls" || type === "PullRequest",
    }
  }
  const commitMatch = url.match(/\/repos\/([^/]+\/[^/]+)\/commits\/([0-9a-f]{7,40})$/i)
  if (commitMatch) {
    return { kind: "commit", fullName: commitMatch[1] || fullName, sha: commitMatch[2] }
  }
  if (type === "Release" || /\/releases\//i.test(url)) {
    return { kind: "release", fullName }
  }
  if (type === "CheckSuite") {
    return { kind: "actions", fullName }
  }
  return { kind: "repo", fullName }
}

/** 拉取 GitHub 消息通知（收件箱）列表 */
export async function listNotifications(options?: {
  all?: boolean
  participating?: boolean
  page?: number
  perPage?: number
}): Promise<{ notifications: GitHubNotification[]; hasMore: boolean }> {
  const all = options?.all !== false
  const participating = !!options?.participating
  const page = Math.max(1, Math.floor(options?.page ?? 1))
  const perPage = Math.min(50, Math.max(1, Math.floor(options?.perPage ?? 50)))
  const qs = `all=${all ? "true" : "false"}&participating=${participating ? "true" : "false"}&per_page=${perPage}&page=${page}`
  const { data, link } = await ghFetchWithLink(`/notifications?${qs}`)
  if (!Array.isArray(data)) return { notifications: [], hasMore: false }
  return {
    notifications: data.map(mapNotification),
    hasMore: hasMoreFromLink(link, data.length, perPage),
  }
}

/** 标记单条通知为已读 */
export async function markNotificationRead(threadId: string): Promise<void> {
  await ghFetch(`/notifications/threads/${encodeSafeThreadId(threadId)}`, {
    method: "PATCH",
  })
}

/** 将单条通知标为完成（从收件箱移除） */
export async function markNotificationDone(threadId: string): Promise<void> {
  await ghFetch(`/notifications/threads/${encodeSafeThreadId(threadId)}`, {
    method: "DELETE",
  })
}

/** 将全部通知标记为已读 */
export async function markAllNotificationsRead(): Promise<void> {
  await ghFetch(`/notifications`, {
    method: "PUT",
    body: {
      last_read_at: new Date().toISOString(),
      read: true,
    },
  })
}

function singleLinePreview(raw: string): string {
  return String(raw || "").replace(/\s+/g, " ").trim()
}

function summarizeGraphQLSubject(node: any, number: number): NotificationActivity | null {
  if (!node || typeof node !== "object") return null
  const typeName = String(node.__typename || "")
  const lastComment = Array.isArray(node.comments?.nodes) ? node.comments.nodes[0] : null
  const lastClosed = Array.isArray(node.timelineItems?.nodes) ? node.timelineItems.nodes[0] : null
  const commentsCount = Number(node.comments?.totalCount ?? 0)
  const commentTs = lastComment?.createdAt ? Date.parse(String(lastComment.createdAt)) || 0 : 0
  const mergedTs = node.mergedAt ? Date.parse(String(node.mergedAt)) || 0 : 0
  const closedTs = lastClosed?.createdAt
    ? Date.parse(String(lastClosed.createdAt)) || 0
    : node.closedAt
      ? Date.parse(String(node.closedAt)) || 0
      : 0

  if (typeName === "PullRequest") {
    const state: NotificationActivity["state"] =
      node.merged || node.state === "MERGED"
        ? "merged"
        : node.state === "CLOSED"
          ? "closed"
          : "open"
    if (state === "merged" && mergedTs >= commentTs) {
      const base = String(node.baseRefName || "").trim()
      return {
        state,
        actorAvatarUrl: String(node.mergedBy?.avatarUrl || lastClosed?.actor?.avatarUrl || node.author?.avatarUrl || ""),
        summaryText: base ? `Merged #${number} into ${base}.` : `Merged #${number}.`,
        commentsCount,
      }
    }
    if (state === "closed" && closedTs >= commentTs) {
      return {
        state,
        actorAvatarUrl: String(lastClosed?.actor?.avatarUrl || node.author?.avatarUrl || ""),
        summaryText: `Closed #${number}.`,
        commentsCount,
      }
    }
    if (lastComment && singleLinePreview(lastComment.bodyText)) {
      return {
        state,
        actorAvatarUrl: String(lastComment.author?.avatarUrl || node.author?.avatarUrl || ""),
        summaryText: singleLinePreview(lastComment.bodyText),
        commentsCount,
      }
    }
    return {
      state,
      actorAvatarUrl: String(node.author?.avatarUrl || ""),
      summaryText: `Opened #${number}.`,
      commentsCount,
    }
  }

  if (typeName === "Issue") {
    const isNotPlanned = String(node.stateReason || "").toUpperCase() === "NOT_PLANNED"
    const state: NotificationActivity["state"] =
      node.state === "CLOSED" ? (isNotPlanned ? "closed_not_planned" : "closed") : "open"
    if (node.state === "CLOSED" && closedTs >= commentTs) {
      return {
        state,
        actorAvatarUrl: String(lastClosed?.actor?.avatarUrl || node.author?.avatarUrl || ""),
        summaryText: isNotPlanned
          ? `Closed #${number} as not planned.`
          : `Closed #${number} as completed.`,
        commentsCount,
      }
    }
    if (lastComment && singleLinePreview(lastComment.bodyText)) {
      return {
        state,
        actorAvatarUrl: String(lastComment.author?.avatarUrl || node.author?.avatarUrl || ""),
        summaryText: singleLinePreview(lastComment.bodyText),
        commentsCount,
      }
    }
    return {
      state,
      actorAvatarUrl: String(node.author?.avatarUrl || ""),
      summaryText: `Opened #${number}.`,
      commentsCount,
    }
  }

  return null
}

/**
 * 批量通过单次 GitHub GraphQL 查询拉取通知列表中 Issue/PR 的真实状态、
 * 最新动作执行者头像及动态文案（如 "Closed #404 as completed." / "Merged #22 into main." / 最新评论摘要）。
 */
export async function fetchNotificationActivities(
  notifications: GitHubNotification[],
  maxItems = 30
): Promise<Record<string, NotificationActivity>> {
  syncTokenBoundCaches()
  const result: Record<string, NotificationActivity> = {}
  const toQuery: Array<{
    id: string
    cacheKey: string
    owner: string
    name: string
    number: number
  }> = []

  for (const n of notifications.slice(0, maxItems)) {
    const cacheKey = `${n.id}:${n.updatedAt}`
    const cached = notificationActivityCache.get(cacheKey)
    if (cached) {
      result[n.id] = cached
      continue
    }
    const target = parseNotificationTarget(n)
    if (target.kind !== "issue_or_pr") continue
    const [owner, name] = target.fullName.split("/")
    if (!owner || !name || !Number.isFinite(target.number)) continue
    toQuery.push({ id: n.id, cacheKey, owner, name, number: target.number })
  }

  const reqToken = getToken()
  if (toQuery.length === 0 || !reqToken) return result
  const reqEpoch = cacheEpoch

  // 按 owner/name 分组，单次 GraphQL 批量查询
  const groups = new Map<string, { owner: string; name: string; entries: typeof toQuery }>()
  for (const item of toQuery) {
    const key = `${item.owner}/${item.name}`
    const g = groups.get(key)
    if (g) g.entries.push(item)
    else groups.set(key, { owner: item.owner, name: item.name, entries: [item] })
  }

  const repoEntries = Array.from(groups.values())
  const repoBlocks = repoEntries.map((g, rIdx) => {
    const safeOwner = JSON.stringify(g.owner)
    const safeName = JSON.stringify(g.name)
    const itemFields = g.entries
      .map(
        (e, iIdx) => `i${iIdx}: issueOrPullRequest(number: ${Math.floor(e.number)}) {
          __typename
          ... on Issue {
            state
            stateReason
            closedAt
            author { avatarUrl }
            comments(last: 1) { totalCount nodes { bodyText createdAt author { avatarUrl } } }
            timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) { nodes { ... on ClosedEvent { createdAt actor { avatarUrl } } } }
          }
          ... on PullRequest {
            state
            merged
            mergedAt
            closedAt
            baseRefName
            author { avatarUrl }
            mergedBy { avatarUrl }
            comments(last: 1) { totalCount nodes { bodyText createdAt author { avatarUrl } } }
            timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) { nodes { ... on ClosedEvent { createdAt actor { avatarUrl } } } }
          }
        }`
      )
      .join("\n")
    return `r${rIdx}: repository(owner: ${safeOwner}, name: ${safeName}) {\n${itemFields}\n}`
  })

  try {
    const resp = await githubFetch(GRAPHQL_URL, {
      method: "POST",
      body: { query: `query NotificationActivities {\n${repoBlocks.join("\n")}\n}` },
    })
    if (reqEpoch !== cacheEpoch || reqToken !== getToken()) {
      return {}
    }
    const data = resp?.data || {}
    repoEntries.forEach((g, rIdx) => {
      const repoData = data[`r${rIdx}`]
      if (!repoData) return
      g.entries.forEach((e, iIdx) => {
        const node = repoData[`i${iIdx}`]
        const summary = summarizeGraphQLSubject(node, e.number)
        if (summary) {
          setLruEntry(notificationActivityCache, e.cacheKey, summary, 300)
          result[e.id] = summary
        }
      })
    })
  } catch {
    // 摘要增强失败时静默回退到通知默认原因文案，不影响列表展示
  }

  return result
}

// ===== v2.25 增强能力：Sync Fork、仓内搜索、关注/订阅、标签/编辑/Reactions、发布 Release、Stargazers =====

/** 对比 Fork 仓库当前分支与上游默认分支的领先/落后状态 */
export async function compareForkWithUpstream(
  fullName: string,
  branch: string,
  parentFullName: string,
  parentBranch: string
): Promise<GitHubForkStatus> {
  const parentOwner = parentFullName.split("/")[0] || ""
  if (!parentOwner || !branch || !parentBranch) {
    return { aheadBy: 0, behindBy: 0, status: "identical" }
  }
  const base = `${encodeSafeLogin(parentOwner)}:${encodeGitRefPath(parentBranch)}`
  const head = encodeGitRefPath(branch)
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/compare/${base}...${head}`,
    { requireToken: false }
  )
  return {
    aheadBy: Math.max(0, Number(data?.ahead_by || 0)),
    behindBy: Math.max(0, Number(data?.behind_by || 0)),
    status: String(data?.status || "identical"),
  }
}

/** 将 Fork 仓库指定分支与上游同步（POST /repos/:owner/:repo/merge-upstream） */
export async function syncForkBranch(
  fullName: string,
  branch: string
): Promise<{ message: string; mergeType: string }> {
  const target = branch.trim()
  if (!target) throw new Error("请先选择要同步的分支")
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/merge-upstream`, {
    method: "POST",
    body: { branch: target },
  })
  return {
    message: String(data?.message || "已与上游同步"),
    mergeType: String(data?.merge_type || "fast-forward"),
  }
}

/** 递归获取仓库某分支的文件树（用于仓内按文件名快速定位） */
export async function listRepoTree(
  fullName: string,
  branch: string
): Promise<{ items: GitHubTreeItem[]; truncated: boolean }> {
  const cleanBranch = branch.trim()
  if (!cleanBranch) return { items: [], truncated: false }
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/git/trees/${encodeURIComponent(cleanBranch)}?recursive=1`,
    { requireToken: false }
  )
  const raw = Array.isArray(data?.tree) ? data.tree : []
  const items: GitHubTreeItem[] = raw
    .filter((t: any) => t && (t.type === "blob" || t.type === "tree") && t.path)
    .map((t: any) => ({
      path: String(t.path),
      type: t.type === "tree" ? ("tree" as const) : ("blob" as const),
      size: t.size != null ? Number(t.size) : undefined,
      sha: String(t.sha || ""),
    }))
  return { items, truncated: !!data?.truncated }
}

/** 在指定仓库内搜索代码片段（支持 text-match 片段提取） */
export async function searchRepoCode(
  fullName: string,
  query: string,
  page = 1,
  perPage = 25
): Promise<{ items: GitHubCodeSearchHit[]; total: number; hasMore: boolean }> {
  const q = query.trim()
  if (!q) return { items: [], total: 0, hasMore: false }
  const safePerPage = searchPageSize(perPage, 50)
  const maxPage = Math.max(1, Math.floor(1000 / safePerPage))
  const rawPage = Math.max(1, Math.floor(page))
  if (rawPage > maxPage) return { items: [], total: 0, hasMore: false }
  const safePage = rawPage
  const fullQ = `${q} repo:${fullName}`
  const data = await ghFetch(
    `/search/code?q=${encodeURIComponent(fullQ)}&per_page=${safePerPage}&page=${safePage}`,
    { accept: "application/vnd.github.text-match+json" }
  )
  const raw = Array.isArray(data?.items) ? data.items : []
  const total = Math.max(0, Number(data?.total_count || 0))
  const items: GitHubCodeSearchHit[] = raw
    .map((item: any) => ({
      name: String(item.name || ""),
      path: String(item.path || ""),
      sha: String(item.sha || ""),
      htmlUrl: String(item.html_url || ""),
      textMatches: Array.isArray(item.text_matches)
        ? item.text_matches
            .map((m: any) => String(m?.fragment || "").trim())
            .filter(Boolean)
        : [],
    }))
    .filter((i: GitHubCodeSearchHit) => i.path)
  return {
    items,
    total,
    hasMore: safePage < maxPage && safePage * safePerPage < Math.min(total, 1000) && raw.length >= safePerPage,
  }
}

/** 检查当前用户是否已关注目标用户 */
export async function isFollowingUser(login: string): Promise<boolean> {
  const clean = login.trim()
  if (!clean || !getToken()) return false
  try {
    await ghFetch(`/user/following/${encodeSafeLogin(clean)}`)
    return true
  } catch (e: any) {
    if (e?.status === 404) return false
    throw e
  }
}

/** 关注指定 GitHub 用户 */
export async function followUser(login: string): Promise<void> {
  const clean = login.trim()
  if (!clean) throw new Error("用户名不能为空")
  await ghFetch(`/user/following/${encodeSafeLogin(clean)}`, { method: "PUT" })
}

/** 取消关注指定 GitHub 用户 */
export async function unfollowUser(login: string): Promise<void> {
  const clean = login.trim()
  if (!clean) throw new Error("用户名不能为空")
  await ghFetch(`/user/following/${encodeSafeLogin(clean)}`, { method: "DELETE" })
}

/** 读取当前用户对仓库的通知订阅状态（Watch 铃铛） */
export async function getRepoSubscription(fullName: string): Promise<GitHubSubscriptionLevel> {
  if (!getToken()) return "participating"
  try {
    const data = await ghFetch(`/repos/${encodeRepo(fullName)}/subscription`)
    if (data?.ignored === true) return "ignored"
    if (data?.subscribed === true) return "all"
    return "participating"
  } catch (e: any) {
    if (e?.status === 404) return "participating"
    throw e
  }
}

/** 设置当前用户对仓库的通知订阅级别（all=全部动态 / participating=仅参与与提及 / ignored=忽略） */
export async function setRepoSubscription(
  fullName: string,
  level: GitHubSubscriptionLevel
): Promise<void> {
  if (level === "participating") {
    try {
      await ghFetch(`/repos/${encodeRepo(fullName)}/subscription`, { method: "DELETE" })
    } catch (e: any) {
      if (e?.status !== 404) throw e
    }
    return
  }
  await ghFetch(`/repos/${encodeRepo(fullName)}/subscription`, {
    method: "PUT",
    body: {
      subscribed: level === "all",
      ignored: level === "ignored",
    },
  })
}

/** 获取仓库的全部可用标签列表（自动分页拉全，最多 10 页 1000 个标签） */
export async function listRepoLabels(fullName: string): Promise<GitHubLabel[]> {
  const all: GitHubLabel[] = []
  for (let page = 1; page <= 10; page++) {
    const data = await ghFetch(
      `/repos/${encodeRepo(fullName)}/labels?per_page=100&page=${page}`,
      { requireToken: false }
    )
    if (!Array.isArray(data)) break
    all.push(
      ...data
        .map((l: any) => ({
          name: String(l?.name || ""),
          color: String(l?.color || "6e7781"),
        }))
        .filter((l: GitHubLabel) => l.name)
    )
    if (data.length < 100) break
  }
  return all
}

/** 更新 Issue / PR 的标题、正文或标签列表 */
export async function updateIssueItem(
  fullName: string,
  number: number,
  patch: { title?: string; body?: string; labels?: string[] }
): Promise<GitHubIssueItem> {
  const body: Record<string, unknown> = {}
  if (patch.title !== undefined) {
    const cleanTitle = patch.title.trim()
    if (!cleanTitle) throw new Error("标题不能为空")
    body.title = cleanTitle
  }
  if (patch.body !== undefined) body.body = patch.body
  if (patch.labels !== undefined) body.labels = patch.labels
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}`, {
    method: "PATCH",
    body,
  })
  return mapIssue(data)
}

function mapReaction(data: any): GitHubReaction {
  return {
    id: Number(data?.id || 0),
    content: String(data?.content || "+1") as GitHubReactionContent,
    userLogin: String(data?.user?.login || ""),
  }
}

/** 读取 Issue / PR 主体的表情回应列表 */
export async function listIssueReactions(
  fullName: string,
  number: number
): Promise<GitHubReaction[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}/reactions`)
  return Array.isArray(data) ? data.map(mapReaction) : []
}

/** 给 Issue / PR 主体添加表情回应 */
export async function addIssueReaction(
  fullName: string,
  number: number,
  content: GitHubReactionContent
): Promise<GitHubReaction> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}/reactions`,
    { method: "POST", body: { content } }
  )
  return mapReaction(data)
}

/** 取消 Issue / PR 主体的表情回应 */
export async function deleteIssueReaction(
  fullName: string,
  number: number,
  reactionId: number
): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}/reactions/${Math.floor(reactionId)}`,
    { method: "DELETE" }
  )
}

/** 读取评论的表情回应列表 */
export async function listCommentReactions(
  fullName: string,
  commentId: number
): Promise<GitHubReaction[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/issues/comments/${Math.floor(commentId)}/reactions`)
  return Array.isArray(data) ? data.map(mapReaction) : []
}

/** 给评论添加表情回应 */
export async function addCommentReaction(
  fullName: string,
  commentId: number,
  content: GitHubReactionContent
): Promise<GitHubReaction> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/comments/${Math.floor(commentId)}/reactions`,
    { method: "POST", body: { content } }
  )
  return mapReaction(data)
}

/** 取消评论的表情回应 */
export async function deleteCommentReaction(
  fullName: string,
  commentId: number,
  reactionId: number
): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/comments/${Math.floor(commentId)}/reactions/${Math.floor(reactionId)}`,
    { method: "DELETE" }
  )
}

/** 调用 GitHub 自动生成 Release 更新日志 */
export async function generateReleaseNotes(
  fullName: string,
  input: { tagName: string; targetCommitish?: string }
): Promise<{ name: string; body: string }> {
  const tag = input.tagName.trim()
  if (!tag) throw new Error("请先输入 Tag 版本号（如 v1.0.0）")
  const payload: Record<string, string> = { tag_name: tag }
  if (input.targetCommitish?.trim()) payload.target_commitish = input.targetCommitish.trim()
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/releases/generate-notes`, {
    method: "POST",
    body: payload,
  })
  return {
    name: String(data?.name || tag),
    body: String(data?.body || ""),
  }
}

/** 发布新的 GitHub Release */
export async function createRepoRelease(
  fullName: string,
  input: CreateGitHubReleaseInput
): Promise<GitHubRelease> {
  const tag = input.tagName.trim()
  if (!tag) throw new Error("Tag 版本号不能为空")
  const body: Record<string, unknown> = {
    tag_name: tag,
    name: (input.name || "").trim() || tag,
    body: input.body ?? "",
    draft: !!input.draft,
    prerelease: !!input.prerelease,
  }
  if (input.targetCommitish?.trim()) {
    body.target_commitish = input.targetCommitish.trim()
  }
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/releases`, {
    method: "POST",
    body,
  })
  return mapRelease(data)
}

/** 分页获取给仓库点过星标的用户列表（Stargazers） */
export async function listRepoStargazers(
  fullName: string,
  page = 1,
  perPage = 30
): Promise<{ items: GitHubAccountSummary[]; hasMore: boolean }> {
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/stargazers?per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { items: [], hasMore: false }
  const items: GitHubAccountSummary[] = data
    .map((item: any) => ({
      login: String(item.login || ""),
      avatarUrl: String(item.avatar_url || ""),
      type: item.type === "Organization" ? ("Organization" as const) : ("User" as const),
      htmlUrl: String(item.html_url || (item.login ? `https://github.com/${item.login}` : "")),
    }))
    .filter((a: GitHubAccountSummary) => a.login)
  const hasMore = hasMoreFromLink(link, data.length, safePerPage)
  return { items, hasMore }
}

// ===== v2.32 网页版进阶 API（PR 创建与审查、分支与标签、语言占比、流量统计、热力图/置顶/动态、Issue 进阶管理、Release 编辑删除、Discussions） =====

/** 对比同仓库两个分支的差异提交数与提交列表 */
export async function compareRepoBranches(
  fullName: string,
  base: string,
  head: string
): Promise<GitHubBranchCompare> {
  const safeBase = base.trim()
  const safeHead = head.trim()
  if (!safeBase || !safeHead) throw new Error("对比分支不能为空")
  const path = `/repos/${encodeRepo(fullName)}/compare/${encodeGitRefPath(safeBase)}...${encodeGitRefPath(safeHead)}`
  const checkAccount = guardAccount()
  const getPage = (page: number) => ghFetchWithLink(`${path}?per_page=100&page=${page}`, { requireToken: false })
  const { data } = await getPage(1)
  checkAccount()
  if (!Array.isArray(data?.commits)) throw new Error("对比响应缺少提交列表")
  // GitHub 只在第一页附带文件，最多 300 个。提交与文件分别标明可见范围。
  const files: GitHubCommitFile[] = Array.isArray(data.files) ? data.files.map(mapCommitFile) : []
  const commits: GitHubCommitSummary[] = data.commits.map(mapCommitSummary)
  const totalCommits = Number(data.total_commits ?? data.ahead_by ?? commits.length)
  const seen = new Set(commits.map(c => c.sha))
  for (let page = 2; commits.length < totalCommits && page <= MAX_AUTO_PAGINATION_PAGES; page++) {
    const { data: next } = await getPage(page)
    checkAccount()
    if (!Array.isArray(next?.commits) || next.total_commits !== data.total_commits ||
        next.base_commit?.sha !== data.base_commit?.sha || next.merge_base_commit?.sha !== data.merge_base_commit?.sha) {
      throw new Error("对比范围已变化或分页响应不完整，请刷新后重试")
    }
    const before = commits.length
    for (const raw of next.commits) {
      const commit = mapCommitSummary(raw)
      if (!commit.sha || seen.has(commit.sha)) continue
      seen.add(commit.sha)
      commits.push(commit)
    }
    if (commits.length === before) break
  }
  return {
    status: String(data.status || "identical"),
    aheadBy: Number(data.ahead_by || 0),
    behindBy: Number(data.behind_by || 0),
    totalCommits,
    commits,
    filesCount: files.length,
    filesPartial: !Array.isArray(data.files) || files.length >= 300,
    files,
  }
}

/** 创建新的 Pull Request（支持 Draft 草稿） */
export async function createPullRequest(
  fullName: string,
  input: CreatePullRequestInput
): Promise<GitHubIssueItem> {
  const title = input.title.trim()
  const head = input.head.trim()
  const base = input.base.trim()
  if (!title) throw new Error("Pull Request 标题不能为空")
  if (!head || !base) throw new Error("必须选择源分支与目标分支")
  if (head === base) throw new Error("源分支与目标分支不能相同")
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/pulls`, {
    method: "POST",
    body: {
      title,
      body: (input.body || "").trim() || undefined,
      head,
      base,
      draft: !!input.draft,
    },
  })
  return mapIssue(data)
}

/** 拉取 PR 的代码审查（Reviews）列表 */
export async function listPullReviews(
  fullName: string,
  number: number
): Promise<GitHubPullReview[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/reviews`)
  if (!Array.isArray(data)) return []
  return data.map((r: any) => ({
    id: Number(r?.id || 0),
    author: mapActor(r?.user),
    state: String(r?.state || "COMMENTED"),
    body: String(r?.body || ""),
    submittedAt: String(r?.submitted_at || ""),
  }))
}

/** 提交 PR 代码审查（APPROVE / REQUEST_CHANGES / COMMENT） */
export async function submitPullReview(
  fullName: string,
  number: number,
  input: { event: GitHubPullReviewEvent; body?: string; commitId: string }
): Promise<GitHubPullReview> {
  const bodyText = (input.body || "").trim()
  if ((input.event === "REQUEST_CHANGES" || input.event === "COMMENT") && !bodyText) {
    throw new Error(input.event === "REQUEST_CHANGES" ? "请求修改需要填写具体说明" : "审查评论不能为空")
  }
  if (!input.commitId) throw new Error("请先刷新 PR 并核对提交版本")
  const payload: Record<string, string> = { event: input.event, commit_id: input.commitId }
  if (bodyText) payload.body = bodyText
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/reviews`,
    { method: "POST", body: payload }
  )
  return {
    id: Number(data?.id || 0),
    author: mapActor(data?.user),
    state: String(data?.state || input.event),
    body: String(data?.body || bodyText),
    submittedAt: String(data?.submitted_at || new Date().toISOString()),
  }
}

/** 将草稿 PR 标记为正式可审查（GraphQL markPullRequestReadyForReview） */
export async function markPullReadyForReview(pullNodeId: string): Promise<void> {
  const id = pullNodeId.trim()
  if (!id) throw new Error("缺少 PR 节点 ID，无法切换为正式状态")
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { id isDraft } } }`,
      variables: { id },
    },
  })
  if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "切换为正式 PR 失败"))
  }
}

/** 查询某提交（如 PR Head Commit）的 CI Checks 列表 */
export async function listCommitCheckRuns(
  fullName: string,
  ref: string
): Promise<GitHubPullCheckItem[]> {
  const cleanRef = ref.trim()
  if (!cleanRef) return []
  const { rows: runs } = await collectPages(`/repos/${encodeRepo(fullName)}/commits/${encodeURIComponent(cleanRef)}/check-runs`, "check_runs")
  return runs.map((c: any) => ({
    id: Number(c?.id || 0),
    name: String(c?.name || "Check"),
    status: String(c?.status || "queued"),
    conclusion: c?.conclusion ? String(c.conclusion) : null,
    htmlUrl: String(c?.html_url || c?.details_url || ""),
  }))
}

/** 基于已有 SHA 在远端仓库新建分支 */
export async function createRepoBranch(
  fullName: string,
  branchName: string,
  fromSha: string
): Promise<void> {
  const cleanName = branchName.trim().replace(/^refs\/heads\//, "")
  if (!cleanName || /\s|\.\.|~|\^|:|\?|\*|\[|\\/.test(cleanName)) {
    throw new Error("分支名称格式无效")
  }
  if (!fromSha.trim()) throw new Error("缺少源提交 SHA")
  await ghFetch(`/repos/${encodeRepo(fullName)}/git/refs`, {
    method: "POST",
    body: {
      ref: `refs/heads/${cleanName}`,
      sha: fromSha.trim(),
    },
  })
}

export async function verifyMergedBranch(fullName: string, branch: string, expectedSha: string): Promise<void> {
  if (!expectedSha || !branch || branch.startsWith("refs/heads/")) throw new Error("无法核实合并时的源分支")
  const base = `/repos/${encodeRepo(fullName)}`
  const [repo, current] = await Promise.all([
    ghFetch(base),
    ghFetch(`${base}/branches/${encodeURIComponent(branch)}`),
  ])
  if (!repo?.default_branch || repo.default_branch === branch || current?.protected !== false) {
    throw new Error("默认分支、受保护分支或保护状态未知，不可快捷删除")
  }
  if (current.name !== branch || current.commit?.sha !== expectedSha) {
    throw new Error("源分支已变化，请在分支页面核对新提交")
  }
}

/** 删除远端仓库的指定分支 */
export async function deleteRepoBranch(fullName: string, branchName: string): Promise<void> {
  const cleanName = branchName.trim().replace(/^refs\/heads\//, "")
  if (!cleanName) throw new Error("分支名称不能为空")
  const encodedBranch = encodeGitRefPath(cleanName)
  await ghFetch(`/repos/${encodeRepo(fullName)}/git/refs/heads/${encodedBranch}`, {
    method: "DELETE",
  })
}

/** 分页获取仓库 Tags 列表 */
export async function listRepoTags(
  fullName: string,
  page = 1,
  perPage = 50
): Promise<{ tags: GitHubTag[]; hasMore: boolean }> {
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/tags?per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { tags: [], hasMore: false }
  const tags: GitHubTag[] = data
    .map((item: any) => ({
      name: String(item?.name || ""),
      sha: String(item?.commit?.sha || ""),
      zipballUrl: item?.zipball_url ? String(item.zipball_url) : undefined,
    }))
    .filter((t: GitHubTag) => t.name)
  const hasMore = hasMoreFromLink(link, data.length, safePerPage)
  return { tags, hasMore }
}

/** 替换仓库 Topics 主题标签列表 */
export async function replaceRepoTopics(fullName: string, topics: string[]): Promise<string[]> {
  const normalized = Array.from(
    new Set(
      topics
        .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, ""))
        .filter(Boolean)
    )
  ).slice(0, 20)
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/topics`, {
    method: "PUT",
    body: { names: normalized },
  })
  return Array.isArray(data?.names) ? data.names.map(String) : normalized
}

/** 获取仓库编程语言字节占比列表（按占比降序） */
export async function getRepoLanguages(fullName: string): Promise<GitHubLanguageStat[]> {
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/languages`, {
    requireToken: false,
  })
  if (!data || typeof data !== "object") return []
  const entries = Object.entries(data)
    .map(([name, bytes]) => ({ name, bytes: Number(bytes || 0) }))
    .filter((item) => item.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
  const total = entries.reduce((sum, item) => sum + item.bytes, 0)
  if (total <= 0) return []
  return entries.map((item) => ({
    name: item.name,
    bytes: item.bytes,
    percent: Math.round((item.bytes / total) * 1000) / 10,
  }))
}

/** 获取仓库近 14 天流量统计（Insights · Traffic：访问量、克隆量、来源与热门页面；需要 push 权限） */
export async function getRepoTrafficSummary(fullName: string): Promise<GitHubTrafficSummary> {
  const encoded = encodeRepo(fullName)
  const [viewsRes, clonesRes, refRes, pathsRes] = await Promise.allSettled([
    ghFetch(`/repos/${encoded}/traffic/views`),
    ghFetch(`/repos/${encoded}/traffic/clones`),
    ghFetch(`/repos/${encoded}/traffic/popular/referrers`),
    ghFetch(`/repos/${encoded}/traffic/popular/paths`),
  ])
  if (viewsRes.status === "rejected" && clonesRes.status === "rejected" && refRes.status === "rejected" && pathsRes.status === "rejected") {
    throw viewsRes.reason || clonesRes.reason
  }
  const viewsData = viewsRes.status === "fulfilled" ? viewsRes.value : null
  const clonesData = clonesRes.status === "fulfilled" ? clonesRes.value : null
  const refData = refRes.status === "fulfilled" && Array.isArray(refRes.value) ? refRes.value : []
  const pathData = pathsRes.status === "fulfilled" && Array.isArray(pathsRes.value) ? pathsRes.value : []
  return {
    viewsTotal: viewsData?.count == null ? null : Number(viewsData.count),
    viewsUniques: viewsData?.uniques == null ? null : Number(viewsData.uniques),
    viewsDaily: Array.isArray(viewsData?.views)
      ? viewsData.views.map((d: any) => ({
          timestamp: String(d?.timestamp || ""),
          count: Number(d?.count || 0),
          uniques: Number(d?.uniques || 0),
        }))
      : [],
    clonesTotal: clonesData?.count == null ? null : Number(clonesData.count),
    clonesUniques: clonesData?.uniques == null ? null : Number(clonesData.uniques),
    clonesDaily: Array.isArray(clonesData?.clones)
      ? clonesData.clones.map((d: any) => ({
          timestamp: String(d?.timestamp || ""),
          count: Number(d?.count || 0),
          uniques: Number(d?.uniques || 0),
        }))
      : [],
    referrersUnavailable: refRes.status === "rejected" || !Array.isArray(refRes.value),
    pathsUnavailable: pathsRes.status === "rejected" || !Array.isArray(pathsRes.value),
    referrers: refData.map((r: any) => ({
      referrer: String(r?.referrer || ""),
      count: Number(r?.count || 0),
      uniques: Number(r?.uniques || 0),
    })),
    paths: pathData.map((p: any) => ({
      path: String(p?.path || ""),
      title: String(p?.title || p?.path || ""),
      count: Number(p?.count || 0),
      uniques: Number(p?.uniques || 0),
    })),
  }
}

function mapContributionLevel(raw: unknown, count: number): 0 | 1 | 2 | 3 | 4 {
  switch (String(raw || "")) {
    case "FIRST_QUARTILE": return 1
    case "SECOND_QUARTILE": return 2
    case "THIRD_QUARTILE": return 3
    case "FOURTH_QUARTILE": return 4
    case "NONE": return 0
    default:
      if (count <= 0) return 0
      if (count <= 2) return 1
      if (count <= 5) return 2
      if (count <= 9) return 3
      return 4
  }
}

/** 通过 GraphQL 拉取用户主页的贡献绿格子热力图（近 20 周）与网页版置顶（Pinned）仓库 */
export async function getUserProfileShowcase(
  login: string
): Promise<GitHubUserShowcase | null> {
  const clean = login.trim()
  if (!clean || !getToken()) return null
  try {
    const resp = await githubFetch(GRAPHQL_URL, {
      method: "POST",
      body: {
        query: `query($login: String!) {
          user(login: $login) {
            contributionsCollection {
              contributionCalendar {
                totalContributions
                weeks {
                  contributionDays {
                    date
                    contributionCount
                    contributionLevel
                  }
                }
              }
            }
            pinnedItems(first: 6, types: REPOSITORY) {
              nodes {
                ... on Repository {
                  name
                  nameWithOwner
                  description
                  isPrivate
                  stargazerCount
                  forkCount
                  primaryLanguage { name }
                }
              }
            }
          }
        }`,
        variables: { login: clean },
      },
    })
    const user = resp?.data?.user
    if (!user) return null
    const cal = user.contributionsCollection?.contributionCalendar
    const rawWeeks = Array.isArray(cal?.weeks) ? cal.weeks : []
    const recentWeeks: GitHubContributionDay[][] = rawWeeks.slice(-20).map((w: any) =>
      (Array.isArray(w?.contributionDays) ? w.contributionDays : []).map((d: any) => {
        const count = Number(d?.contributionCount || 0)
        return {
          date: String(d?.date || ""),
          count,
          level: mapContributionLevel(d?.contributionLevel, count),
        }
      })
    )
    const rawPinned = Array.isArray(user.pinnedItems?.nodes) ? user.pinnedItems.nodes : []
    const pinnedRepos = rawPinned
      .filter((n: any) => n && n.nameWithOwner)
      .map((n: any) => ({
        fullName: String(n.nameWithOwner),
        name: String(n.name || ""),
        description: n.description ? String(n.description) : null,
        language: n.primaryLanguage?.name ? String(n.primaryLanguage.name) : null,
        stargazersCount: Number(n.stargazerCount || 0),
        forksCount: Number(n.forkCount || 0),
        private: !!n.isPrivate,
      }))
    return {
      totalContributions: Number(cal?.totalContributions || 0),
      weeks: recentWeeks,
      pinnedRepos,
    }
  } catch {
    return null
  }
}

function summarizeGitHubEvent(ev: any): string {
  const type = String(ev?.type || "")
  const p = ev?.payload || {}
  switch (type) {
    case "PushEvent": {
      const ref = String(p.ref || "").replace(/^refs\/heads\//, "")
      const n = Array.isArray(p.commits) ? p.commits.length : Number(p.size || 0)
      return n > 0 ? `推送了 ${n} 个提交到 ${ref || "默认分支"}` : `推送代码到 ${ref || "分支"}`
    }
    case "WatchEvent": return "给仓库点了星标"
    case "ForkEvent": return `Fork 了仓库${p.forkee?.full_name ? ` → ${p.forkee.full_name}` : ""}`
    case "CreateEvent": return `创建了 ${p.ref_type || "分支"}${p.ref ? ` ${p.ref}` : ""}`
    case "DeleteEvent": return `删除了 ${p.ref_type || "分支"}${p.ref ? ` ${p.ref}` : ""}`
    case "IssuesEvent": return `${p.action === "closed" ? "关闭了" : "打开了"} Issue #${p.issue?.number || ""}`
    case "IssueCommentEvent": return `评论了 #${p.issue?.number || ""}`
    case "PullRequestEvent": return `${p.action === "closed" && p.pull_request?.merged ? "合并了" : p.action === "closed" ? "关闭了" : "发起了"} PR #${p.pull_request?.number || p.number || ""}`
    case "PullRequestReviewEvent": return `审查了 PR #${p.pull_request?.number || ""}`
    case "ReleaseEvent": return `发布了版本 ${p.release?.tag_name || ""}`
    case "PublicEvent": return "将仓库设为公开"
    default: return type.replace(/Event$/, "") || "活动"
  }
}

/** 分页获取用户最近公开动态（Events / Activity） */
export async function listUserEvents(
  login: string,
  page = 1,
  perPage = 30
): Promise<{ events: GitHubUserEvent[]; hasMore: boolean }> {
  const clean = login.trim()
  if (!clean) return { events: [], hasMore: false }
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)))
  const data = await ghFetch(
    `/users/${encodeSafeLogin(clean)}/events/public?per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { events: [], hasMore: false }
  const events: GitHubUserEvent[] = data.map((ev: any) => ({
    id: String(ev?.id || Math.random()),
    type: String(ev?.type || ""),
    repoFullName: String(ev?.repo?.name || ""),
    actorLogin: String(ev?.actor?.login || clean),
    actorAvatarUrl: String(ev?.actor?.avatar_url || ""),
    summary: summarizeGitHubEvent(ev),
    createdAt: String(ev?.created_at || ""),
  }))
  return { events, hasMore: data.length >= safePerPage && safePage < 10 }
}

/** 列出仓库可指派的协作者（Assignees） */
export async function listRepoAssignees(fullName: string): Promise<GitHubActor[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/assignees`)
  if (!Array.isArray(data)) return []
  return data.map((u: any) => mapActor(u)).filter((a: GitHubActor) => a.login)
}

/** 更新 Issue / PR 的指派人列表 */
export async function updateIssueAssignees(
  fullName: string,
  number: number,
  assignees: string[]
): Promise<GitHubIssueItem> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}`,
    { method: "PATCH", body: { assignees } }
  )
  return mapIssue(data)
}

/** 列出仓库里程碑（Milestones） */
export async function listRepoMilestones(
  fullName: string,
  state: "open" | "closed" | "all" = "open"
): Promise<GitHubMilestone[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/milestones?state=${state}`)
  return Array.isArray(data) ? data.map(mapMilestone) : []
}

/** 设置或清空 Issue / PR 的里程碑 */
export async function updateIssueMilestone(
  fullName: string,
  number: number,
  milestoneNumber: number | null
): Promise<GitHubIssueItem> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}`,
    { method: "PATCH", body: { milestone: milestoneNumber } }
  )
  return mapIssue(data)
}

/** 锁定 Issue / PR 讨论 */
export async function lockIssue(
  fullName: string,
  number: number,
  reason?: "off-topic" | "too heated" | "resolved" | "spam"
): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}/lock`, {
    method: "PUT",
    body: reason ? { lock_reason: reason } : undefined,
  })
}

/** 解锁 Issue / PR 讨论 */
export async function unlockIssue(fullName: string, number: number): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}/issues/${Math.floor(number)}/lock`, {
    method: "DELETE",
  })
}

/** 新建仓库标签（支持 3 位简写自动扩展，严格校验 6 位 HEX 颜色） */
export async function createRepoLabel(
  fullName: string,
  input: { name: string; color: string; description?: string }
): Promise<GitHubLabel> {
  const name = input.name.trim()
  if (!name) throw new Error("标签名称不能为空")
  let color = input.color.trim().replace(/^#/, "").toLowerCase() || "0969da"
  if (/^[0-9a-f]{3}$/.test(color)) {
    color = color.split("").map((ch) => ch + ch).join("")
  }
  if (!/^[0-9a-f]{6}$/.test(color)) {
    throw new Error("标签颜色需为 6 位十六进制色值（如 0969da 或 d73a4a）")
  }
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/labels`, {
    method: "POST",
    body: {
      name,
      color,
      description: (input.description || "").trim() || undefined,
    },
  })
  return { name: String(data?.name || name), color: String(data?.color || color) }
}

/** 删除仓库标签 */
export async function deleteRepoLabel(fullName: string, labelName: string): Promise<void> {
  const clean = labelName.trim()
  if (!clean || clean === "." || clean === "..") throw new Error("标签名称无效")
  await ghFetch(`/repos/${encodeRepo(fullName)}/labels/${encodeURIComponent(clean)}`, {
    method: "DELETE",
  })
}

/** 编辑已发布的 GitHub Release */
export async function updateRepoRelease(
  fullName: string,
  releaseId: number,
  input: UpdateGitHubReleaseInput
): Promise<GitHubRelease> {
  const body: Record<string, unknown> = {}
  if (input.tagName !== undefined && input.tagName.trim()) body.tag_name = input.tagName.trim()
  if (input.name !== undefined) body.name = input.name.trim()
  if (input.body !== undefined) body.body = input.body
  if (input.draft !== undefined) body.draft = !!input.draft
  if (input.prerelease !== undefined) body.prerelease = !!input.prerelease
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/releases/${Math.floor(releaseId)}`,
    { method: "PATCH", body }
  )
  return mapRelease(data)
}

/** 删除已发布的 GitHub Release */
export async function deleteRepoRelease(fullName: string, releaseId: number): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}/releases/${Math.floor(releaseId)}`, {
    method: "DELETE",
  })
}

/** 通过 GraphQL 拉取仓库 Discussions 列表（支持按分类 ID 筛选，需要 Token） */
export async function listRepoDiscussions(
  fullName: string,
  after?: string | null,
  first = 25,
  categoryId?: string | null
): Promise<{ items: GitHubDiscussionSummary[]; hasNextPage: boolean; endCursor: string | null }> {
  if (!getToken()) throw new Error("浏览 Discussions 需要先配置 GitHub Token")
  const [owner, name] = encodeRepo(fullName).split("/").map(decodeURIComponent)
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `query($owner: String!, $name: String!, $first: Int!, $after: String, $categoryId: ID) {
        repository(owner: $owner, name: $name) {
          hasDiscussionsEnabled
          discussions(first: $first, after: $after, categoryId: $categoryId, orderBy: { field: UPDATED_AT, direction: DESC }) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              number
              title
              url
              closed
              upvoteCount
              viewerHasUpvoted
              createdAt
              updatedAt
              answerChosenAt
              category { id name emoji isAnswerable }
              author { login avatarUrl }
              comments { totalCount }
            }
          }
        }
      }`,
      variables: { owner, name, first, after: after || null, categoryId: categoryId || null },
    },
  })
  const repoNode = resp?.data?.repository
  if (!repoNode) {
    if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
      throw new Error(String(resp.errors[0]?.message || "获取 Discussions 失败"))
    }
    return { items: [], hasNextPage: false, endCursor: null }
  }
  if (!repoNode.hasDiscussionsEnabled) {
    return { items: [], hasNextPage: false, endCursor: null }
  }
  const conn = repoNode.discussions
  if (!conn && Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "获取 Discussions 失败"))
  }
  const nodes = Array.isArray(conn?.nodes) ? conn.nodes : []
  const items: GitHubDiscussionSummary[] = nodes.filter(Boolean).map((d: any) => ({
    id: String(d.id || ""),
    number: Number(d.number || 0),
    title: String(d.title || ""),
    categoryId: d.category?.id ? String(d.category.id) : undefined,
    categoryName: String(d.category?.name || "讨论"),
    categoryEmoji: String(d.category?.emoji || ""),
    isAnswerable: Boolean(d.category?.isAnswerable),
    author: {
      login: String(d.author?.login || "ghost"),
      avatarUrl: String(d.author?.avatarUrl || ""),
    },
    commentsCount: Number(d.comments?.totalCount || 0),
    upvoteCount: Number(d.upvoteCount || 0),
    viewerHasUpvoted: Boolean(d.viewerHasUpvoted),
    answered: Boolean(d.answerChosenAt),
    closed: Boolean(d.closed),
    createdAt: String(d.createdAt || ""),
    updatedAt: String(d.updatedAt || ""),
    url: String(d.url || ""),
  }))
  return {
    items,
    hasNextPage: Boolean(conn?.pageInfo?.hasNextPage),
    endCursor: conn?.pageInfo?.endCursor ? String(conn.pageInfo.endCursor) : null,
  }
}

/** 读取单条 Discussion 的完整正文、评论与二级嵌套回复（GraphQL） */
export async function getRepoDiscussion(
  fullName: string,
  number: number
): Promise<GitHubDiscussionDetail> {
  if (!getToken()) throw new Error("查看 Discussion 详情需要配置 GitHub Token")
  const [owner, name] = encodeRepo(fullName).split("/").map(decodeURIComponent)
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `query($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) {
          discussion(number: $number) {
            id
            number
            title
            body
            url
            closed
            upvoteCount
            viewerHasUpvoted
            createdAt
            updatedAt
            answerChosenAt
            category { id name emoji isAnswerable }
            author { login avatarUrl }
            comments(first: 100) {
              pageInfo { hasNextPage }
              totalCount
              nodes {
                id
                body
                createdAt
                isAnswer
                upvoteCount
                viewerHasUpvoted
                author { login avatarUrl }
                replies(first: 50) {
                  pageInfo { hasNextPage }
                  nodes {
                    id
                    body
                    createdAt
                    author { login avatarUrl }
                  }
                }
              }
            }
          }
        }
      }`,
      variables: { owner, name, number: Math.floor(number) },
    },
  })
  const d = resp?.data?.repository?.discussion
  if (!d) {
    if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
      throw new Error(String(resp.errors[0]?.message || "获取 Discussion 详情失败"))
    }
    throw new Error("未找到该 Discussion")
  }
  const commentNodes = Array.isArray(d.comments?.nodes) ? d.comments.nodes : []
  const comments: GitHubDiscussionComment[] = commentNodes.filter(Boolean).map((c: any) => ({
    id: String(c.id || ""),
    body: String(c.body || ""),
    author: {
      login: String(c.author?.login || "ghost"),
      avatarUrl: String(c.author?.avatarUrl || ""),
    },
    createdAt: String(c.createdAt || ""),
    isAnswer: Boolean(c.isAnswer),
    upvoteCount: Number(c.upvoteCount || 0),
    viewerHasUpvoted: Boolean(c.viewerHasUpvoted),
    replies: Array.isArray(c.replies?.nodes)
      ? c.replies.nodes.filter(Boolean).map((rep: any): GitHubDiscussionReply => ({
          id: String(rep.id || ""),
          body: String(rep.body || ""),
          author: {
            login: String(rep.author?.login || "ghost"),
            avatarUrl: String(rep.author?.avatarUrl || ""),
          },
          createdAt: String(rep.createdAt || ""),
        }))
      : [],
  }))
  return {
    id: String(d.id || ""),
    number: Number(d.number || number),
    title: String(d.title || ""),
    body: String(d.body || ""),
    categoryId: d.category?.id ? String(d.category.id) : undefined,
    categoryName: String(d.category?.name || "讨论"),
    categoryEmoji: String(d.category?.emoji || ""),
    isAnswerable: Boolean(d.category?.isAnswerable),
    author: {
      login: String(d.author?.login || "ghost"),
      avatarUrl: String(d.author?.avatarUrl || ""),
    },
    commentsCount: Number(d.comments?.totalCount || comments.length),
    partialReplies: Boolean(d.comments?.pageInfo?.hasNextPage || d.comments?.totalCount > comments.length ||
      commentNodes.some((c: any) => c?.replies?.pageInfo?.hasNextPage)),
    upvoteCount: Number(d.upvoteCount || 0),
    viewerHasUpvoted: Boolean(d.viewerHasUpvoted),
    answered: Boolean(d.answerChosenAt),
    closed: Boolean(d.closed),
    createdAt: String(d.createdAt || ""),
    updatedAt: String(d.updatedAt || ""),
    url: String(d.url || ""),
    comments,
  }
}

/** 回复 GitHub Discussion 或某条评论的二级回复（GraphQL addDiscussionComment） */
export async function addDiscussionComment(
  discussionId: string,
  body: string,
  replyToId?: string
): Promise<GitHubDiscussionComment> {
  const cleanBody = body.trim()
  if (!cleanBody) throw new Error("回复内容不能为空")
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `mutation($discussionId: ID!, $body: String!, $replyToId: ID) {
        addDiscussionComment(input: { discussionId: $discussionId, body: $body, replyToId: $replyToId }) {
          comment {
            id
            body
            createdAt
            isAnswer
            upvoteCount
            viewerHasUpvoted
            author { login avatarUrl }
          }
        }
      }`,
      variables: { discussionId, body: cleanBody, replyToId: replyToId || null },
    },
  })
  if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "发表回复失败"))
  }
  const c = resp?.data?.addDiscussionComment?.comment
  return {
    id: String(c?.id || Date.now()),
    body: String(c?.body || cleanBody),
    author: {
      login: String(c?.author?.login || ""),
      avatarUrl: String(c?.author?.avatarUrl || ""),
    },
    createdAt: String(c?.createdAt || new Date().toISOString()),
    isAnswer: Boolean(c?.isAnswer),
    upvoteCount: Number(c?.upvoteCount || 0),
    viewerHasUpvoted: Boolean(c?.viewerHasUpvoted),
    replies: [],
  }
}

// ===== v2.61 仓库全模块网页版补齐 API =====

/** 编辑 Issue / PR 已有评论 */
export async function updateIssueComment(
  fullName: string,
  commentId: number,
  body: string
): Promise<GitHubComment> {
  const clean = body.trim()
  if (!clean) throw new Error("评论内容不能为空")
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/comments/${Math.floor(commentId)}`,
    { method: "PATCH", body: { body: clean } }
  )
  return mapComment(data)
}

/** 删除 Issue / PR 已有评论 */
export async function deleteIssueComment(fullName: string, commentId: number): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/issues/comments/${Math.floor(commentId)}`,
    { method: "DELETE" }
  )
}

/** 拉取 Pull Request 包含的提交列表 */
export async function listPullCommits(
  fullName: string,
  number: number
): Promise<GitHubCommitSummary[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/commits`, undefined, false, 3)
  return Array.isArray(data) ? data.map(mapCommitSummary) : []
}

/** 拉取 Pull Request 的行内代码审查评论（Review Comments） */
export async function listPullReviewComments(
  fullName: string,
  number: number
): Promise<GitHubPullReviewComment[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/comments`)
  if (!Array.isArray(data)) return []
  return data.map((c: any) => ({
    id: Number(c?.id || 0),
    path: String(c?.path || ""),
    line: c?.line != null ? Number(c.line) : c?.original_line != null ? Number(c.original_line) : null,
    side: c?.side ? String(c.side) : undefined,
    body: String(c?.body || ""),
    author: mapActor(c?.user),
    createdAt: String(c?.created_at || ""),
    diffHunk: c?.diff_hunk ? String(c.diff_hunk) : undefined,
  }))
}

/** 指定 Pull Request 审查人（Requested Reviewers） */
export async function requestPullReviewers(
  fullName: string,
  number: number,
  reviewers: string[]
): Promise<GitHubIssueItem> {
  const clean = reviewers.map((r) => r.trim()).filter(Boolean)
  if (clean.length === 0) throw new Error("请至少选择一位审查人")
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/requested_reviewers`,
    { method: "POST", body: { reviewers: clean } }
  )
  return mapIssue(data)
}

/** 更新 Pull Request 分支（将基线分支最新提交合并进 PR 分支） */
export async function updatePullRequestBranch(
  fullName: string,
  number: number,
  expectedHeadSha?: string
): Promise<string> {
  const body: Record<string, string> = {}
  if (expectedHeadSha?.trim()) body.expected_head_sha = expectedHeadSha.trim()
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/pulls/${Math.floor(number)}/update-branch`,
    { method: "PUT", body }
  )
  return String(data?.message || "已更新 PR 分支")
}

/** 新建仓库里程碑 */
export async function createRepoMilestone(
  fullName: string,
  input: { title: string; description?: string; dueOn?: string | null }
): Promise<GitHubMilestone> {
  const title = input.title.trim()
  if (!title) throw new Error("里程碑标题不能为空")
  const body: Record<string, unknown> = { title }
  if (input.description !== undefined) body.description = input.description.trim()
  if (input.dueOn) body.due_on = input.dueOn
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}/milestones`, {
    method: "POST",
    body,
  })
  return mapMilestone(data)
}

/** 更新仓库里程碑（标题 / 描述 / 状态 open|closed） */
export async function updateRepoMilestone(
  fullName: string,
  milestoneNumber: number,
  patch: { title?: string; description?: string; state?: "open" | "closed" }
): Promise<GitHubMilestone> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/milestones/${Math.floor(milestoneNumber)}`,
    { method: "PATCH", body: patch }
  )
  return mapMilestone(data)
}

/** 删除仓库里程碑 */
export async function deleteRepoMilestone(
  fullName: string,
  milestoneNumber: number
): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/milestones/${Math.floor(milestoneNumber)}`,
    { method: "DELETE" }
  )
}

/** 取消正在排队或运行中的 Actions 工作流运行 */
export async function cancelWorkflowRun(fullName: string, runId: number): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/runs/${Math.floor(runId)}/cancel`,
    { method: "POST" }
  )
}

/** 启用已禁用的 Actions 工作流 */
export async function enableWorkflow(fullName: string, workflowId: number): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/workflows/${Math.floor(workflowId)}/enable`,
    { method: "PUT" }
  )
}

/** 禁用 Actions 工作流 */
export async function disableWorkflow(fullName: string, workflowId: number): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/actions/workflows/${Math.floor(workflowId)}/disable`,
    { method: "PUT" }
  )
}

/** 上传二进制附件到指定 Release（直连 uploads.github.com） */
export async function uploadReleaseAsset(
  fullName: string,
  releaseId: number,
  input: { filename: string; data: any; contentType?: string }
): Promise<GitHubReleaseAsset> {
  const token = getToken()
  if (!token) throw new Error("上传 Release 附件需要配置 GitHub Token")
  const cleanName = input.filename.trim()
  if (!cleanName) throw new Error("附件文件名不能为空")
  const uploadUrl = `https://uploads.github.com/repos/${encodeRepo(fullName)}/releases/${Math.floor(releaseId)}/assets?name=${encodeURIComponent(cleanName)}`
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": input.contentType || "application/octet-stream",
    },
    body: input.data,
    timeout: 90,
    debugLabel: "scriptgit upload release asset",
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const err = typeof res.text === "function" ? JSON.parse((await res.text()) || "{}") : await res.json()
      if (err?.message) msg = String(err.message)
    } catch {
      // 忽略
    }
    throw new Error(`上传附件失败（HTTP ${res.status}）：${msg}`)
  }
  const a = typeof res.text === "function" ? JSON.parse((await res.text()) || "{}") : await res.json()
  return {
    id: Number(a?.id || 0),
    name: String(a?.name || cleanName),
    size: Number(a?.size || 0),
    downloadCount: Number(a?.download_count || 0),
    contentType: String(a?.content_type || input.contentType || "application/octet-stream"),
    browserDownloadUrl: String(a?.browser_download_url || ""),
  }
}

/** 删除 Release 附件 */
export async function deleteReleaseAsset(fullName: string, assetId: number): Promise<void> {
  await ghFetch(
    `/repos/${encodeRepo(fullName)}/releases/assets/${Math.floor(assetId)}`,
    { method: "DELETE" }
  )
}

/** 创建轻量化 Git Tag（基于目标提交 SHA） */
export async function createRepoTag(
  fullName: string,
  tagName: string,
  targetSha: string
): Promise<void> {
  const cleanTag = tagName.trim().replace(/^refs\/tags\//, "")
  if (!cleanTag || /\s|\.\.|~|\^|:|\?|\*|\[|\\/.test(cleanTag)) {
    throw new Error("Tag 名称格式无效")
  }
  if (!targetSha.trim()) throw new Error("缺少目标提交 SHA")
  await ghFetch(`/repos/${encodeRepo(fullName)}/git/refs`, {
    method: "POST",
    body: {
      ref: `refs/tags/${cleanTag}`,
      sha: targetSha.trim(),
    },
  })
}

/** 删除 Git Tag */
export async function deleteRepoTag(fullName: string, tagName: string): Promise<void> {
  const cleanTag = tagName.trim().replace(/^refs\/tags\//, "")
  if (!cleanTag) throw new Error("Tag 名称不能为空")
  await ghFetch(`/repos/${encodeRepo(fullName)}/git/refs/tags/${encodeGitRefPath(cleanTag)}`, {
    method: "DELETE",
  })
}

/** 读取分支保护规则详情（未保护或无权限时返回基础状态） */
export async function getBranchProtection(
  fullName: string,
  branchName: string
): Promise<GitHubBranchProtection> {
  const cleanBranch = branchName.trim()
  if (!cleanBranch) {
    return {
      protected: false,
      enforceAdmins: false,
      requiredApprovingReviews: 0,
      dismissStaleReviews: false,
      allowForcePushes: true,
      allowDeletions: true,
      requiredStatusChecks: [],
    }
  }
  try {
    const data = await ghFetch(
      `/repos/${encodeRepo(fullName)}/branches/${encodeURIComponent(cleanBranch)}/protection`
    )
    const checks = Array.isArray(data?.required_status_checks?.contexts)
      ? data.required_status_checks.contexts.map(String)
      : Array.isArray(data?.required_status_checks?.checks)
        ? data.required_status_checks.checks.map((c: any) => String(c?.context || "")).filter(Boolean)
        : []
    return {
      protected: true,
      enforceAdmins: Boolean(data?.enforce_admins?.enabled),
      requiredApprovingReviews: Number(
        data?.required_pull_request_reviews?.required_approving_review_count || 0
      ),
      dismissStaleReviews: Boolean(data?.required_pull_request_reviews?.dismiss_stale_reviews),
      allowForcePushes: Boolean(data?.allow_force_pushes?.enabled),
      allowDeletions: Boolean(data?.allow_deletions?.enabled),
      requiredStatusChecks: checks,
    }
  } catch (e: any) {
    if (e?.status === 404) {
      return {
        protected: false,
        enforceAdmins: false,
        requiredApprovingReviews: 0,
        dismissStaleReviews: false,
        allowForcePushes: true,
        allowDeletions: true,
        requiredStatusChecks: [],
      }
    }
    throw e
  }
}

/** 读取单次提交的评论列表 */
export async function listCommitComments(
  fullName: string,
  sha: string
): Promise<GitHubCommitComment[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/commits/${encodeGitRefPath(sha)}/comments`)
  if (!Array.isArray(data)) return []
  return data.map((c: any) => ({
    id: Number(c?.id || 0),
    body: String(c?.body || ""),
    path: c?.path ? String(c.path) : undefined,
    line: c?.line != null ? Number(c.line) : null,
    author: mapActor(c?.user),
    createdAt: String(c?.created_at || ""),
  }))
}

/** 发表提交评论 */
export async function addCommitComment(
  fullName: string,
  sha: string,
  body: string
): Promise<GitHubCommitComment> {
  const clean = body.trim()
  if (!clean) throw new Error("评论内容不能为空")
  const c = await ghFetch(
    `/repos/${encodeRepo(fullName)}/commits/${encodeGitRefPath(sha)}/comments`,
    { method: "POST", body: { body: clean } }
  )
  return {
    id: Number(c?.id || Date.now()),
    body: String(c?.body || clean),
    path: c?.path ? String(c.path) : undefined,
    line: c?.line != null ? Number(c.line) : null,
    author: mapActor(c?.user),
    createdAt: String(c?.created_at || new Date().toISOString()),
  }
}

/** 拉取仓库 Discussions 分类列表（GraphQL，含 repositoryId 供发新讨论） */
export async function listRepoDiscussionCategories(
  fullName: string
): Promise<{ repositoryId: string; categories: GitHubDiscussionCategory[] }> {
  if (!getToken()) throw new Error("获取讨论分类需要配置 GitHub Token")
  const [owner, name] = encodeRepo(fullName).split("/").map(decodeURIComponent)
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          id
          discussionCategories(first: 25) {
            nodes { id name emoji description isAnswerable }
          }
        }
      }`,
      variables: { owner, name },
    },
  })
  if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "获取讨论分类失败"))
  }
  const repoNode = resp?.data?.repository
  const nodes = Array.isArray(repoNode?.discussionCategories?.nodes)
    ? repoNode.discussionCategories.nodes
    : []
  return {
    repositoryId: String(repoNode?.id || ""),
    categories: nodes.filter(Boolean).map((c: any) => ({
      id: String(c.id || ""),
      name: String(c.name || "讨论"),
      emoji: String(c.emoji || ""),
      description: String(c.description || ""),
      isAnswerable: Boolean(c.isAnswerable),
    })),
  }
}

/** 发起新 GitHub Discussion（GraphQL createDiscussion） */
export async function createRepoDiscussion(input: {
  repositoryId: string
  categoryId: string
  title: string
  body: string
}): Promise<GitHubDiscussionSummary> {
  const title = input.title.trim()
  const body = input.body.trim()
  if (!title || !body) throw new Error("讨论标题和正文不能为空")
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `mutation($repositoryId: ID!, $categoryId: ID!, $title: String!, $body: String!) {
        createDiscussion(input: { repositoryId: $repositoryId, categoryId: $categoryId, title: $title, body: $body }) {
          discussion {
            id
            number
            title
            url
            closed
            upvoteCount
            viewerHasUpvoted
            createdAt
            updatedAt
            answerChosenAt
            category { id name emoji isAnswerable }
            author { login avatarUrl }
            comments { totalCount }
          }
        }
      }`,
      variables: {
        repositoryId: input.repositoryId,
        categoryId: input.categoryId,
        title,
        body,
      },
    },
  })
  if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "发起讨论失败"))
  }
  const d = resp?.data?.createDiscussion?.discussion
  return {
    id: String(d?.id || ""),
    number: Number(d?.number || 0),
    title: String(d?.title || title),
    categoryId: d?.category?.id ? String(d.category.id) : input.categoryId,
    categoryName: String(d?.category?.name || "讨论"),
    categoryEmoji: String(d?.category?.emoji || ""),
    isAnswerable: Boolean(d?.category?.isAnswerable),
    author: {
      login: String(d?.author?.login || ""),
      avatarUrl: String(d?.author?.avatarUrl || ""),
    },
    commentsCount: Number(d?.comments?.totalCount || 0),
    upvoteCount: Number(d?.upvoteCount || 1),
    viewerHasUpvoted: Boolean(d?.viewerHasUpvoted ?? true),
    answered: Boolean(d?.answerChosenAt),
    closed: Boolean(d?.closed),
    createdAt: String(d?.createdAt || new Date().toISOString()),
    updatedAt: String(d?.updatedAt || new Date().toISOString()),
    url: String(d?.url || ""),
  }
}

/** 给 Discussion 点赞或取消点赞（GraphQL addUpvote / removeUpvote） */
export async function toggleDiscussionUpvote(
  subjectId: string,
  currentlyUpvoted: boolean
): Promise<{ upvoteCount: number; viewerHasUpvoted: boolean }> {
  const mutationName = currentlyUpvoted ? "removeUpvote" : "addUpvote"
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `mutation($subjectId: ID!) {
        ${mutationName}(input: { subjectId: $subjectId }) {
          subject { upvoteCount viewerHasUpvoted }
        }
      }`,
      variables: { subjectId },
    },
  })
  if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "点赞操作失败"))
  }
  const s = resp?.data?.[mutationName]?.subject
  return {
    upvoteCount: Number(s?.upvoteCount ?? 0),
    viewerHasUpvoted: Boolean(s?.viewerHasUpvoted ?? !currentlyUpvoted),
  }
}

/** 将某条 Discussion 评论标记为最佳答案（Q&A 分类） */
export async function markDiscussionCommentAsAnswer(commentId: string): Promise<void> {
  const resp = await githubFetch(GRAPHQL_URL, {
    method: "POST",
    body: {
      query: `mutation($id: ID!) {
        markDiscussionCommentAsAnswer(input: { id: $id }) {
          discussion { id answerChosenAt }
        }
      }`,
      variables: { id: commentId },
    },
  })
  if (Array.isArray(resp?.errors) && resp.errors.length > 0) {
    throw new Error(String(resp.errors[0]?.message || "标记最佳答案失败"))
  }
}

/** 分页获取仓库的 Forks 列表（按星标倒序） */
export async function listRepoForks(
  fullName: string,
  page = 1,
  perPage = 30
): Promise<{ repos: GitHubRepo[]; hasMore: boolean }> {
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.min(100, Math.max(1, Math.floor(perPage)))
  const { data, link } = await ghFetchWithLink(
    `/repos/${encodeRepo(fullName)}/forks?sort=stargazers&per_page=${safePerPage}&page=${safePage}`,
    { requireToken: false }
  )
  if (!Array.isArray(data)) return { repos: [], hasMore: false }
  return {
    repos: data.filter((r: any) => !r?.disabled).map(mapRepo),
    hasMore: hasMoreFromLink(link, data.length, safePerPage),
  }
}

/** 读取仓库功能开关与合并策略（Issues/Wiki/Discussions/Projects/合并选项） */
export async function getRepoFeatureFlags(fullName: string): Promise<GitHubRepoFeatureFlags> {
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}`)
  return {
    hasIssues: Boolean(data?.has_issues),
    hasWiki: Boolean(data?.has_wiki),
    hasDiscussions: Boolean(data?.has_discussions),
    hasProjects: Boolean(data?.has_projects),
    allowMergeCommit: data?.allow_merge_commit !== false,
    allowSquashMerge: data?.allow_squash_merge !== false,
    allowRebaseMerge: data?.allow_rebase_merge !== false,
    deleteBranchOnMerge: Boolean(data?.delete_branch_on_merge),
  }
}

/** 更新仓库功能开关与合并策略 */
export async function updateRepoFeatureFlags(
  fullName: string,
  patch: Partial<GitHubRepoFeatureFlags>
): Promise<GitHubRepoFeatureFlags> {
  const body: Record<string, boolean> = {}
  if (patch.hasIssues !== undefined) body.has_issues = patch.hasIssues
  if (patch.hasWiki !== undefined) body.has_wiki = patch.hasWiki
  if (patch.hasDiscussions !== undefined) body.has_discussions = patch.hasDiscussions
  if (patch.hasProjects !== undefined) body.has_projects = patch.hasProjects
  if (patch.allowMergeCommit !== undefined) body.allow_merge_commit = patch.allowMergeCommit
  if (patch.allowSquashMerge !== undefined) body.allow_squash_merge = patch.allowSquashMerge
  if (patch.allowRebaseMerge !== undefined) body.allow_rebase_merge = patch.allowRebaseMerge
  if (patch.deleteBranchOnMerge !== undefined) body.delete_branch_on_merge = patch.deleteBranchOnMerge
  const data = await ghFetch(`/repos/${encodeRepo(fullName)}`, { method: "PATCH", body })
  return {
    hasIssues: Boolean(data?.has_issues),
    hasWiki: Boolean(data?.has_wiki),
    hasDiscussions: Boolean(data?.has_discussions),
    hasProjects: Boolean(data?.has_projects),
    allowMergeCommit: data?.allow_merge_commit !== false,
    allowSquashMerge: data?.allow_squash_merge !== false,
    allowRebaseMerge: data?.allow_rebase_merge !== false,
    deleteBranchOnMerge: Boolean(data?.delete_branch_on_merge),
  }
}

/** 列出仓库协作者 */
export async function listRepoCollaborators(fullName: string): Promise<GitHubCollaborator[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/collaborators`, undefined, true)
  if (!Array.isArray(data)) return []
  return data.map((u: any) => ({
    login: String(u?.login || ""),
    avatarUrl: String(u?.avatar_url || ""),
    roleName: String(u?.role_name || (u?.permissions?.admin ? "admin" : u?.permissions?.push ? "write" : "read")),
    permissions: u?.permissions
      ? { admin: Boolean(u.permissions.admin), push: Boolean(u.permissions.push), pull: Boolean(u.permissions.pull) }
      : undefined,
  })).filter((c: GitHubCollaborator) => c.login)
}

/** 添加 / 邀请仓库协作者 */
export async function addRepoCollaborator(
  fullName: string,
  username: string,
  permission: "pull" | "push" | "admin" = "push"
): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}/collaborators/${encodeSafeLogin(username)}`, {
    method: "PUT",
    body: { permission },
  })
}

/** 移除仓库协作者 */
export async function removeRepoCollaborator(fullName: string, username: string): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}/collaborators/${encodeSafeLogin(username)}`, {
    method: "DELETE",
  })
}

/** 列出仓库 Webhooks */
export async function listRepoWebhooks(fullName: string): Promise<GitHubWebhook[]> {
  const { rows: data } = await collectPages(`/repos/${encodeRepo(fullName)}/hooks`, undefined, true)
  if (!Array.isArray(data)) return []
  return data.map((h: any) => ({
    id: Number(h?.id || 0),
    name: String(h?.name || "web"),
    active: Boolean(h?.active),
    url: String(h?.config?.url || ""),
    events: Array.isArray(h?.events) ? h.events.map(String) : [],
    contentType: String(h?.config?.content_type || "json"),
    lastStatus: h?.last_response?.status ? String(h.last_response.status) : undefined,
  }))
}

/** 新增仓库 Webhook */
export async function createRepoWebhook(
  fullName: string,
  input: { url: string; events?: string[]; secret?: string; active?: boolean }
): Promise<GitHubWebhook> {
  const cleanUrl = input.url.trim()
  if (!/^https?:\/\//i.test(cleanUrl)) throw new Error("Webhook Payload URL 必须以 http:// 或 https:// 开头")
  const config: Record<string, string> = { url: cleanUrl, content_type: "json" }
  if (input.secret?.trim()) config.secret = input.secret.trim()
  const h = await ghFetch(`/repos/${encodeRepo(fullName)}/hooks`, {
    method: "POST",
    body: {
      name: "web",
      active: input.active !== false,
      events: input.events && input.events.length > 0 ? input.events : ["push"],
      config,
    },
  })
  return {
    id: Number(h?.id || 0),
    name: String(h?.name || "web"),
    active: Boolean(h?.active),
    url: String(h?.config?.url || cleanUrl),
    events: Array.isArray(h?.events) ? h.events.map(String) : ["push"],
    contentType: String(h?.config?.content_type || "json"),
  }
}

/** 删除仓库 Webhook */
export async function deleteRepoWebhook(fullName: string, hookId: number): Promise<void> {
  await ghFetch(`/repos/${encodeRepo(fullName)}/hooks/${Math.floor(hookId)}`, {
    method: "DELETE",
  })
}

/** 列出仓库 Actions Variables（明文变量） */
export async function listRepoActionsVariables(fullName: string): Promise<GitHubActionsVariable[]> {
  const { rows: list } = await collectPages(`/repos/${encodeRepo(fullName)}/actions/variables`, "variables", true)
  return list.map((v: any) => ({
    name: String(v?.name || ""),
    value: String(v?.value || ""),
    updatedAt: String(v?.updated_at || ""),
  })).filter((v: GitHubActionsVariable) => v.name)
}

/** 新建或更新仓库 Actions Variable */
export async function upsertRepoActionsVariable(
  fullName: string,
  name: string,
  value: string,
  isUpdate = false
): Promise<void> {
  const cleanName = name.trim().toUpperCase()
  if (!/^[A-Z_][A-Z0-9_]*$/.test(cleanName)) {
    throw new Error("变量名仅允许大写字母、数字与下划线，且不能以数字开头")
  }
  if (isUpdate) {
    await ghFetch(`/repos/${encodeRepo(fullName)}/actions/variables/${encodeURIComponent(cleanName)}`, {
      method: "PATCH",
      body: { name: cleanName, value },
    })
  } else {
    await ghFetch(`/repos/${encodeRepo(fullName)}/actions/variables`, {
      method: "POST",
      body: { name: cleanName, value },
    })
  }
}

/** 删除仓库 Actions Variable */
export async function deleteRepoActionsVariable(fullName: string, name: string): Promise<void> {
  const cleanName = name.trim()
  if (!cleanName || cleanName === "." || cleanName === "..") throw new Error("变量名无效")
  await ghFetch(`/repos/${encodeRepo(fullName)}/actions/variables/${encodeURIComponent(cleanName)}`, {
    method: "DELETE",
  })
}

/** 列出仓库 Actions Secrets 名称（只读名称与更新时间，GitHub 不回传明文） */
export async function listRepoActionsSecrets(fullName: string): Promise<GitHubActionsSecret[]> {
  const { rows: list } = await collectPages(`/repos/${encodeRepo(fullName)}/actions/secrets`, "secrets", true)
  return list.map((s: any) => ({
    name: String(s?.name || ""),
    updatedAt: String(s?.updated_at || ""),
  })).filter((s: GitHubActionsSecret) => s.name)
}

/** 删除仓库 Actions Secret */
export async function deleteRepoActionsSecret(fullName: string, name: string): Promise<void> {
  const cleanName = name.trim()
  if (!cleanName || cleanName === "." || cleanName === "..") throw new Error("Secret 名称无效")
  await ghFetch(`/repos/${encodeRepo(fullName)}/actions/secrets/${encodeURIComponent(cleanName)}`, {
    method: "DELETE",
  })
}

/** 只读查看仓库开启中的 Dependabot 安全漏洞告警 */
export async function listRepoDependabotAlerts(
  fullName: string
): Promise<GitHubDependabotAlert[]> {
  const data = await ghFetch(
    `/repos/${encodeRepo(fullName)}/dependabot/alerts?state=open&per_page=50`
  )
  if (!Array.isArray(data)) return []
  return data.map((a: any) => ({
    number: Number(a?.number || 0),
    state: String(a?.state || "open"),
    severity: String(a?.security_vulnerability?.severity || a?.security_advisory?.severity || "medium"),
    packageName: String(a?.dependency?.package?.name || a?.security_vulnerability?.package?.name || "未知依赖"),
    ecosystem: String(a?.dependency?.package?.ecosystem || ""),
    summary: String(a?.security_advisory?.summary || ""),
    patchedVersion: a?.security_vulnerability?.first_patched_version?.identifier
      ? String(a.security_vulnerability.first_patched_version.identifier)
      : undefined,
    htmlUrl: String(a?.html_url || ""),
    createdAt: String(a?.created_at || ""),
  }))
}
