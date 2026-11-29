/**
 * services/authStore.ts - GitHub Token 与账号验证状态管理
 *
 * 职责：
 *  1. GitHub PAT 的系统 Keychain 存取
 *  2. Token 验证成功的 GitHub 用户信息持久化到 Storage private 域，Token 变更/清除时自动作废
 */

import {
  KC_TOKEN_KEY,
  KC_USERNAME_KEY,
  GITHUB_DEFAULT_USERNAME,
} from "../constants/auth"
import { readGithubUser, writeGithubUser } from "./storage"
import type { VerifiedGithubUser } from "../types/git"

/** 是否已配置 token */
export function hasToken(): boolean {
  return Keychain.contains(KC_TOKEN_KEY)
}

/** 读取 token（未配置返回 null） */
export function getToken(): string | null {
  return Keychain.get(KC_TOKEN_KEY)
}

/** 保存 token（用户名默认 x-access-token，可覆盖） */
export function setToken(token: string, username?: string): void {
  const tokenSaved = Keychain.set(KC_TOKEN_KEY, token)
  const usernameSaved = Keychain.set(
    KC_USERNAME_KEY,
    username || GITHUB_DEFAULT_USERNAME
  )
  if (!tokenSaved || !usernameSaved) {
    if (tokenSaved) Keychain.remove(KC_TOKEN_KEY)
    if (usernameSaved) Keychain.remove(KC_USERNAME_KEY)
    throw new Error("GitHub Token 保存到 Keychain 失败")
  }
  // 凭据已更换，旧的验证结果作废
  writeGithubUser(null)
}

/** 清除 token */
export function clearToken(): void {
  const tokenRemoved =
    !Keychain.contains(KC_TOKEN_KEY) || Keychain.remove(KC_TOKEN_KEY)
  const usernameRemoved =
    !Keychain.contains(KC_USERNAME_KEY) || Keychain.remove(KC_USERNAME_KEY)
  if (!tokenRemoved || !usernameRemoved) {
    throw new Error("GitHub Token 从 Keychain 清除失败")
  }
  writeGithubUser(null)
}

/** 读取 Token 上次验证成功的 GitHub 用户（未验证/已作废返回 null） */
export function getVerifiedUser(): VerifiedGithubUser | null {
  return readGithubUser()
}

/** 保存 Token 验证成功的 GitHub 用户（传 null 清除），供设置页重进时恢复验证状态 */
export function saveVerifiedUser(user: VerifiedGithubUser | null): void {
  writeGithubUser(user)
}
