/**
 * pages/RepoListPage.tsx - 纯远端 GitHub 仓库首页（v2.1）
 *
 * - 直接从 GitHub API 拉取本人仓库、点过星标的仓库与手动关注的外部仓库，缓存于本地 Storage 秒开
 * - 支持顶部四格概览（我的仓库 / 已星标 / 已置顶 / 私有）、原生液态玻璃分段筛选（全部 / 星标 / 置顶 / 私有）、关键词搜索
 * - 支持新建仓库、全局搜索 GitHub（仓库/人员/组织）、左滑置顶 / 取消星标 / 切换可见性 / 删除
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  Toolbar,
  ToolbarItem,
  VStack,
  ZStack,
  Widget,
  useEffect,
  useMemo,
  useRef,
  useState,
  type VirtualNode,
} from "scripting"
import type { GitHubRepo } from "../types/git"
import {
  createRepo,
  createRepoTextFile,
  deleteRepo,
  listAllMyRepos,
  listStarredRepos,
  unstarRepo,
  updateRepoSettings,
} from "../api/githubApi"
import { hasToken, getVerifiedUser } from "../services/authStore"
import {
  readBookmarkedRepos,
  readCachedRepos,
  readCachedStarredRepos,
  readPinnedRepos,
  removeBookmarkedRepo,
  removePinnedRepo,
  renamePinnedAndBookmarkedRepo,
  togglePinnedRepo,
  upsertBookmarkedRepo,
  writeCachedRepos,
  writeCachedStarredRepos,
} from "../services/remoteStore"
import {
  beginPageSync,
  isPreloadFresh,
  isPreloadInFlight,
  markChannelSynced,
  subscribeCacheReset,
  subscribePreload,
  warmHomeRepos,
} from "../services/preloader"
import { deleteRepoSnapshot, prefetchRepoReadmeHtml } from "../services/detailCache"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { ForkIcon } from "../components/ForkIcon"
import { FormSheet } from "../components/FormSheet"
import { FormRow } from "../components/FormRow"
import { LanguageDot } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useObservableField } from "../hooks/useObservableField"
import { useToast } from "../hooks/useToast"
import { RepoDetailPage } from "./RepoDetailPage"
import { GitHubSearchPage } from "./GitHubSearchPage"
import { relativeTime } from "../utils/format"
import { canAdminRepo } from "../utils/github"
import {
  ACTIVE_BORDER,
  CARD_BORDER,
  SOFT_BG,
  formatCompactCount,
} from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

type RepoFilter = "all" | "starred" | "pinned" | "private"

function sameFullName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function mergeRepos(...groups: GitHubRepo[][]): GitHubRepo[] {
  const map = new Map<string, GitHubRepo>()
  for (const list of groups) {
    for (const r of list) {
      const key = r.fullName.toLowerCase()
      if (!map.has(key)) map.set(key, r)
    }
  }
  return Array.from(map.values())
}

function safeRelativeUpdated(iso?: string): string {
  if (!iso) return ""
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return ""
  return relativeTime(iso)
}

function RepoPill({
  text,
  icon,
  iconNode,
  fgColor,
  bgColor,
}: {
  text: string
  icon?: string
  iconNode?: VirtualNode
  fgColor: string
  bgColor: { light: string; dark: string }
}) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      {iconNode || icon ? (
        <HStack alignment="center" spacing={3} padding={{ horizontal: 8, vertical: 3 }}>
          {iconNode ?? <Image systemName={icon!} font={10} foregroundStyle={fgColor as any} />}
          <Text font={11} fontWeight="medium" foregroundStyle={fgColor as any} lineLimit={1}>
            {text}
          </Text>
        </HStack>
      ) : (
        <Text
          font={11}
          fontWeight="medium"
          foregroundStyle={fgColor as any}
          lineLimit={1}
          padding={{ horizontal: 8, vertical: 3 }}
        >
          {text}
        </Text>
      )}
    </ZStack>
  )
}

function OverviewCard({
  myCount,
  starredCount,
  pinnedCount,
  privateCount,
  activeFilter,
  onSelectFilter,
}: {
  myCount: number
  starredCount: number
  pinnedCount: number
  privateCount: number
  activeFilter: RepoFilter
  onSelectFilter: (f: RepoFilter) => void
}) {
  const tiles: Array<{
    key: RepoFilter
    icon: string
    value: number
    title: string
    accent: any
    activeBg: { light: string; dark: string }
    activeBorder: { light: string; dark: string }
  }> = [
    { key: "all", icon: "folder.fill", value: myCount, title: "我的仓库", accent: COLOR_ACCENT, activeBg: SOFT_BG.blue, activeBorder: ACTIVE_BORDER.blue },
    { key: "starred", icon: "star.fill", value: starredCount, title: "已星标", accent: COLOR_ORANGE, activeBg: SOFT_BG.orange, activeBorder: ACTIVE_BORDER.orange },
    { key: "pinned", icon: "pin.fill", value: pinnedCount, title: "已置顶", accent: COLOR_GREEN, activeBg: SOFT_BG.green, activeBorder: ACTIVE_BORDER.green },
    { key: "private", icon: "lock.fill", value: privateCount, title: "私有", accent: COLOR_PURPLE, activeBg: SOFT_BG.purple, activeBorder: ACTIVE_BORDER.purple },
  ]
  return (
    <HStack alignment="center" spacing={8} padding={{ vertical: 4 }} frame={{ maxWidth: "infinity" }}>
      {tiles.map((item) => {
        const selected = activeFilter === item.key
        const hasValue = item.value > 0
        const fg = selected ? item.accent : hasValue ? COLOR_LABEL : COLOR_SECONDARY_LABEL
        const iconColor = selected || hasValue ? item.accent : COLOR_SECONDARY_LABEL
        const bg = selected ? item.activeBg : SOFT_BG.tile
        return (
          <Button
            key={item.key}
            buttonStyle="plain"
            frame={{ maxWidth: "infinity" }}
            action={() => onSelectFilter(item.key)}
          >
            <ZStack
              alignment="center"
              frame={{ maxWidth: "infinity" }}
              background={<RoundedRectangle cornerRadius={14} fill={bg} />}
              overlay={
                <RoundedRectangle
                  cornerRadius={14}
                  stroke={{
                    shapeStyle: selected ? item.activeBorder : CARD_BORDER.subtle,
                    strokeStyle: { lineWidth: selected ? 1.5 : 0.6 },
                  }}
                />
              }
            >
              <VStack alignment="center" spacing={4} padding={{ vertical: 11, horizontal: 4 }} frame={{ maxWidth: "infinity" }}>
                <HStack alignment="center" spacing={4}>
                  <Image systemName={item.icon} font={11} fontWeight="semibold" foregroundStyle={iconColor} />
                  <Text font={19} fontWeight="bold" foregroundStyle={fg} lineLimit={1}>
                    {String(item.value)}
                  </Text>
                </HStack>
                <Text
                  font={11}
                  fontWeight={selected ? "semibold" : "medium"}
                  foregroundStyle={selected ? item.accent : COLOR_SECONDARY_LABEL}
                  lineLimit={1}
                >
                  {item.title}
                </Text>
              </VStack>
            </ZStack>
          </Button>
        )
      })}
    </HStack>
  )
}

function RepoRow({
  repo,
  pinned,
  starred,
  currentLogin,
  forceFullName = false,
}: {
  repo: GitHubRepo
  pinned: boolean
  starred: boolean
  currentLogin: string
  forceFullName?: boolean
}) {
  const isOtherOwner = Boolean(
    repo.ownerLogin &&
      (!currentLogin || repo.ownerLogin.toLowerCase() !== currentLogin.toLowerCase())
  )
  const showOwner = forceFullName || isOtherOwner
  const updated = safeRelativeUpdated(repo.pushedAt || repo.updatedAt)
  const badgeIcon = repo.archived
    ? "archivebox.fill"
    : repo.private
      ? "lock.fill"
      : starred && forceFullName
        ? "star.fill"
        : "chevron.left.forwardslash.chevron.right"
  const badgeColor = repo.archived
    ? COLOR_SECONDARY_LABEL
    : repo.private
      ? COLOR_PURPLE
      : starred && forceFullName
        ? COLOR_ORANGE
        : COLOR_ACCENT
  const badgeBg = repo.archived
    ? SOFT_BG.gray
    : repo.private
      ? SOFT_BG.purple
      : starred && forceFullName
        ? SOFT_BG.orange
        : SOFT_BG.blue

  return (
    <HStack alignment="center" spacing={12} padding={{ vertical: 5 }}>
      {isOtherOwner && repo.ownerAvatarUrl ? (
        <AvatarView url={repo.ownerAvatarUrl} size={36} />
      ) : (
        <ZStack
          alignment="center"
          frame={{ width: 36, height: 36 }}
          background={<RoundedRectangle cornerRadius={10} fill={badgeBg} />}
          fixedSize
        >
          <Image systemName={badgeIcon} font={15} fontWeight="semibold" foregroundStyle={badgeColor as any} />
        </ZStack>
      )}

      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack alignment="center" spacing={6}>
          <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
            {showOwner ? repo.fullName : repo.name}
          </Text>
          {repo.archived ? (
            <RepoPill text="已归档" fgColor={COLOR_SECONDARY_LABEL} bgColor={SOFT_BG.gray} />
          ) : repo.fork ? (
            <RepoPill text="Fork" iconNode={<ForkIcon size={10} />} fgColor={COLOR_SECONDARY_LABEL} bgColor={SOFT_BG.gray} />
          ) : repo.private ? (
            <RepoPill text="私有" fgColor={COLOR_PURPLE} bgColor={SOFT_BG.purple} />
          ) : null}
          {pinned ? (
            <Image systemName="pin.fill" font={10} foregroundStyle={COLOR_GREEN} />
          ) : null}
          {starred && !forceFullName ? (
            <Image systemName="star.fill" font={10} foregroundStyle={COLOR_ORANGE} />
          ) : null}
          <Spacer minLength={0} />
        </HStack>

        {repo.description ? (
          <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {repo.description}
          </Text>
        ) : null}

        <HStack alignment="center" spacing={10}>
          {repo.language ? <LanguageDot language={repo.language} fontSize={11} dotSize={7} /> : null}
          {repo.stargazersCount > 0 ? (
            <HStack alignment="center" spacing={3} fixedSize>
              <Image systemName="star.fill" font={10} foregroundStyle={COLOR_ORANGE} />
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                {formatCompactCount(repo.stargazersCount)}
              </Text>
            </HStack>
          ) : null}
          {!repo.private && !repo.language && repo.stargazersCount <= 0 ? (
            <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>公开</Text>
          ) : null}
          <Spacer minLength={4} />
          {updated ? (
            <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
              {updated}
            </Text>
          ) : null}
        </HStack>
      </VStack>
    </HStack>
  )
}

function CreateRepoSheet({
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (payload: {
    name: string
    description: string
    isPrivate: boolean
    initReadme: boolean
  }) => void
}) {
  const nameField = useObservableField("")
  const descField = useObservableField("")
  const [isPrivate, setIsPrivate] = useState(true)
  const [initReadme, setInitReadme] = useState(true)

  return (
    <FormSheet
      navigationTitle="新建 GitHub 仓库"
      confirmTitle={busy ? "创建中…" : "创建"}
      confirmDisabled={busy || !nameField.hasValidText}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm({
          name: nameField.getValue().trim(),
          description: descField.getValue().trim(),
          isPrivate,
          initReadme,
        })
      }
    >
      <Section>
        <FormRow label="仓库名" observable={nameField.obs} prompt="例如 my-project" />
        <FormRow label="简介" observable={descField.obs} prompt="可选" multiline />
        <Toggle title="私有仓库" value={isPrivate} onChanged={setIsPrivate} />
        <Toggle title="初始化 README.md" value={initReadme} onChanged={setInitReadme} />
      </Section>
    </FormSheet>
  )
}

export function RepoListPage() {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [myRepos, setMyRepos] = useState<GitHubRepo[]>(() => readCachedRepos().repos)
  const [starredRepos, setStarredRepos] = useState<GitHubRepo[]>(() => readCachedStarredRepos())
  const [bookmarked, setBookmarked] = useState<GitHubRepo[]>(() => readBookmarkedRepos())
  const [pinned, setPinned] = useState<string[]>(() => readPinnedRepos())
  const [filter, setFilter] = useState<RepoFilter>("all")
  const [query, setQuery] = useState("")
  const configured = hasToken()
  const [loading, setLoading] = useState(() => configured && !myRepos.length && !bookmarked.length)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  // 新建仓库表单
  const [showCreate, setShowCreate] = useState(false)
  const [createSessionId, setCreateSessionId] = useState(0)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [activeRoute, setActiveRoute] = useState<
    | { kind: "search" }
    | { kind: "repo"; repo: GitHubRepo; starred: boolean }
    | null
  >(null)
  const [renderLimit, setRenderLimit] = useState(10)
  const starting = useRef(true)

  const [pendingDelete, setPendingDelete] = useState<GitHubRepo | null>(null)

  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)
  const inFlightRef = useRef(false)
  const lastRefreshAtRef = useRef(0)
  const lastTokenPresentRef = useRef(configured)
  const currentLogin = getVerifiedUser()?.login || ""

  useEffect(() => {
    aliveRef.current = true
    const syncFromStore = () => {
      if (!aliveRef.current) return
      setMyRepos(readCachedRepos().repos)
      setStarredRepos(readCachedStarredRepos())
      setBookmarked(readBookmarkedRepos())
      setPinned(readPinnedRepos())
      setError(null)
    }
    const unsub = subscribePreload("repos", () => {
      syncFromStore()
      setLoading(false)
      lastRefreshAtRef.current = Date.now()
    })
    const unsubReset = subscribeCacheReset(() => {
      loadSeqRef.current++
      starting.current = false
      lastTokenPresentRef.current = hasToken()
      inFlightRef.current = false
      setLoading(false)
      syncFromStore()
      lastRefreshAtRef.current = 0
    })
    const timer = setTimeout(() => {
      setRenderLimit((limit) => Math.max(limit, 30))
      if (starting.current && !isPreloadInFlight("repos") && !isPreloadFresh("repos")) {
        void refreshRepos(myRepos.length > 0 || bookmarked.length > 0, true)
      }
      starting.current = false
    }, 80)
    return () => {
      clearTimeout(timer)
      aliveRef.current = false
      loadSeqRef.current++
      unsub()
      unsubReset()
    }
  }, [])

  async function refreshRepos(silent = false, warm = false) {
    starting.current = false
    if (inFlightRef.current || isPreloadInFlight("repos")) return
    const seq = ++loadSeqRef.current
    const tokenNow = hasToken()
    lastTokenPresentRef.current = tokenNow
    if (!tokenNow) {
      setMyRepos([])
      setStarredRepos([])
      setError(null)
      setLoading(false)
      return
    }
    inFlightRef.current = true
    lastRefreshAtRef.current = Date.now()
    if (!silent) setLoading(true)
    setError(null)
    const finishSync = beginPageSync("repos")
    const current = () => aliveRef.current && seq === loadSeqRef.current
    try {
      const [mine, stars] = await Promise.allSettled([
        listAllMyRepos().then((repos) => {
          if (!current()) return repos
          setMyRepos(repos)
          setLoading(false)
          try {
            if (writeCachedRepos(repos) && typeof Widget !== "undefined") Widget.reloadAll()
          } catch { /* 忽略缓存或小组件异常 */ }
          return repos
        }),
        listStarredRepos().then((repos) => {
          if (!current()) return repos
          setStarredRepos(repos)
          try { writeCachedStarredRepos(repos) } catch { /* 忽略 */ }
          return repos
        }),
      ])
      if (!current()) return
      if (mine.status === "fulfilled" && stars.status === "fulfilled") {
        markChannelSynced("repos")
      } else {
        const failures: string[] = []
        if (mine.status === "rejected") failures.push(`我的仓库：${mine.reason?.message || mine.reason}`)
        if (stars.status === "rejected") failures.push(`星标：${stars.reason?.message || stars.reason}`)
        setError(failures.join("；"))
      }
      if (warm && mine.status === "fulfilled") {
        warmHomeRepos(mine.value, stars.status === "fulfilled" ? stars.value : readCachedStarredRepos())
      }
    } catch (e: any) {
      if (current()) setError(String(e?.message || e))
    } finally {
      finishSync()
      if (seq === loadSeqRef.current) inFlightRef.current = false
      if (aliveRef.current && seq === loadSeqRef.current) setLoading(false)
    }
  }

  function handleAppear() {
    if (starting.current) return
    setPinned(readPinnedRepos())
    setBookmarked(readBookmarkedRepos())
    if (inFlightRef.current) return
    const tokenChanged = hasToken() !== lastTokenPresentRef.current
    if (!tokenChanged && (isPreloadInFlight("repos") || isPreloadFresh("repos"))) {
      setMyRepos(readCachedRepos().repos)
      setStarredRepos(readCachedStarredRepos())
      return
    }
    const stale = Date.now() - lastRefreshAtRef.current > 3000
    if (tokenChanged || stale) {
      void refreshRepos(!tokenChanged && (myRepos.length > 0 || starredRepos.length > 0))
    }
  }

  const pinSet = useMemo(() => new Set(pinned.map((s) => s.toLowerCase())), [pinned])
  const myRepoSet = useMemo(() => new Set(myRepos.map((r) => r.fullName.toLowerCase())), [myRepos])
  const starredSet = useMemo(() => new Set(starredRepos.map((r) => r.fullName.toLowerCase())), [starredRepos])

  const personalRepos = useMemo(() => {
    return mergeRepos(myRepos, bookmarked)
      .map((repo) => ({
        repo,
        priority: pinSet.has(repo.fullName.toLowerCase()) ? 0 : 1,
        time: new Date(repo.pushedAt || repo.updatedAt || 0).getTime() || 0,
      }))
      .sort((a, b) => a.priority - b.priority || b.time - a.time)
      .map((item) => item.repo)
  }, [myRepos, bookmarked, pinSet])

  const pinnedRepos = useMemo(() => {
    if (!pinSet.size) return []
    const isPinned = (repo: GitHubRepo) => pinSet.has(repo.fullName.toLowerCase())
    return mergeRepos(personalRepos.filter(isPinned), starredRepos.filter(isPinned))
  }, [personalRepos, starredRepos, pinSet])

  const stats = useMemo(() => ({
    myCount: personalRepos.length,
    starredCount: starredRepos.length,
    pinnedCount: pinnedRepos.length,
    privateCount: personalRepos.reduce((count, repo) => count + (repo.private ? 1 : 0), 0),
  }), [personalRepos, starredRepos, pinnedRepos])

  const visibleRepos = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base =
      filter === "starred"
        ? starredRepos
        : filter === "pinned"
          ? pinnedRepos
          : filter === "private"
            ? personalRepos.filter((r) => r.private)
            : personalRepos
    if (!q) return base
    return base.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        (r.description || "").toLowerCase().includes(q) ||
        (r.language || "").toLowerCase().includes(q)
    )
  }, [personalRepos, starredRepos, pinnedRepos, filter, query])

  async function handleCreateRepo(payload: {
    name: string
    description: string
    isPrivate: boolean
    initReadme: boolean
  }) {
    const name = payload.name.trim()
    if (!name) {
      setCreateError("请输入仓库名称")
      return
    }
    setCreateBusy(true)
    setCreateError(null)
    try {
      const created = await createRepo({
        name,
        description: payload.description || undefined,
        private: payload.isPrivate,
      })
      if (payload.initReadme) {
        try {
          const readmeText = `# ${created.name}\n${payload.description ? `\n${payload.description}\n` : ""}`
          await createRepoTextFile(created.fullName, {
            path: "README.md",
            branch: created.defaultBranch || "main",
            text: readmeText,
            message: "chore: initialize README.md",
          })
        } catch {
          // 建仓已成功，README 初始化失败不影响仓库可用
        }
      }
      if (!aliveRef.current) return
      const next = [created, ...myRepos.filter((r) => !sameFullName(r.fullName, created.fullName))]
      setMyRepos(next)
      writeCachedRepos(next)
      if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
        try { Widget.reloadAll() } catch { /* 忽略 */ }
      }
      setShowCreate(false)
      showToast(`已创建 ${created.fullName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) setCreateError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreateBusy(false)
    }
  }

  function handleTogglePin(repo: GitHubRepo) {
    const next = togglePinnedRepo(repo.fullName)
    setPinned(next)
    if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
      try { Widget.reloadAll() } catch { /* 忽略 */ }
    }
    const nowPinned = next.some((s) => sameFullName(s, repo.fullName))
    showToast(nowPinned ? `已置顶 ${repo.name}` : `已取消置顶 ${repo.name}`, "success")
  }

  async function handleUnstar(repo: GitHubRepo) {
    setBusyMessage(`正在取消星标「${repo.fullName}」…`)
    try {
      await unstarRepo(repo.fullName)
      if (!aliveRef.current) return
      deleteRepoSnapshot(repo.fullName)
      const next = starredRepos.filter((r) => !sameFullName(r.fullName, repo.fullName))
      setStarredRepos(next)
      writeCachedStarredRepos(next)
      showToast(`已取消星标 ${repo.name}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("取消星标失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleToggleVisibility(repo: GitHubRepo) {
    const targetPrivate = !repo.private
    setBusyMessage(`正在切换「${repo.name}」为${targetPrivate ? "私有" : "公开"}…`)
    try {
      const updated = await updateRepoSettings(repo.fullName, { private: targetPrivate })
      if (!aliveRef.current) return
      deleteRepoSnapshot(repo.fullName)
      const next = myRepos.map((r) => (sameFullName(r.fullName, repo.fullName) ? updated : r))
      setMyRepos(next)
      setStarredRepos((prev) => {
        if (!prev.some((r) => sameFullName(r.fullName, repo.fullName))) return prev
        const nextStarred = prev.map((r) => (sameFullName(r.fullName, repo.fullName) ? updated : r))
        try { writeCachedStarredRepos(nextStarred) } catch { /* 忽略 */ }
        return nextStarred
      })
      writeCachedRepos(next)
      if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
        try { Widget.reloadAll() } catch { /* 忽略 */ }
      }
      showToast(`已设为${updated.private ? "私有" : "公开"}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("修改可见性失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function confirmDeleteOrRemove() {
    const target = pendingDelete
    setPendingDelete(null)
    if (!target) return
    const isExternalOnly = !myRepoSet.has(target.fullName.toLowerCase())
    if (isExternalOnly) {
      setBookmarked(removeBookmarkedRepo(target.fullName))
      setPinned(removePinnedRepo(target.fullName))
      if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
        try { Widget.reloadAll() } catch { /* 忽略 */ }
      }
      showToast(`已从关注列表移除 ${target.fullName}`, "success")
      return
    }
    setBusyMessage(`正在删除 GitHub 仓库「${target.fullName}」…`)
    try {
      await deleteRepo(target.fullName)
      if (!aliveRef.current) return
      deleteRepoSnapshot(target.fullName)
      const next = myRepos.filter((r) => !sameFullName(r.fullName, target.fullName))
      setMyRepos(next)
      setStarredRepos((prev) => {
        const nextStarred = prev.filter((r) => !sameFullName(r.fullName, target.fullName))
        try { writeCachedStarredRepos(nextStarred) } catch { /* 忽略 */ }
        return nextStarred
      })
      setBookmarked(removeBookmarkedRepo(target.fullName))
      setPinned(removePinnedRepo(target.fullName))
      writeCachedRepos(next)
      if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
        try { Widget.reloadAll() } catch { /* 忽略 */ }
      }
      showToast(`已删除 ${target.fullName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const hasAnyRepos = stats.myCount > 0 || stats.starredCount > 0

  return (
    <List
      navigationTitle="scriptgit"
      navigationBarTitleDisplayMode="large"
      onAppear={handleAppear}
      refreshable={() => refreshRepos(false)}
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> }
          : undefined
      }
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
        isPresented: activeRoute !== null,
        onChanged: (presented: boolean) => { if (!presented) setActiveRoute(null) },
        content: activeRoute?.kind === "search" ? (
          <GitHubSearchPage />
        ) : activeRoute?.kind === "repo" ? (
          <RepoDetailPage
            key={activeRoute.repo.fullName}
            fullName={activeRoute.repo.fullName}
            initialRepo={activeRoute.repo}
            initialStarred={activeRoute.starred}
            onRepoUpdated={(updated, prevFullName) => {
              const targetKey = prevFullName || updated.fullName
              const renamed = Boolean(prevFullName && !sameFullName(prevFullName, updated.fullName))
              if (renamed && prevFullName) {
                renamePinnedAndBookmarkedRepo(prevFullName, updated)
                setPinned(readPinnedRepos())
                setBookmarked(readBookmarkedRepos())
              }
              const hasVisibleDiff = (r: GitHubRepo) =>
                renamed ||
                r.description !== updated.description ||
                r.private !== updated.private ||
                r.archived !== updated.archived ||
                r.homepage !== updated.homepage ||
                r.stargazersCount !== updated.stargazersCount ||
                (r.forksCount ?? 0) !== (updated.forksCount ?? 0) ||
                (r.pushedAt || r.updatedAt) !== (updated.pushedAt || updated.updatedAt) ||
                r.defaultBranch !== updated.defaultBranch
              setMyRepos((prev) => {
                const idx = prev.findIndex((r) => sameFullName(r.fullName, targetKey))
                if (idx < 0 || !hasVisibleDiff(prev[idx])) return prev
                const next = prev.slice()
                next[idx] = updated
                try { writeCachedRepos(next) } catch { /* 忽略 */ }
                return next
              })
              setStarredRepos((prev) => {
                const idx = prev.findIndex((r) => sameFullName(r.fullName, targetKey))
                if (idx < 0 || !hasVisibleDiff(prev[idx])) return prev
                const next = prev.slice()
                next[idx] = updated
                try { writeCachedStarredRepos(next) } catch { /* 忽略 */ }
                return next
              })
              setBookmarked((prev) => {
                const idx = prev.findIndex((r) => sameFullName(r.fullName, targetKey))
                if (idx < 0 || !hasVisibleDiff(prev[idx])) return prev
                try { return upsertBookmarkedRepo(updated) } catch { /* 忽略 */ }
                const next = prev.slice()
                next[idx] = updated
                return next
              })
            }}
            onRepoDeleted={(deletedFullName) => {
              setMyRepos((prev) => {
                const next = prev.filter((r) => !sameFullName(r.fullName, deletedFullName))
                try { writeCachedRepos(next) } catch { /* 忽略 */ }
                return next
              })
              setStarredRepos((prev) => {
                const nextStarred = prev.filter((r) => !sameFullName(r.fullName, deletedFullName))
                try { writeCachedStarredRepos(nextStarred) } catch { /* 忽略 */ }
                return nextStarred
              })
              setBookmarked(removeBookmarkedRepo(deletedFullName))
              setPinned(removePinnedRepo(deletedFullName))
              if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
                try { Widget.reloadAll() } catch { /* 忽略 */ }
              }
            }}
            onStarChanged={(targetName, nowStarred, nextRepo) => {
              setStarredRepos((prev) => {
                const filtered = prev.filter((r) => !sameFullName(r.fullName, targetName))
                const next = nowStarred && nextRepo ? [nextRepo, ...filtered] : filtered
                try { writeCachedStarredRepos(next) } catch { /* 忽略 */ }
                return next
              })
            }}
          />
        ) : <Text />,
      }}
      sheet={{
        isPresented: showCreate,
        onChanged: (presented: boolean) => {
          if (!presented && !createBusy) {
            setShowCreate(false)
            setCreateError(null)
          }
        },
        content: showCreate ? (
          <CreateRepoSheet
            key={`create-repo-${createSessionId}`}
            busy={createBusy}
            error={createError}
            onCancel={() => { setShowCreate(false); setCreateError(null) }}
            onConfirm={(payload) => void handleCreateRepo(payload)}
          />
        ) : <Text />,
      }}
      alert={{
        title: pendingDelete
          ? myRepoSet.has(pendingDelete.fullName.toLowerCase())
            ? "彻底删除 GitHub 仓库？"
            : "移除关注仓库？"
          : "",
        message: (
          <Text>
            {pendingDelete
              ? myRepoSet.has(pendingDelete.fullName.toLowerCase())
                ? `将永久删除远端仓库「${pendingDelete.fullName}」及其所有代码、Issue 与 PR，此操作不可恢复！`
                : `仅从当前列表移除「${pendingDelete.fullName}」，不会影响原 GitHub 仓库。`
              : ""}
          </Text>
        ),
        isPresented: pendingDelete !== null,
        onChanged: (presented: boolean) => { if (!presented) setPendingDelete(null) },
        actions: (
          <>
            <Button title="取消" role="cancel" action={() => setPendingDelete(null)} />
            <Button
              title={pendingDelete && myRepoSet.has(pendingDelete.fullName.toLowerCase()) ? "确认删除" : "移除"}
              role="destructive"
              action={() => void confirmDeleteOrRemove()}
            />
          </>
        ),
      }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button action={dismiss}>
              <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
            </Button>
          </ToolbarItem>
          <ToolbarItem placement="primaryAction">
            <Menu title="更多" systemImage="ellipsis.circle">
              {configured ? (
                <Button
                  title="新建 GitHub 仓库"
                  systemImage="plus.rectangle.on.folder"
                  action={() => {
                    setCreateError(null)
                    setCreateSessionId((n) => n + 1)
                    setShowCreate(true)
                  }}
                />
              ) : null}
              <Button
                title="搜索 GitHub 仓库"
                systemImage="magnifyingglass"
                action={() => setActiveRoute({ kind: "search" })}
              />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
    >
      {hasAnyRepos ? (
        <Section>
          <OverviewCard
            myCount={stats.myCount}
            starredCount={stats.starredCount}
            pinnedCount={stats.pinnedCount}
            privateCount={stats.privateCount}
            activeFilter={filter}
            onSelectFilter={(next) => {
              setFilter(next)
              setRenderLimit(30)
            }}
          />
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text font="caption" foregroundStyle={COLOR_ORANGE}>
            同步仓库列表失败：{error}（保留已有缓存）
          </Text>
        </Section>
      ) : null}

      {!configured && !hasAnyRepos ? (
        <Section>
          <VStack alignment="center" spacing={12} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: "infinity" }}>
            <ZStack
              alignment="center"
              frame={{ width: 56, height: 56 }}
              background={<RoundedRectangle cornerRadius={15} fill={SOFT_BG.blue} />}
            >
              <Image systemName="key.fill" font={24} foregroundStyle={COLOR_ACCENT} />
            </ZStack>
            <Text font="headline" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
              先配置 GitHub Token
            </Text>
            <Text font="subheadline" foregroundStyle={COLOR_SECONDARY_LABEL} multilineTextAlignment="center">
              前往底部「设置」页填入 GitHub Personal Access Token 后，即可直接管理全部远端仓库、星标仓库、代码、Issues、PR、Actions 与 Gist。
            </Text>
            <Button buttonStyle="plain" action={() => setActiveRoute({ kind: "search" })}>
              <ZStack alignment="center" background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.blue} />}>
                <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} padding={{ horizontal: 16, vertical: 10 }}>
                  先搜索公开仓库、人员或组织
                </Text>
              </ZStack>
            </Button>
          </VStack>
        </Section>
      ) : (
        <Section
          header={
            <HStack alignment="center">
              <Text>
                {filter === "starred" ? "星标仓库" : filter === "pinned" ? "置顶仓库" : filter === "private" ? "私有仓库" : "我的仓库"}（{visibleRepos.length}）
              </Text>
              <Spacer />
              <Text font="caption" foregroundStyle={COLOR_TERTIARY_LABEL || COLOR_SECONDARY_LABEL}>
                {loading ? "正在刷新…" : "下拉刷新"}
              </Text>
            </HStack>
          }
        >
          {hasAnyRepos ? (
            <HStack alignment="center" spacing={8}>
              <Image systemName="magnifyingglass" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <TextField
                title="搜索仓库名、简介或语言"
                value={query}
                onChanged={(v) => {
                  setQuery(v)
                  setRenderLimit(30)
                }}
              />
              {query ? (
                <Button buttonStyle="plain" action={() => { setQuery(""); setRenderLimit(30) }}>
                  <Image systemName="xmark.circle.fill" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </Button>
              ) : null}
            </HStack>
          ) : null}
          {visibleRepos.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
              {loading ? "正在从 GitHub 加载仓库…" : filter === "starred" ? "暂无星标仓库" : "没有匹配的仓库"}
            </Text>
          ) : (
            <>
              {visibleRepos.slice(0, renderLimit).map((repo) => {
                const isPinned = pinSet.has(repo.fullName.toLowerCase())
                const isStarred = starredSet.has(repo.fullName.toLowerCase())
                const isOwned = myRepoSet.has(repo.fullName.toLowerCase())
                const isAdmin = isOwned && canAdminRepo(repo, repo.fullName, currentLogin)
                return (
                  <HStack
                    key={`${filter}:${repo.fullName}`}
                    alignment="center"
                    trailingSwipeActions={{
                      allowsFullSwipe: false,
                      actions: filter === "starred"
                        ? [
                            <Button
                              title={isPinned ? "取消置顶" : "置顶"}
                              tint="systemOrange"
                              action={() => handleTogglePin(repo)}
                            />,
                            <Button
                              title="取消星标"
                              tint="systemRed"
                              action={() => void handleUnstar(repo)}
                            />,
                          ]
                        : [
                            <Button
                              title={isPinned ? "取消置顶" : "置顶"}
                              tint="systemOrange"
                              action={() => handleTogglePin(repo)}
                            />,
                            ...(isAdmin && !repo.archived
                              ? [
                                  <Button
                                    title={repo.private ? "设为公开" : "设为私有"}
                                    tint="systemPurple"
                                    action={() => void handleToggleVisibility(repo)}
                                  />,
                                ]
                              : []),
                            ...(!isOwned || isAdmin
                              ? [
                                  <Button
                                    title={isOwned ? "删除" : "移除"}
                                    tint="systemRed"
                                    action={() => setPendingDelete(repo)}
                                  />,
                                ]
                              : []),
                          ],
                    }}
                  >
                    <Button
                      buttonStyle="plain"
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      action={() => {
                        prefetchRepoReadmeHtml(repo.fullName, repo.defaultBranch)
                        setActiveRoute({ kind: "repo", repo, starred: isStarred })
                      }}
                    >
                      <HStack
                        alignment="center"
                        spacing={6}
                        frame={{ maxWidth: "infinity", alignment: "leading" }}
                        contentShape={{ kind: "interaction", shape: "rect" }}
                      >
                        <RepoRow
                          repo={repo}
                          pinned={isPinned}
                          starred={isStarred}
                          currentLogin={currentLogin}
                          forceFullName={filter === "starred"}
                        />
                        <Image
                          systemName="chevron.right"
                          font={12}
                          fontWeight="semibold"
                          foregroundStyle={COLOR_TERTIARY_LABEL}
                        />
                      </HStack>
                    </Button>
                  </HStack>
                )
              })}
              {visibleRepos.length > renderLimit ? (
                <Button
                  title={`显示更多仓库（还有 ${visibleRepos.length - renderLimit} 个）`}
                  action={() => setRenderLimit((n) => n + 40)}
                />
              ) : null}
            </>
          )}
        </Section>
      )}
    </List>
  )
}
