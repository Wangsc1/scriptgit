/**
 * pages/SettingsPage.tsx - 设置页（v2.0 纯远端版）
 *
 * 配置 GitHub Personal Access Token（Keychain 存储）、验证账号身份、清理远端缓存及版本展示。
 */

import {
  Button,
  HStack,
  Image,
  List,
  Navigation,
  Script,
  Section,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { FormRow } from "../components/FormRow"
import { AvatarView } from "../components/AvatarView"
import {
  clearToken,
  getVerifiedUser,
  hasToken,
  saveVerifiedUser,
  setToken,
} from "../services/authStore"
import {
  checkTokenValidity,
  clearGitHubApiCaches,
} from "../api/githubApi"
import { clearRemoteCaches } from "../services/remoteStore"
import { resetPreloadState, startAppPreload } from "../services/preloader"
import type { VerifiedGithubUser } from "../types/git"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type AlertState = { title: string; message: string } | null

export function SettingsPage() {
  const dismiss = Navigation.useDismiss()
  const scriptVersion = Script.metadata.version
  const [token, setTokenState] = useState("")
  const [tokenConfigured, setTokenConfigured] = useState(false)
  const [githubUser, setGithubUser] = useState<VerifiedGithubUser | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [tokenCheck, setTokenCheck] = useState<{
    status: "checking" | "valid" | "invalid" | "error"
    message?: string
  } | null>(null)
  const [showClearAlert, setShowClearAlert] = useState(false)
  const [alertState, setAlertState] = useState<AlertState>(null)

  const tokenCheckSeq = useRef(0)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    void loadSettings()
    return () => {
      aliveRef.current = false
      tokenCheckSeq.current++
    }
  }, [])

  function showAlert(title: string, message: string) {
    setAlertState({ title, message })
  }

  async function loadSettings() {
    const configured = hasToken()
    setTokenConfigured(configured)
    const verified = configured ? getVerifiedUser() : null
    setGithubUser(verified)
    if (configured) {
      void runTokenCheck()
    }
  }

  async function runTokenCheck() {
    const seq = ++tokenCheckSeq.current
    setTokenCheck({ status: "checking" })
    const result = await checkTokenValidity()
    if (!aliveRef.current || seq !== tokenCheckSeq.current) return
    if (result.status === "valid") {
      const next = {
        login: result.user.login,
        id: result.user.id,
        avatarUrl: result.user.avatarUrl || "",
      }
      setGithubUser(next)
      setTokenCheck({ status: "valid" })
      try { saveVerifiedUser(next) } catch { /* 忽略持久化异常 */ }
    } else if (result.status === "invalid") {
      setGithubUser(null)
      try { saveVerifiedUser(null) } catch { /* 忽略 */ }
      setTokenCheck({ status: "invalid", message: result.message })
    } else {
      setTokenCheck({ status: "error", message: result.message })
    }
  }

  async function handleSaveToken() {
    const trimmed = token.trim()
    if (!trimmed) {
      showAlert("scriptgit", "请输入 Token")
      return
    }
    clearGitHubApiCaches()
    clearRemoteCaches()
    setVerifying(true)
    const seq = ++tokenCheckSeq.current
    try {
      setToken(trimmed)
      resetPreloadState()
      if (!aliveRef.current || seq !== tokenCheckSeq.current) return
      setTokenConfigured(true)
      setTokenState("")
      const result = await checkTokenValidity()
      if (!aliveRef.current || seq !== tokenCheckSeq.current) return
      if (result.status === "valid") {
        const next = {
          login: result.user.login,
          id: result.user.id,
          avatarUrl: result.user.avatarUrl || "",
        }
        setGithubUser(next)
        setTokenCheck({ status: "valid" })
        try { saveVerifiedUser(next) } catch { /* 忽略 */ }
        resetPreloadState()
        void startAppPreload(true)
        showAlert("验证成功", `已登录 GitHub 账号 @${next.login}`)
      } else if (result.status === "invalid") {
        setGithubUser(null)
        setTokenCheck({ status: "invalid", message: result.message })
        showAlert("Token 无效", result.message)
      } else {
        setTokenCheck({ status: "error", message: result.message })
        showAlert("已保存，但暂无法校验", result.message)
      }
    } catch (e: any) {
      if (aliveRef.current) showAlert("保存失败", String(e?.message || e))
    } finally {
      if (aliveRef.current) setVerifying(false)
    }
  }

  function confirmClearToken() {
    setShowClearAlert(false)
    tokenCheckSeq.current++
    try {
      clearToken()
      clearGitHubApiCaches()
      clearRemoteCaches()
      resetPreloadState()
      setTokenConfigured(false)
      setGithubUser(null)
      setTokenCheck(null)
      setTokenState("")
      showAlert("已清除", "GitHub Token 与本地缓存已移除。")
    } catch (e: any) {
      showAlert("清除失败", String(e?.message || e))
    }
  }

  function handleClearCaches() {
    clearGitHubApiCaches()
    clearRemoteCaches()
    resetPreloadState()
    showAlert("缓存已清理", "仓库、Gist、消息与详情缓存已清空，返回首页下拉即可重新拉取。")
  }

  const statusText =
    tokenCheck?.status === "checking"
      ? "校验中…"
      : tokenCheck?.status === "valid"
        ? "有效"
        : tokenCheck?.status === "invalid"
          ? "无效或已过期"
          : tokenCheck?.status === "error"
            ? "无法校验"
            : tokenConfigured
              ? "已保存"
              : "未配置"

  const statusColor =
    tokenCheck?.status === "valid"
      ? COLOR_GREEN
      : tokenCheck?.status === "invalid"
        ? COLOR_RED
        : tokenCheck?.status === "error"
          ? COLOR_ORANGE
          : COLOR_SECONDARY_LABEL

  return (
    <List
      navigationTitle="设置"
      navigationBarTitleDisplayMode="large"
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button action={dismiss}>
              <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
            </Button>
          </ToolbarItem>
        </Toolbar>
      }
      alert={{
        title: showClearAlert ? "清除 GitHub Token？" : alertState?.title ?? "",
        message: (
          <Text>
            {showClearAlert
              ? "清除后将退出当前 GitHub 账号并清空远端缓存，可随时重新配置。"
              : alertState?.message ?? ""}
          </Text>
        ),
        isPresented: showClearAlert || alertState !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            setShowClearAlert(false)
            setAlertState(null)
          }
        },
        actions: showClearAlert ? (
          <>
            <Button title="取消" role="cancel" action={() => setShowClearAlert(false)} />
            <Button title="清除" role="destructive" action={confirmClearToken} />
          </>
        ) : (
          <Button title="好" role="cancel" action={() => setAlertState(null)} />
        ),
      }}
    >
      <Section
        header={<Text>GitHub 账号与 Token</Text>}
        footer={
          <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
            建议授予 repo、gist、workflow（如需管理 Actions）和 delete_repo（如需删仓）权限。Token 仅保存在系统 Keychain 中。
          </Text>
        }
      >
        {githubUser ? (
          <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
            <AvatarView url={githubUser.avatarUrl} size={34} />
            <VStack alignment="leading" spacing={2}>
              <Text font={16} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                @{githubUser.login}
              </Text>
              <Text font="caption" foregroundStyle={statusColor}>
                Token 状态：{statusText}
                {tokenCheck?.message ? `（${tokenCheck.message}）` : ""}
              </Text>
            </VStack>
            <Spacer />
            <Button title="重验" action={() => void runTokenCheck()} disabled={verifying || tokenCheck?.status === "checking"} />
          </HStack>
        ) : (
          <HStack>
            <Text foregroundStyle={COLOR_LABEL}>Token 状态</Text>
            <Spacer />
            <Text foregroundStyle={statusColor}>{statusText}</Text>
          </HStack>
        )}

        <FormRow
          label="新 Token"
          value={token}
          onChanged={setTokenState}
          prompt="ghp_... 或 github_pat_..."
          secure
        />

        <Button
          title={verifying ? "验证保存中…" : "保存并验证 Token"}
          systemImage="checkmark.shield"
          action={() => void handleSaveToken()}
          disabled={verifying || !token.trim()}
        />

        {tokenConfigured ? (
          <Button
            title="清除已保存的 Token"
            role="destructive"
            systemImage="trash"
            action={() => setShowClearAlert(true)}
            disabled={verifying}
          />
        ) : null}
      </Section>

      <Section header={<Text>缓存与存储</Text>}>
        <Button
          title="清理远端缓存"
          systemImage="arrow.clockwise"
          action={handleClearCaches}
        />
      </Section>

      <Section header={<Text>关于 scriptgit</Text>}>
        <HStack>
          <Text foregroundStyle={COLOR_LABEL}>当前版本</Text>
          <Spacer />
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>v{scriptVersion}</Text>
        </HStack>
        <HStack>
          <Text foregroundStyle={COLOR_LABEL}>工作模式</Text>
          <Spacer />
          <Text foregroundStyle={COLOR_ACCENT}>纯远端 GitHub 客户端</Text>
        </HStack>
      </Section>
    </List>
  )
}
