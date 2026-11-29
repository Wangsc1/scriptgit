/**
 * services/storage.ts - 已验证 GitHub 用户缓存存储封装
 *
 * 基于 Scripting 的 Storage API（private 域），与小组件共享同一脚本域。
 * 键名前缀保持兼容，升级后自动保留已有登录缓存。
 */

import type { VerifiedGithubUser } from "../types/git"

const PREFIX = "gitgit."

export const STORAGE_KEYS = {
  /** Token 验证成功的 GitHub 用户（非敏感缓存；token 变更时作废） */
  githubUser: PREFIX + "githubUser",
} as const

/** 读取 Token 上次验证成功的 GitHub 用户（未验证过返回 null）；兼容旧版纯用户名缓存 */
export function readGithubUser(): VerifiedGithubUser | null {
  const raw = Storage.get<unknown>(STORAGE_KEYS.githubUser)
  if (typeof raw === "string") {
    return raw ? { login: raw, avatarUrl: "" } : null
  }
  if (raw && typeof raw === "object") {
    const login = String((raw as VerifiedGithubUser).login || "")
    if (!login) return null
    return {
      login,
      id: Number.isSafeInteger((raw as VerifiedGithubUser).id)
        ? (raw as VerifiedGithubUser).id
        : undefined,
      avatarUrl: String((raw as VerifiedGithubUser).avatarUrl || ""),
    }
  }
  return null
}

/** 保存已验证的 GitHub 用户；传 null 清除（token 变更/清除时调用） */
export function writeGithubUser(user: VerifiedGithubUser | null): void {
  if (user == null) {
    Storage.remove(STORAGE_KEYS.githubUser)
    return
  }
  if (!Storage.set(STORAGE_KEYS.githubUser, user)) {
    throw new Error("GitHub 用户保存失败")
  }
}
