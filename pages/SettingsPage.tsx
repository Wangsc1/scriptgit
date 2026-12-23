/**
 * pages/SettingsPage.tsx - 设置页（v2.35 现代 iOS 卡片风 UI）
 *
 * - 顶部 Apple ID 风格账号名片卡：大头像、连接状态胶囊、三格数据概览、一键跳转个人主页，以及等宽双按钮（重验 / 更换 Token）
 * - 独立 FormSheet 配置/更换 Token（支持剪贴板一键粘贴与快捷跳转 GitHub 创建 Classic Token）
 * - 统一圆角彩色底块图标分组：凭据与安全、存储与同步、关于 scriptgit（支持应用内直达本仓库）
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Navigation,
  Path,
  ProgressView,
  RoundedRectangle,
  Script,
  Section,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
  Widget,
  ZStack,
  useEffect,
  useRef,
  useState,
  type VirtualNode,
} from "scripting"
import { ListBackdrop } from "../components/ListBackdrop"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { AvatarView } from "../components/AvatarView"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import {
  clearToken,
  getToken,
  getVerifiedUser,
  hasToken,
  saveVerifiedUser,
  setToken,
} from "../services/authStore"
import {
  checkTokenValidity,
  clearGitHubApiCaches,
} from "../api/githubApi"
import {
  clearRemoteCaches,
  readCachedGists,
  readCachedRepos,
  readCachedStarredRepos,
} from "../services/remoteStore"
import {
  resetPreloadState,
  startAppPreload,
  subscribeCacheReset,
  subscribePreload,
} from "../services/preloader"
import { MemberProfilePage } from "./RepoMorePages"

function reloadWidgetsSafely(): void {
  try {
    if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
      Widget.reloadAll()
    }
  } catch {
    // 忽略小组件刷新异常
  }
}
import { RepoDetailPage } from "./RepoDetailPage"
import type { GitHubRepo, VerifiedGithubUser } from "../types/git"
import { BRANCH, rootListStyle, CARD_BORDER, SOFT_BG } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

const CREATE_TOKEN_URL =
  "https://github.com/settings/tokens/new?description=scriptgit&scopes=repo,gist,notifications,user:follow,workflow"

type AlertState = { title: string; message: string } | null

function SettingIconRow({
  icon,
  title,
  subtitle,
  trailing,
  trailingNode,
  fgColor,
  bgColor,
  titleColor,
  showChevron = false,
}: {
  icon: string
  title: string
  subtitle?: string
  trailing?: string
  trailingNode?: VirtualNode
  fgColor: any
  bgColor: { light: string; dark: string }
  titleColor?: any
  showChevron?: boolean
}) {
  return (
    <HStack alignment="center" spacing={12} padding={{ vertical: 3 }}>
      <ZStack
        alignment="center"
        frame={{ width: 32, height: 32 }}
        background={<RoundedRectangle cornerRadius={8.5} fill={bgColor} />}
        fixedSize
      >
        <Image systemName={icon} font={14} fontWeight="semibold" foregroundStyle={fgColor} />
      </ZStack>
      <VStack alignment="leading" spacing={2}>
        <Text font={15} fontWeight="medium" foregroundStyle={titleColor ?? BRANCH.ink} lineLimit={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {subtitle}
          </Text>
        ) : null}
      </VStack>
      <Spacer minLength={6} />
      {trailingNode ?? (
        trailing ? (
          <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {trailing}
          </Text>
        ) : null
      )}
      {showChevron ? (
        <Image
          systemName="chevron.right"
          font={11}
          fontWeight="semibold"
          foregroundStyle={COLOR_TERTIARY_LABEL}
        />
      ) : null}
    </HStack>
  )
}

function StatMiniTile({ label, value }: { label: string; value: number }) {
  return (
    <VStack alignment="center" spacing={2} frame={{ maxWidth: "infinity" }}>
      <Text font={22} fontWeight="bold" foregroundStyle={BRANCH.heroInk} lineLimit={1} minimumScaleFactor={0.65}>
        {String(value)}
      </Text>
      <Text font={12} foregroundStyle={BRANCH.heroMuted} lineLimit={1}>{label}</Text>
    </VStack>
  )
}

function readLocalCounts() {
  return {
    repos: readCachedRepos().repos.length,
    starred: readCachedStarredRepos().length,
    gists: readCachedGists().length,
  }
}

export function SettingsPage() {
  const dismiss = Navigation.useDismiss()
  const scriptVersion = Script.metadata.version
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()

  const [token, setTokenState] = useState("")
  const [tokenConfigured, setTokenConfigured] = useState(false)
  const [githubUser, setGithubUser] = useState<VerifiedGithubUser | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [showTokenSheet, setShowTokenSheet] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)
  const [counts, setCounts] = useState(readLocalCounts)
  const [tokenCheck, setTokenCheck] = useState<{
    status: "checking" | "valid" | "invalid" | "error"
    message?: string
  } | null>(null)
  const [showClearAlert, setShowClearAlert] = useState(false)
  const [alertState, setAlertState] = useState<AlertState>(null)
  const [navTarget, setNavTarget] = useState<
    | { kind: "profile"; login: string; avatarUrl?: string }
    | { kind: "repo"; fullName: string }
    | null
  >(null)

  const tokenCheckSeq = useRef(0)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    void loadSettings()
    const unsubRepos = subscribePreload("repos", () => {
      if (aliveRef.current) setCounts(readLocalCounts())
    })
    const unsubGists = subscribePreload("gists", () => {
      if (aliveRef.current) setCounts(readLocalCounts())
    })
    const unsubReset = subscribeCacheReset(() => {
      if (!aliveRef.current) return
      setCounts(readLocalCounts())
      const configured = hasToken()
      setTokenConfigured(configured)
      setGithubUser(configured ? getVerifiedUser() : null)
    })
    return () => {
      aliveRef.current = false
      tokenCheckSeq.current++
      unsubRepos()
      unsubGists()
      unsubReset()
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
    setCounts(readLocalCounts())
    if (configured) {
      void runTokenCheck()
    }
  }

  async function runTokenCheck(notifyOnSuccess = false) {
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
      if (notifyOnSuccess) showToast(`Token 有效（@${next.login}）`, "success")
    } else if (result.status === "invalid") {
      setGithubUser(null)
      try { saveVerifiedUser(null) } catch { /* 忽略 */ }
      setTokenCheck({ status: "invalid", message: result.message })
      if (notifyOnSuccess) showToast("Token 无效：" + result.message, "error")
    } else {
      setTokenCheck({ status: "error", message: result.message })
      if (notifyOnSuccess) showToast("暂无法校验：" + result.message, "warning")
    }
  }

  function openTokenSheet() {
    setTokenState("")
    setSheetError(null)
    setShowTokenSheet(true)
  }

  async function handlePasteFromClipboard() {
    try {
      const pasted = await Pasteboard.getString()
      const clean = (pasted || "").trim()
      if (!clean) {
        setSheetError("剪贴板为空")
        return
      }
      setTokenState(clean)
      setSheetError(null)
    } catch {
      setSheetError("无法读取剪贴板内容")
    }
  }

  async function handleSaveToken() {
    const trimmed = token.trim()
    if (!trimmed) {
      setSheetError("请输入 GitHub Personal Access Token")
      return
    }
    const previousToken = getToken()
    const hadPreviousToken = Boolean(previousToken)
    const isSameToken = hadPreviousToken && previousToken === trimmed
    setVerifying(true)
    setSheetError(null)
    const seq = ++tokenCheckSeq.current
    try {
      // 先用候选 Token 独立请求 /user 校验，确认有效后再覆盖 Keychain 与清空旧账号缓存，避免输错点取消误清原登录态
      const result = await checkTokenValidity(trimmed)
      if (!aliveRef.current || seq !== tokenCheckSeq.current) return
      if (result.status === "valid") {
        const previousId = getVerifiedUser()?.id
        setToken(trimmed)
        if (!isSameToken) {
          clearGitHubApiCaches()
          clearRemoteCaches(Boolean(hadPreviousToken && previousId && previousId === result.user.id))
        }
        setTokenConfigured(true)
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
        reloadWidgetsSafely()
        setCounts(readLocalCounts())
        setTokenState("")
        setShowTokenSheet(false)
        showToast(`已登录 @${next.login}`, "success")
      } else if (result.status === "invalid") {
        setSheetError("Token 无效：" + result.message)
      } else {
        if (!hadPreviousToken) {
          setToken(trimmed)
          clearGitHubApiCaches()
          clearRemoteCaches()
          setTokenConfigured(true)
          resetPreloadState()
          setTokenCheck({ status: "error", message: result.message })
          setShowTokenSheet(false)
          showAlert("已保存，但暂无法校验", result.message)
        } else {
          setSheetError("暂无法联网校验新 Token（原账号与缓存已保留）：" + result.message)
        }
      }
    } catch (e: any) {
      if (aliveRef.current) setSheetError("保存失败：" + String(e?.message || e))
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
      reloadWidgetsSafely()
      setTokenConfigured(false)
      setGithubUser(null)
      setTokenCheck(null)
      setTokenState("")
      setCounts({ repos: 0, starred: 0, gists: 0 })
      showToast("已退出登录并清除 Token", "success")
    } catch (e: any) {
      showAlert("清除失败", String(e?.message || e))
    }
  }

  async function handleForceSync() {
    if (!tokenConfigured || syncing) return
    setSyncing(true)
    try {
      const token = getToken()
      const report = await startAppPreload(true, false)
      if (!aliveRef.current || token !== getToken()) return
      reloadWidgetsSafely()
      setCounts(readLocalCounts())
      if (!report || report.cancelled) showToast("同步已取消或被新请求替代", "warning")
      else if (!report.completed.length) showToast("同步未完成：请检查网络、权限或稍后重试", "error")
      else if (report.missing.length) showToast(`部分完成，未同步：${report.missing.join("、")}`, "warning", 5)
      else showToast("列表已刷新，Gist 和消息各同步前 50 条", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("同步失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setSyncing(false)
    }
  }

  function handleClearCaches() {
    clearGitHubApiCaches()
    clearRemoteCaches(true)
    resetPreloadState()
    reloadWidgetsSafely()
    setCounts({ repos: 0, starred: 0, gists: 0 })
    showToast("本地缓存已清空", "success")
  }

  async function handlePreviewWidget() {
    try {
      if (typeof Widget !== "undefined" && typeof Widget.preview === "function") {
        await Widget.preview({ family: "systemMedium" })
        return
      }
      showToast("当前 Scripting 版本不支持小组件预览", "warning")
    } catch (e: any) {
      if (aliveRef.current) {
        showToast("预览小组件失败：" + String(e?.message || e), "error")
      }
    }
  }

  function handleReloadWidgets() {
    reloadWidgetsSafely()
    showToast("已刷新桌面小组件", "success")
  }

  function openExternalUrl(url: string) {
    if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
      void Safari.openURL(url)
    }
  }

  const statusText =
    tokenCheck?.status === "checking"
      ? "校验中…"
      : tokenCheck?.status === "valid"
        ? "Token 有效"
        : tokenCheck?.status === "invalid"
          ? "无效或已过期"
          : tokenCheck?.status === "error"
            ? "暂无法校验"
            : tokenConfigured
              ? "已保存"
              : "未连接"

  const statusIcon =
    tokenCheck?.status === "valid"
      ? "checkmark.circle.fill"
      : tokenCheck?.status === "invalid"
        ? "exclamationmark.triangle.fill"
        : tokenCheck?.status === "error"
          ? "wifi.exclamationmark"
          : tokenCheck?.status === "checking"
            ? "arrow.triangle.2.circlepath"
            : "key.fill"

  const statusColor =
    tokenCheck?.status === "valid"
      ? COLOR_GREEN
      : tokenCheck?.status === "invalid"
        ? COLOR_RED
        : tokenCheck?.status === "error"
          ? COLOR_ORANGE
          : COLOR_SECONDARY_LABEL

  const statusBg =
    tokenCheck?.status === "valid"
      ? SOFT_BG.green
      : tokenCheck?.status === "invalid"
        ? SOFT_BG.red
        : tokenCheck?.status === "error"
          ? SOFT_BG.orange
          : SOFT_BG.gray

  const cacheSummary =
    counts.repos + counts.gists > 0
      ? `${counts.repos} 仓库 · ${counts.gists} Gist`
      : "暂无缓存"

  const renderProfileRepoDestination = (target: GitHubRepo) => (
    <RepoDetailPage key={target.fullName} fullName={target.fullName} initialRepo={target} />
  )

  return (
    <List
      {...rootListStyle}
      background={<ListBackdrop />}
      navigationTitle="设置"
      navigationBarTitleDisplayMode="inline"
      refreshable={async () => {
        if (tokenConfigured) await runTokenCheck(true)
        setCounts(readLocalCounts())
      }}
      toast={
        toastState
          ? {
              isPresented: toastPresented,
              onChanged: handleToastChanged,
              content: toastContent(toastState.message, toastState.type),
              duration: toastState.duration,
              position: "top",
            }
          : undefined
      }
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget?.kind === "profile" ? (
          <MemberProfilePage
            key={navTarget.login}
            login={navTarget.login}
            initialAvatarUrl={navTarget.avatarUrl}
            renderRepoDestination={renderProfileRepoDestination}
          />
        ) : navTarget?.kind === "repo" ? (
          <RepoDetailPage key={navTarget.fullName} fullName={navTarget.fullName} />
        ) : <Text />,
      }}
      sheet={{
        isPresented: showTokenSheet,
        onChanged: (presented: boolean) => {
          if (!presented && !verifying) {
            tokenCheckSeq.current++
            setShowTokenSheet(false)
            setSheetError(null)
          }
        },
        content: (
          <FormSheet
            navigationTitle={tokenConfigured ? "更换 GitHub Token" : "配置 GitHub Token"}
            confirmTitle={verifying ? "验证中…" : "保存并验证"}
            confirmDisabled={verifying || !token.trim()}
            interactiveDismissDisabled={verifying}
            error={sheetError}
            onCancel={() => {
              tokenCheckSeq.current++
              setShowTokenSheet(false)
              setSheetError(null)
            }}
            onConfirm={() => void handleSaveToken()}
          >
            <Section
              header={<Text>Personal Access Token</Text>}
              footer={
                <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  Token 仅保存在系统 Keychain 中，不会上传至任何第三方服务器。
                </Text>
              }
            >
              <FormRow
                label="Token"
                value={token}
                onChanged={setTokenState}
                prompt="ghp_... 或 github_pat_..."
                secure
              />
              <Button
                title="从剪贴板粘贴"
                systemImage="doc.on.clipboard"
                action={() => void handlePasteFromClipboard()}
                disabled={verifying}
              />
            </Section>
            <Section
              header={<Text>推荐权限（Scopes）</Text>}
              footer={
                <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  repo（仓库读写）、gist（代码片段）、notifications（消息通知）、user:follow（关注用户），按需勾选 workflow 与 delete_repo。
                </Text>
              }
            >
              <Button
                title="前往 GitHub 生成 Token"
                systemImage="safari"
                action={() => openExternalUrl(CREATE_TOKEN_URL)}
              />
            </Section>
          </FormSheet>
        ),
      }}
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
        title: showClearAlert ? "退出并清除 Token？" : alertState?.title ?? "",
        message: (
          <Text>
            {showClearAlert
              ? "清除后将退出当前 GitHub 账号并清空所有远端缓存，可随时重新配置。"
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
            <Button title="退出并清除" role="destructive" action={confirmClearToken} />
          </>
        ) : (
          <Button title="好" role="cancel" action={() => setAlertState(null)} />
        ),
      }}
    >
      {/* 顶部账号名片区 */}
      <Section>
        {githubUser ? (
          <VStack alignment="leading" spacing={14} padding={{ vertical: 8 }}
            listRowBackground={<RoundedRectangle cornerRadius={24} fill={BRANCH.hero} />}
          >
            <HStack spacing={6}>
              <Button
                buttonStyle="plain"
                contentShape={{ kind: "interaction", shape: "rect" }}
                action={() =>
                  setNavTarget({
                    kind: "profile",
                    login: githubUser.login,
                    avatarUrl: githubUser.avatarUrl,
                  })
                }
              >
                <HStack alignment="center" spacing={13}>
                  <AvatarView url={githubUser.avatarUrl} size={54} />
                  <VStack alignment="leading" spacing={5}>
                    <Text font={19} fontWeight="bold" foregroundStyle={BRANCH.heroInk} lineLimit={1}>
                      @{githubUser.login}
                    </Text>
                    <HStack alignment="center" spacing={6}>
                      <ZStack alignment="center" background={<Capsule fill={statusBg} />} fixedSize>
                        <HStack alignment="center" spacing={4} padding={{ horizontal: 8, vertical: 3 }}>
                          <Image systemName={statusIcon} font={10} fontWeight="semibold" foregroundStyle={statusColor as any} />
                          <Text font={11} fontWeight="semibold" foregroundStyle={statusColor as any} lineLimit={1}>
                            {statusText}
                          </Text>
                        </HStack>
                      </ZStack>
                      <Text font={11} foregroundStyle={BRANCH.heroMuted} lineLimit={1}>
                        查看个人主页
                      </Text>
                    </HStack>
                  </VStack>
                </HStack>
              </Button>
              <Spacer minLength={0} />
              <Button buttonStyle="plain" disabled={syncing || !tokenConfigured} action={() => void handleForceSync()}>
                <HStack spacing={4} padding={{ horizontal: 11, vertical: 8 }}
                  background={<Capsule fill={BRANCH.glass} />} foregroundStyle={BRANCH.heroInk} fixedSize>
                  {syncing ? <ProgressView /> : <Image systemName="arrow.clockwise" font={13} />}
                  <Text font={13} fontWeight="semibold">同步</Text>
                </HStack>
              </Button>
            </HStack>

            {tokenCheck?.message ? (
              <Text font={12} foregroundStyle={statusColor as any}>
                {tokenCheck.message}
              </Text>
            ) : null}

            <HStack spacing={8}>
              <StatMiniTile label="我的仓库" value={counts.repos} />
              <StatMiniTile label="已星标" value={counts.starred} />
              <StatMiniTile label="Gist" value={counts.gists} />
            </HStack>

            <HStack spacing={9}>
              <Button
                buttonStyle="plain"
                frame={{ maxWidth: "infinity" }}
                disabled={verifying || tokenCheck?.status === "checking"}
                action={() => void runTokenCheck(true)}
              >
                <HStack
                  alignment="center"
                  spacing={5}
                  padding={{ horizontal: 10, vertical: 9 }}
                  frame={{ maxWidth: "infinity" }}
                  background={<RoundedRectangle cornerRadius={10} fill={BRANCH.glass} />}
                  overlay={
                    <RoundedRectangle
                      cornerRadius={10}
                      stroke={{ shapeStyle: CARD_BORDER.pillIdle, strokeStyle: { lineWidth: 0.9 } }}
                    />
                  }
                >
                  <Spacer minLength={0} />
                  {tokenCheck?.status === "checking" ? (
                    <ProgressView />
                  ) : (
                    <Image systemName="checkmark.shield" font={13} fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
                  )}
                  <Text font={13} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {tokenCheck?.status === "checking" ? "校验中…" : "重新验证"}
                  </Text>
                  <Spacer minLength={0} />
                </HStack>
              </Button>

              <Button
                buttonStyle="plain"
                frame={{ maxWidth: "infinity" }}
                disabled={verifying}
                action={openTokenSheet}
              >
                <HStack
                  alignment="center"
                  spacing={5}
                  padding={{ horizontal: 10, vertical: 9 }}
                  frame={{ maxWidth: "infinity" }}
                  background={<RoundedRectangle cornerRadius={10} fill={BRANCH.glass} />}
                  overlay={
                    <RoundedRectangle
                      cornerRadius={10}
                      stroke={{
                        shapeStyle: CARD_BORDER.pillIdle,
                        strokeStyle: { lineWidth: 0.9 },
                      }}
                    />
                  }
                >
                  <Spacer minLength={0} />
                  <Image systemName="key.fill" font={13} fontWeight="semibold" foregroundStyle={BRANCH.heroInk} />
                  <Text font={13} fontWeight="semibold" foregroundStyle={BRANCH.heroInk} lineLimit={1}>
                    更换 Token
                  </Text>
                  <Spacer minLength={0} />
                </HStack>
              </Button>
            </HStack>
          </VStack>
        ) : (
          <VStack alignment="leading" spacing={12} padding={{ vertical: 8 }}
            listRowBackground={<RoundedRectangle cornerRadius={24} fill={BRANCH.hero} />}
          >
            <HStack alignment="center" spacing={13}>
              <ZStack
                alignment="center"
                frame={{ width: 52, height: 52 }}
                background={<RoundedRectangle cornerRadius={14} fill={SOFT_BG.blue} />}
                fixedSize
              >
                <Image systemName="person.crop.circle.badge.key.fill" font={24} foregroundStyle={COLOR_ACCENT} />
              </ZStack>
              <VStack alignment="leading" spacing={4}>
                <Text font={17} fontWeight="bold" foregroundStyle={COLOR_LABEL}>
                  连接 GitHub 账号
                </Text>
                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                  配置 Personal Access Token 后即可管理私有仓库、PR、Actions、Gist 与通知。
                </Text>
              </VStack>
            </HStack>
            {tokenCheck?.message ? (
              <Text font={12} foregroundStyle={statusColor as any}>
                {tokenCheck.message}
              </Text>
            ) : null}
            <Button
              buttonStyle="plain"
              frame={{ maxWidth: "infinity" }}
              action={openTokenSheet}
            >
              <HStack
                alignment="center"
                spacing={6}
                padding={{ vertical: 10 }}
                frame={{ maxWidth: "infinity" }}
                background={<RoundedRectangle cornerRadius={11} fill={BRANCH.ink} />}
              >
                <Spacer minLength={0} />
                <Image systemName="key.fill" font={13} fontWeight="semibold" foregroundStyle={BRANCH.surface} />
                <Text font={14} fontWeight="semibold" foregroundStyle={BRANCH.surface}>
                  {tokenConfigured ? "更新 GitHub Token" : "配置 GitHub Token"}
                </Text>
                <Spacer minLength={0} />
              </HStack>
            </Button>
          </VStack>
        )}
      </Section>

      {/* 凭据与安全 */}
      <Section header={<Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>凭据与安全</Text>}>
        <Button
          buttonStyle="plain"
          contentShape={{ kind: "interaction", shape: "rect" }}
          action={openTokenSheet}
        >
          <SettingIconRow
            icon="key.horizontal.fill"
            title="GitHub Token"
            subtitle="安全加密存储于系统 Keychain"
            trailingNode={
              <ZStack alignment="center" background={<Capsule fill={statusBg} />} fixedSize>
                <Text
                  font={11}
                  fontWeight="semibold"
                  foregroundStyle={statusColor as any}
                  padding={{ horizontal: 8, vertical: 2 }}
                >
                  {statusText}
                </Text>
              </ZStack>
            }
            fgColor={COLOR_ACCENT}
            bgColor={SOFT_BG.blue}
            showChevron
          />
        </Button>

        <Button
          buttonStyle="plain"
          contentShape={{ kind: "interaction", shape: "rect" }}
          action={() => openExternalUrl(CREATE_TOKEN_URL)}
        >
          <SettingIconRow
            icon="safari.fill"
            title="前往 GitHub 申请 Token"
            subtitle="自动预选 repo、gist、notifications 等推荐权限"
            fgColor={BRANCH.purple}
            bgColor={SOFT_BG.purple}
            showChevron
          />
        </Button>

        {tokenConfigured ? (
          <Button
            buttonStyle="plain"
            contentShape={{ kind: "interaction", shape: "rect" }}
            disabled={verifying}
            action={() => setShowClearAlert(true)}
          >
            <SettingIconRow
              icon="rectangle.portrait.and.arrow.right"
              title="退出登录并清除 Token"
              subtitle="移除本地 Keychain 凭据与全部缓存"
              fgColor={COLOR_RED}
              bgColor={SOFT_BG.red}
              titleColor={COLOR_RED}
            />
          </Button>
        ) : null}
      </Section>

      {/* 存储与同步 */}
      <Section header={<Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>存储与同步</Text>}>
        {tokenConfigured ? (
          <Button
            buttonStyle="plain"
            contentShape={{ kind: "interaction", shape: "rect" }}
            disabled={syncing}
            action={() => void handleForceSync()}
          >
            <SettingIconRow
              icon="arrow.triangle.2.circlepath"
              title={syncing ? "正在同步…" : "立即同步远端数据"}
              subtitle="刷新仓库、星标及 Gist 和消息首批数据"
              trailingNode={syncing ? <ProgressView /> : undefined}
              fgColor={BRANCH.accent}
              bgColor={SOFT_BG.green}
            />
          </Button>
        ) : null}

        <Button
          buttonStyle="plain"
          contentShape={{ kind: "interaction", shape: "rect" }}
          action={handleClearCaches}
        >
          <SettingIconRow
            icon="trash.fill"
            title="清理本地缓存"
            subtitle="保留置顶、收藏、搜索历史和登录凭据"
            trailing={cacheSummary}
            fgColor={COLOR_ORANGE}
            bgColor={SOFT_BG.orange}
          />
        </Button>
      </Section>

      {/* 桌面小组件 */}
      <Section header={<Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>桌面小组件</Text>}>
        <Button
          buttonStyle="plain"
          contentShape={{ kind: "interaction", shape: "rect" }}
          action={() => void handlePreviewWidget()}
        >
          <SettingIconRow
            icon="rectangle.on.rectangle.angled"
            title="预览桌面小组件"
            subtitle="实时查看小号、中号、大号与锁屏效果"
            fgColor={COLOR_ACCENT}
            bgColor={SOFT_BG.blue}
            showChevron
          />
        </Button>

        <Button
          buttonStyle="plain"
          contentShape={{ kind: "interaction", shape: "rect" }}
          action={handleReloadWidgets}
        >
          <SettingIconRow
            icon="arrow.clockwise.circle.fill"
            title="立即刷新桌面小组件"
            subtitle="将当前仓库、置顶与未读数同步到桌面"
            fgColor={BRANCH.accent}
            bgColor={SOFT_BG.green}
          />
        </Button>
      </Section>

      {/* 关于 */}
      <Section header={<Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>关于 scriptgit</Text>}>
        <HStack alignment="center" spacing={12} padding={{ vertical: 3 }}>
          <Image
            filePath={Path.join(Script.directory, "assets", "icon-84.png")}
            resizable
            scaleToFit
            frame={{ width: 32, height: 32 }}
            clipShape={{ type: "rect", cornerRadius: 8.5, style: "continuous" }}
          />
          <VStack alignment="leading" spacing={2}>
            <Text font={16} fontWeight="bold" foregroundStyle={COLOR_LABEL}>
              scriptgit
            </Text>
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
              纯远端 GitHub 客户端
            </Text>
          </VStack>
          <Spacer />
          <ZStack alignment="center" background={<Capsule fill={SOFT_BG.gray} />} fixedSize>
            <Text
              font={12}
              fontWeight="semibold"
              foregroundStyle={COLOR_SECONDARY_LABEL}
              padding={{ horizontal: 9, vertical: 3 }}
            >
              v{scriptVersion}
            </Text>
          </ZStack>
        </HStack>

        <Button
          buttonStyle="plain"
          contentShape={{ kind: "interaction", shape: "rect" }}
          action={() => setNavTarget({ kind: "repo", fullName: "Wangsc1/scriptgit" })}
        >
          <SettingIconRow
            icon="chevron.left.forwardslash.chevron.right"
            title="项目仓库"
            subtitle="Wangsc1/scriptgit"
            fgColor={BRANCH.purple}
            bgColor={SOFT_BG.purple}
            showChevron
          />
        </Button>

        <SettingIconRow
          icon="lock.shield.fill"
          title="隐私与存储"
          subtitle="零中间服务器，直连 api.github.com"
          trailing="Keychain"
          fgColor={BRANCH.accent}
          bgColor={SOFT_BG.green}
        />
      </Section>
    </List>
  )
}
