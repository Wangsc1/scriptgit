const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { load } = require('./testHarness.cjs')

const keys = load('constants/auth.ts')
const keychain = new Map([[keys.KC_TOKEN_KEY, 'token-a']])
global.Keychain = {
  get: (k) => keychain.get(k) || null,
  contains: (k) => keychain.has(k),
  set: (k, v) => {
    keychain.set(k, v)
    return true
  },
  remove: (k) => keychain.delete(k),
}
const stored = new Map()
global.Storage = {
  get: (k) => stored.get(k),
  set: (k, v) => {
    stored.set(k, v)
    return true
  },
  remove: (k) => stored.delete(k),
}

const storage = load('services/storage.ts')
const auth = load('services/authStore.ts', {
  '../constants/auth': keys,
  './storage': storage,
})

// 旧版纯字符串登录名缓存兼容升级
stored.set(storage.STORAGE_KEYS.githubUser, 'legacy-user')
assert.deepEqual(storage.readGithubUser(), { login: 'legacy-user', avatarUrl: '' })

// 新版对象缓存持久化
auth.saveVerifiedUser({ login: 'Wangsc1', id: 789, avatarUrl: 'https://a' })
assert.deepEqual(auth.getVerifiedUser(), { login: 'Wangsc1', id: 789, avatarUrl: 'https://a' })

// 更换 Token 时自动清除旧验证用户缓存
auth.setToken('token-b')
assert.equal(auth.getToken(), 'token-b')
assert.equal(auth.getVerifiedUser(), null)

// 清除 Token 时同步清除验证用户缓存
auth.saveVerifiedUser({ login: 'next', id: 456, avatarUrl: '' })
auth.clearToken()
assert.equal(auth.hasToken(), false)
assert.equal(auth.getVerifiedUser(), null)

// 设置页不再包含旧手工 Git 身份配置，且保留用户 ID 持久化
const settings = fs.readFileSync(path.join(__dirname, '../pages/SettingsPage.tsx'), 'utf8')
assert.doesNotMatch(settings, /handleSaveIdentity|保存身份|header=\{<Text>Git 身份/)
assert.match(settings, /id: result\.user\.id/)

console.log('PASS authStore 与 storage：Keychain 存取、旧字符串缓存兼容、换/清 Token 自动作废已验证用户、移除 v1 本地身份死代码')
