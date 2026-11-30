/**
 * utils/githubUrlRouter.ts - 解析从 iOS 分享菜单 / Shortcuts 传入的 GitHub 链接或文本
 */

export type GitHubRouteTarget =
  | { kind: "repo"; fullName: string }
  | { kind: "issue_or_pr"; fullName: string; number: number }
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
  const urlMatch = text.match(/https?:\/\/(?:www\.)?(?:gist\.)?github\.com\/[^\s<>)"']+/i)
  if (urlMatch) return urlMatch[0].replace(/[.,;!?]+$/, "")
  return text
}

function safeDecodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

/** 从分享的 URL 或文本中识别可直达的 GitHub 目标页面 */
export function parseGitHubShareInput(raw: string): GitHubRouteTarget | null {
  const candidate = extractCandidateUrl(raw)
  if (!candidate) return null

  // 1. Gist URL: https://gist.github.com/[user/]<gistId>
  const gistMatch = candidate.match(
    /^https?:\/\/gist\.github\.com\/(?:[^/?#]+\/)?([a-f0-9]{8,64}|[a-zA-Z0-9_-]{12,64})(?:[/?#]|$)/i
  )
  if (gistMatch) {
    return { kind: "gist", gistId: gistMatch[1] }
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
    if ((sub === "issues" || sub === "pull" || sub === "pulls") && segs[3] && /^\d+$/.test(segs[3])) {
      return { kind: "issue_or_pr", fullName, number: Number(segs[3]) }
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

  // 3. 裸 owner/repo 文本
  const bareRepo = candidate.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "")
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(bareRepo)) {
    return { kind: "repo", fullName: bareRepo }
  }

  return null
}
