/**
 * types/git.ts - GitHub 用户与仓库核心类型契约
 */

/** GitHub 用户信息 */
export interface GitHubUser {
  id?: number
  login: string
  name: string | null
  avatarUrl: string
  bio: string | null
  publicRepos: number
  followers: number
}

/** Token 验证成功后缓存的 GitHub 用户（设置页与权限判断用，非敏感） */
export interface VerifiedGithubUser {
  id?: number
  login: string
  avatarUrl: string
}

/** GitHub fork 的直接上游仓库 */
export interface GitHubRepoParent {
  fullName: string
  url: string
  defaultBranch: string
}

/** GitHub 仓库（纯远端客户端展示与管理） */
export interface GitHubRepo {
  name: string
  fullName: string
  url: string // clone 地址
  htmlUrl?: string
  ownerLogin?: string
  ownerAvatarUrl?: string
  private: boolean
  description: string | null
  defaultBranch: string
  updatedAt: string
  pushedAt?: string
  stargazersCount: number
  forksCount?: number
  subscribersCount?: number
  openIssuesCount?: number
  language?: string | null
  topics?: string[]
  license?: {
    key: string
    name: string
    spdxId: string | null
  } | null
  archived?: boolean
  homepage?: string | null
  fork: boolean
  /** 当前认证用户对该仓库的权限（仓库详情与本人仓库列表接口返回） */
  permissions?: {
    admin: boolean
    push: boolean
    pull: boolean
  }
  /** 仓库详情接口才返回；列表中的 fork 需按需补查 */
  parent?: GitHubRepoParent
}
