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

let credentialGeneration = 0

/** 多步远端写入必须由发起操作的同一登录会话完成。 */
export function guardAccount() {
  const generation = credentialGeneration
  const token = getToken()
  return () => {
    if (generation !== credentialGeneration || getToken() !== token) {
      throw new Error("登录账号已变化，后续操作已停止，请核对远端状态")
    }
  }
}

/** 保存 token（用户名默认 x-access-token，可覆盖） */
export function setToken(token: string, username?: string): void {
  replaceCredentials(token, username || GITHUB_DEFAULT_USERNAME)
}

function replaceCredentials(token: string | null, username: string | null) {
  const previous = [KC_USERNAME_KEY, KC_TOKEN_KEY].map(key => ({ key, value: Keychain.get(key) }))
  function write(key: string, value: string | null) {
    if (Keychain.get(key) === value) return true
    return value == null ? Keychain.remove(key) : Keychain.set(key, value)
  }
  try {
    if (!write(KC_USERNAME_KEY, username) || !write(KC_TOKEN_KEY, token)) throw new Error()
    credentialGeneration++
    writeGithubUser(null)
  } catch {
    let restored = true
    for (const { key, value } of previous.reverse()) {
      try { if (!write(key, value)) restored = false } catch { restored = false }
    }
    throw new Error(restored ? "Keychain 写入失败，原凭据已保留" : "Keychain 恢复失败，请核对登录状态并重新配置")
  }
}

export function clearToken(): void {
  replaceCredentials(null, null)
}

/** 读取 Token 上次验证成功的 GitHub 用户（未验证/已作废返回 null） */
export function getVerifiedUser(): VerifiedGithubUser | null {
  return readGithubUser()
}

/** 保存 Token 验证成功的 GitHub 用户（传 null 清除），供设置页重进时恢复验证状态 */
export function saveVerifiedUser(user: VerifiedGithubUser | null): void {
  writeGithubUser(user)
}
