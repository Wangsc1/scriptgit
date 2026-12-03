/**
 * utils/githubUrlRouter.ts - 解析从 iOS 分享菜单 / Shortcuts 传入的 GitHub 链接或文本
 */

export type GitHubRouteTarget =
  | { kind: "repo"; fullName: string }
  | { kind: "issue_or_pr"; fullName: string; number: number }
  | { kind: "issues_new"; fullName: string; template?: string; title?: string; body?: string; labels?: string[] }
  | { kind: "issues_list"; fullName: string }
  | { kind: "pulls_list"; fullName: string }
  | { kind: "commit"; fullName: string; sha: string }
  | { kind: "releases"; fullName: string }
  | { kind: "actions"; fullName: string }
  | { kind: "discussions"; fullName: string; number?: number }
  | { kind: "branches_tags"; fullName: string; tab?: "branches" | "tags" }
  | { kind: "gist"; gistId: string }
  | { kind: "profile"; login: string }
  | { kind: "topic"; topic: string }

const RESERVED_TOP_PATHS = new Set([
  "about",
  "account",
  "apps",
  "blog",
  "codespaces",
  "collections",
  "contact",
  "copilot",
  "customer-stories",
  "dashboard",
  "enterprise",
  "events",
  "explore",
  "features",
  "gist",
  "issues",
  "join",
  "login",
  "logout",
  "marketplace",
  "new",
  "notifications",
  "organizations",
  "orgs",
  "pricing",
  "pulls",
  "readme",
  "search",
  "security",
  "sessions",
  "settings",
  "signup",
  "sponsors",
  "stars",
  "team",
  "topics",
  "trending",
  "watching",
])

function extractCandidateUrl(raw: string): string {
  const text = String(raw || "").trim()
  if (!text) return ""
  const urlMatch = text.match(
    /https?:\/\/(?:www\.)?(?:gist\.)?github\.com\/[^\s<>)"'，。、；！？（）【】「」『』《》]+/i
  )
  if (urlMatch) {
    let cleaned = urlMatch[0].replace(/[,;!?，。、；！？）》】」』]+$/, "")
    if (!/\/\.\.?$/.test(cleaned)) {
      cleaned = cleaned.replace(/\.$/, "")
    }
    return cleaned
  }
  return text
}

function safeDecodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function parseQueryParams(rawUrl: string): Record<string, string> {
  const qIdx = rawUrl.indexOf("?")
  if (qIdx < 0) return {}
  const query = rawUrl.slice(qIdx + 1).split("#")[0]
  const out: Record<string, string> = {}
  for (const part of query.split("&")) {
    if (!part) continue
    const eq = part.indexOf("=")
    const key = safeDecodeSegment(eq >= 0 ? part.slice(0, eq) : part).toLowerCase()
    const val = safeDecodeSegment((eq >= 0 ? part.slice(eq + 1) : "").replace(/\+/g, " "))
    if (key) out[key] = val
  }
  return out
}

const GIST_RESERVED_SEGS = new Set([
  "archive",
  "discover",
  "download",
  "forked",
  "forks",
  "join",
  "login",
  "logout",
  "mine",
  "new",
  "public",
  "raw",
  "revisions",
  "search",
  "settings",
  "signup",
  "stargazers",
  "starred",
])

function isLikelyGistId(seg: string): boolean {
  return /^(?:[0-9a-f]{16,64}|\d{1,20})$/i.test(seg)
}

/** 从分享的 URL 或文本中识别可直达的 GitHub 目标页面 */
export function parseGitHubShareInput(raw: string): GitHubRouteTarget | null {
  const candidate = extractCandidateUrl(raw)
  if (!candidate) return null

  // 1. Gist URL: https://gist.github.com/[user/]<gistId>[/revisions|/raw|...]
  const gistHostMatch = candidate.match(/^https?:\/\/gist\.github\.com\/([^?#]+)/i)
  if (gistHostMatch) {
    const segs = gistHostMatch[1]
      .replace(/\/+$/, "")
      .split("/")
      .map((s) => safeDecodeSegment(s.trim()))
      .filter(Boolean)
    if (segs.length === 0 || segs.some((s) => s === "." || s === "..")) return null

    const first = segs[0]
    const firstLower = first.toLowerCase()
    if (segs.length === 1) {
      if (isLikelyGistId(first)) {
        return { kind: "gist", gistId: first }
      }
      if (!GIST_RESERVED_SEGS.has(firstLower) && !RESERVED_TOP_PATHS.has(firstLower)) {
        return { kind: "profile", login: first }
      }
      return null
    }

    // 无 owner 的两段/多段子路径，如 https://gist.github.com/<gistId>/revisions
    if (isLikelyGistId(first)) {
      return { kind: "gist", gistId: first }
    }

    // 带 owner 的路径，如 https://gist.github.com/<user>/<gistId>[/revisions]
    const second = segs[1]
    const secondLower = second.toLowerCase()
    if (
      !GIST_RESERVED_SEGS.has(firstLower) &&
      !RESERVED_TOP_PATHS.has(firstLower) &&
      !GIST_RESERVED_SEGS.has(secondLower) &&
      isLikelyGistId(second)
    ) {
      return { kind: "gist", gistId: second }
    }
    return null
  }

  // 2. GitHub 主站 URL
  const ghMatch = candidate.match(/^https?:\/\/(?:www\.)?github\.com\/([^?#]+)/i)
  if (ghMatch) {
    const segs = ghMatch[1]
      .replace(/\/+$/, "")
      .split("/")
      .map((s) => safeDecodeSegment(s.trim()))
      .filter(Boolean)
    if (segs.length === 0) return null

    if (segs.some((s) => s === "." || s === "..")) return null
    if (segs[0].toLowerCase() === "topics" && segs[1]) {
      return { kind: "topic", topic: segs[1].toLowerCase() }
    }
    if (RESERVED_TOP_PATHS.has(segs[0].toLowerCase())) return null

    // 仅用户名/组织名
    if (segs.length === 1) {
      return { kind: "profile", login: segs[0] }
    }

    const owner = segs[0]
    const repo = segs[1].replace(/\.git$/i, "")
    if (!owner || !repo) return null
    const fullName = `${owner}/${repo}`

    const sub = (segs[2] || "").toLowerCase()
    if ((sub === "issues" || sub === "pull" || sub === "pulls") && segs[3]) {
      // 兼容仓库作者误把全角标点紧跟在编号后写进链接的情况（如 /issues/620；55V2）
      const numMatch = segs[3].match(/^(\d+)(?:[^A-Za-z0-9_-].*)?$/)
      if (numMatch) {
        return { kind: "issue_or_pr", fullName, number: Number(numMatch[1]) }
      }
    }
    if (sub === "issues" && (segs[3] || "").toLowerCase() === "new") {
      const qs = parseQueryParams(candidate)
      const labels = qs.labels
        ? qs.labels.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined
      return {
        kind: "issues_new",
        fullName,
        template: qs.template || undefined,
        title: qs.title || undefined,
        body: qs.body || undefined,
        labels: labels && labels.length > 0 ? labels : undefined,
      }
    }
    if (sub === "issues" && segs.length === 3) {
      return { kind: "issues_list", fullName }
    }
    if ((sub === "pulls" || sub === "pull") && segs.length === 3) {
      return { kind: "pulls_list", fullName }
    }
    if (sub === "commit" && segs[3] && /^[0-9a-f]{7,40}$/i.test(segs[3])) {
      return { kind: "commit", fullName, sha: segs[3] }
    }
    if (sub === "releases") {
      return { kind: "releases", fullName }
    }
    if (sub === "actions") {
      return { kind: "actions", fullName }
    }
    if (sub === "discussions") {
      const num = segs[3] && /^\d+$/.test(segs[3]) ? Number(segs[3]) : undefined
      return { kind: "discussions", fullName, number: num }
    }
    if (sub === "branches" || sub === "tags") {
      return { kind: "branches_tags", fullName, tab: sub }
    }
    return { kind: "repo", fullName }
  }

  // 3. 裸 owner/repo 文本（严格拒绝 . 与 .. 路径穿越段）
  const bareRepo = candidate.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "")
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(bareRepo)) {
    const [bOwner, bName] = bareRepo.split("/")
    if (bOwner !== "." && bOwner !== ".." && bName !== "." && bName !== "..") {
      return { kind: "repo", fullName: bareRepo }
    }
  }

  return null
}
