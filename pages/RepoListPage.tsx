/**
 * pages/RepoListPage.tsx - 纯远端 GitHub 仓库首页（v2.0）
 *
 * - 直接从 GitHub API 拉取本人仓库 + 手动关注的外部仓库，缓存于本地 Storage 秒开
 * - 支持顶部四格概览、原生液态玻璃分组筛选（全部 / 置顶 / 公开 / 私有）、关键词搜索
 * - 支持新建仓库、按 owner/repo 打开任意仓库、左滑置顶 / 切换可见性 / 删除
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  NavigationLink,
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
} from "scripting"
import type { GitHubRepo } from "../types/git"
import {
  createRepo,
  createRepoTextFile,
  deleteRepo,
  getRepo,
  listAllMyRepos,
  updateRepoSettings,
} from "../api/githubApi"
import { hasToken, getVerifiedUser } from "../services/authStore"
import {
  readBookmarkedRepos,
  readCachedRepos,
  readPinnedRepos,
  removeBookmarkedRepo,
  removePinnedRepo,
  togglePinnedRepo,
  upsertBookmarkedRepo,
  writeCachedRepos,
} from "../services/remoteStore"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormSheet } from "../components/FormSheet"
import { FormRow } from "../components/FormRow"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { RepoDetailPage } from "./RepoDetailPage"
import { relativeTime } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

type RepoFilter = "all" | "pinned" | "public" | "private"

const SOFT_BG = {
  blue: { light: "rgba(0, 122, 255, 0.11)", dark: "rgba(10, 132, 255, 0.20)" },
  gray: { light: "rgba(142, 142, 147, 0.12)", dark: "rgba(142, 142, 147, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  purple: { light: "rgba(175, 82, 222, 0.12)", dark: "rgba(191, 90, 242, 0.22)" },
  red: { light: "rgba(255, 59, 48, 0.12)", dark: "rgba(255, 69, 58, 0.22)" },
  tile: { light: "rgba(118, 118, 128, 0.08)", dark: "rgba(118, 118, 128, 0.18)" },
} as const

function sameFullName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function mergeRepos(myRepos: GitHubRepo[], bookmarked: GitHubRepo[]): GitHubRepo[] {
  const map = new Map<string, GitHubRepo>()
  for (const r of myRepos) map.set(r.fullName.toLowerCase(), r)
  for (const b of bookmarked) {
    const key = b.fullName.toLowerCase()
    if (!map.has(key)) map.set(key, b)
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
  fgColor,
  bgColor,
}: {
  text: string
  icon?: string
  fgColor: string
  bgColor: { light: string; dark: string }
}) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      {icon ? (
        <HStack alignment="center" spacing={3} padding={{ horizontal: 8, vertical: 3 }}>
          <Image systemName={icon} font={10} foregroundStyle={fgColor as any} />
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
  total,
  pinnedCount,
  publicCount,
  privateCount,
}: {
  total: number
  pinnedCount: number
  publicCount: number
  privateCount: number
}) {
  const tiles = [
    { key: "total", icon: "folder.fill", value: total, title: "全部仓库", fg: COLOR_LABEL, iconColor: COLOR_ACCENT, bg: SOFT_BG.tile },
    { key: "pinned", icon: "pin.fill", value: pinnedCount, title: "已置顶", fg: pinnedCount > 0 ? COLOR_ORANGE : COLOR_SECONDARY_LABEL, iconColor: pinnedCount > 0 ? COLOR_ORANGE : COLOR_SECONDARY_LABEL, bg: pinnedCount > 0 ? SOFT_BG.orange : SOFT_BG.tile },
    { key: "public", icon: "globe", value: publicCount, title: "公开", fg: publicCount > 0 ? COLOR_GREEN : COLOR_SECONDARY_LABEL, iconColor: publicCount > 0 ? COLOR_GREEN : COLOR_SECONDARY_LABEL, bg: publicCount > 0 ? SOFT_BG.green : SOFT_BG.tile },
    { key: "private", icon: "lock.fill", value: privateCount, title: "私有", fg: privateCount > 0 ? COLOR_PURPLE : COLOR_SECONDARY_LABEL, iconColor: privateCount > 0 ? COLOR_PURPLE : COLOR_SECONDARY_LABEL, bg: privateCount > 0 ? SOFT_BG.purple : SOFT_BG.tile },
  ]
  return (
    <HStack alignment="center" spacing={8} padding={{ vertical: 4 }} frame={{ maxWidth: Infinity }}>
      {tiles.map((item) => (
        <ZStack
          key={item.key}
          alignment="center"
          frame={{ maxWidth: Infinity }}
          background={<RoundedRectangle cornerRadius={12} fill={item.bg} />}
        >
          <VStack alignment="center" spacing={4} padding={{ vertical: 10, horizontal: 4 }} frame={{ maxWidth: Infinity }}>
            <HStack alignment="center" spacing={4}>
              <Image systemName={item.icon} font={11} foregroundStyle={item.iconColor as any} />
              <Text font={18} fontWeight="semibold" foregroundStyle={item.fg as any} lineLimit={1}>
                {String(item.value)}
              </Text>
            </HStack>
            <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {item.title}
            </Text>
          </VStack>
        </ZStack>
      ))}
    </HStack>
  )
}

function RepoRow({
  repo,
  pinned,
  currentLogin,
}: {
  repo: GitHubRepo
  pinned: boolean
  currentLogin: string
}) {
  const showOwner =
    Boolean(repo.ownerLogin) &&
    (!currentLogin || repo.ownerLogin!.toLowerCase() !== currentLogin.toLowerCase())
  const updated = safeRelativeUpdated(repo.pushedAt || repo.updatedAt)
  const badgeIcon = repo.archived
    ? "archivebox.fill"
    : repo.private
      ? "lock.fill"
      : "chevron.left.forwardslash.chevron.right"
  const badgeColor = repo.archived
    ? COLOR_SECONDARY_LABEL
    : repo.private
      ? COLOR_PURPLE
      : COLOR_ACCENT
  const badgeBg = repo.archived
    ? SOFT_BG.gray
    : repo.private
      ? SOFT_BG.purple
      : SOFT_BG.blue

  const metaParts: string[] = []
  if (repo.language) metaParts.push(repo.language)
  if (repo.stargazersCount > 0) metaParts.push(`★ ${repo.stargazersCount}`)
  metaParts.push(repo.private ? "私有" : "公开")
  if (updated) metaParts.push(updated)

  return (
    <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
      <ZStack
        alignment="center"
        frame={{ width: 36, height: 36 }}
        background={<RoundedRectangle cornerRadius={9} fill={badgeBg} />}
        fixedSize
      >
        <Image systemName={badgeIcon} font={15} fontWeight="semibold" foregroundStyle={badgeColor as any} />
      </ZStack>

      <VStack alignment="leading" spacing={3}>
        <HStack alignment="center" spacing={5}>
          <Text font={16} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
            {showOwner ? repo.fullName : repo.name}
          </Text>
          {pinned ? (
            <Image systemName="pin.fill" font={10} foregroundStyle={COLOR_ORANGE} />
          ) : null}
        </HStack>
        {repo.description ? (
          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {repo.description}
          </Text>
        ) : null}
        <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
          {metaParts.join(" · ")}
        </Text>
      </VStack>

      <Spacer minLength={4} />

      {repo.archived ? (
        <RepoPill text="已归档" fgColor={COLOR_SECONDARY_LABEL} bgColor={SOFT_BG.gray} />
      ) : repo.fork ? (
        <RepoPill text="Fork" icon="tuningfork" fgColor={COLOR_SECONDARY_LABEL} bgColor={SOFT_BG.gray} />
      ) : null}
    </HStack>
  )
}

export function RepoListPage() {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [myRepos, setMyRepos] = useState<GitHubRepo[]>(() => readCachedRepos().repos)
  const [bookmarked, setBookmarked] = useState<GitHubRepo[]>(() => readBookmarkedRepos())
  const [pinned, setPinned] = useState<string[]>(() => readPinnedRepos())
  const [filter, setFilter] = useState<RepoFilter>("all")
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  // 新建仓库表单
  const [showCreate, setShowCreate] = useState(false)
  const [createName, setCreateName] = useState("")
  const [createDesc, setCreateDesc] = useState("")
  const [createPrivate, setCreatePrivate] = useState(true)
  const [createInitReadme, setCreateInitReadme] = useState(true)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // 删除/移除仓库确认
  const [pendingDelete, setPendingDelete] = useState<GitHubRepo | null>(null)

  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)
  const initialFetchedRef = useRef(false)
  const currentLogin = getVerifiedUser()?.login || ""

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      loadSeqRef.current++
    }
  }, [])

  async function refreshRepos(silent = false) {
    const seq = ++loadSeqRef.current
    if (!hasToken()) {
      setMyRepos([])
      setError(null)
      setLoading(false)
      return
    }
    if (!silent) setLoading(true)
    setError(null)
    try {
      const list = await listAllMyRepos()
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      setMyRepos(list)
      setBookmarked(readBookmarkedRepos())
      setPinned(readPinnedRepos())
      try {
        writeCachedRepos(list)
        if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
          Widget.reloadAll()
        }
      } catch {
        // 缓存写入失败不阻断展示
      }
    } catch (e: any) {
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === loadSeqRef.current) setLoading(false)
    }
  }

  function handleAppear() {
    setPinned(readPinnedRepos())
    setBookmarked(readBookmarkedRepos())
    if (!initialFetchedRef.current) {
      initialFetchedRef.current = true
      void refreshRepos(myRepos.length > 0)
    }
  }

  const allRepos = useMemo(() => {
    const merged = mergeRepos(myRepos, bookmarked)
    const pinSet = new Set(pinned.map((s) => s.toLowerCase()))
    return merged.sort((a, b) => {
      const pa = pinSet.has(a.fullName.toLowerCase()) ? 0 : 1
      const pb = pinSet.has(b.fullName.toLowerCase()) ? 0 : 1
      if (pa !== pb) return pa - pb
      const ta = new Date(a.pushedAt || a.updatedAt || 0).getTime() || 0
      const tb = new Date(b.pushedAt || b.updatedAt || 0).getTime() || 0
      return tb - ta
    })
  }, [myRepos, bookmarked, pinned])

  const pinSet = useMemo(() => new Set(pinned.map((s) => s.toLowerCase())), [pinned])
  const myRepoSet = useMemo(() => new Set(myRepos.map((r) => r.fullName.toLowerCase())), [myRepos])

  const stats = useMemo(() => {
    let pinnedCount = 0
    let publicCount = 0
    let privateCount = 0
    for (const r of allRepos) {
      if (pinSet.has(r.fullName.toLowerCase())) pinnedCount++
      if (r.private) privateCount++
      else publicCount++
    }
    return { total: allRepos.length, pinnedCount, publicCount, privateCount }
  }, [allRepos, pinSet])

  const visibleRepos = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allRepos.filter((r) => {
      if (filter === "pinned" && !pinSet.has(r.fullName.toLowerCase())) return false
      if (filter === "public" && r.private) return false
      if (filter === "private" && !r.private) return false
      if (!q) return true
      return (
        r.fullName.toLowerCase().includes(q) ||
        (r.description || "").toLowerCase().includes(q) ||
        (r.language || "").toLowerCase().includes(q)
      )
    })
  }, [allRepos, filter, query, pinSet])

  async function handleOpenAnyRepo() {
    const input = await Dialog.prompt({
      title: "打开 GitHub 仓库",
      message: "输入 owner/repo（例如 facebook/react），将加入关注列表并立即访问。",
      placeholder: "owner/repo",
      confirmLabel: "打开",
      cancelLabel: "取消",
    })
    if (!input || !input.trim()) return
    const cleaned = input.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "")
    setBusyMessage(`正在读取 ${cleaned}…`)
    try {
      const detail = await getRepo(cleaned)
      const nextBookmarks = upsertBookmarkedRepo(detail)
      if (!aliveRef.current) return
      setBookmarked(nextBookmarks)
      showToast(`已添加 ${detail.fullName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("读取失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleCreateRepo() {
    const name = createName.trim()
    if (!name) {
      setCreateError("请输入仓库名称")
      return
    }
    setCreateBusy(true)
    setCreateError(null)
    try {
      const created = await createRepo({
        name,
        description: createDesc.trim() || undefined,
        private: createPrivate,
      })
      if (createInitReadme) {
        try {
          const readmeText = `# ${created.name}\n${createDesc.trim() ? `\n${createDesc.trim()}\n` : ""}`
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
      setShowCreate(false)
      setCreateName("")
      setCreateDesc("")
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
    const nowPinned = next.some((s) => sameFullName(s, repo.fullName))
    showToast(nowPinned ? `已置顶 ${repo.name}` : `已取消置顶 ${repo.name}`, "success")
  }

  async function handleToggleVisibility(repo: GitHubRepo) {
    const targetPrivate = !repo.private
    setBusyMessage(`正在切换「${repo.name}」为${targetPrivate ? "私有" : "公开"}…`)
    try {
      const updated = await updateRepoSettings(repo.fullName, { private: targetPrivate })
      if (!aliveRef.current) return
      const next = myRepos.map((r) => (sameFullName(r.fullName, repo.fullName) ? updated : r))
      setMyRepos(next)
      writeCachedRepos(next)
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
      showToast(`已从关注列表移除 ${target.fullName}`, "success")
      return
    }
    setBusyMessage(`正在删除 GitHub 仓库「${target.fullName}」…`)
    try {
      await deleteRepo(target.fullName)
      if (!aliveRef.current) return
      const next = myRepos.filter((r) => !sameFullName(r.fullName, target.fullName))
      setMyRepos(next)
      setBookmarked(removeBookmarkedRepo(target.fullName))
      setPinned(removePinnedRepo(target.fullName))
      writeCachedRepos(next)
      showToast(`已删除 ${target.fullName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const configured = hasToken()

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
      sheet={{
        isPresented: showCreate,
        onChanged: (presented: boolean) => {
          if (!presented && !createBusy) {
            setShowCreate(false)
            setCreateError(null)
          }
        },
        content: (
          <FormSheet
            navigationTitle="新建 GitHub 仓库"
            confirmTitle={createBusy ? "创建中…" : "创建"}
            confirmDisabled={createBusy || !createName.trim()}
            error={createError}
            onCancel={() => { setShowCreate(false); setCreateError(null) }}
            onConfirm={handleCreateRepo}
          >
            <Section>
              <FormRow label="仓库名" value={createName} onChanged={setCreateName} prompt="例如 my-project" />
              <FormRow label="简介" value={createDesc} onChanged={setCreateDesc} prompt="可选" />
              <Toggle title="私有仓库" value={createPrivate} onChanged={setCreatePrivate} />
              <Toggle title="初始化 README.md" value={createInitReadme} onChanged={setCreateInitReadme} />
            </Section>
          </FormSheet>
        ),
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
            <Menu title="添加" fontWeight="semibold" systemImage="plus">
              {configured ? (
                <Button
                  title="新建 GitHub 仓库"
                  systemImage="plus.rectangle.on.folder"
                  action={() => { setCreateError(null); setShowCreate(true) }}
                />
              ) : null}
              <Button
                title="打开任意仓库（owner/repo）"
                systemImage="magnifyingglass"
                action={() => void handleOpenAnyRepo()}
              />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
    >
      {stats.total > 0 ? (
        <Section>
          <OverviewCard
            total={stats.total}
            pinnedCount={stats.pinnedCount}
            publicCount={stats.publicCount}
            privateCount={stats.privateCount}
          />
        </Section>
      ) : null}

      {stats.total > 0 ? (
        <Section>
          <FilledSegmentedControl
            value={filter}
            options={[
              { value: "all" as RepoFilter, title: "全部" },
              { value: "pinned" as RepoFilter, title: "置顶" },
              { value: "public" as RepoFilter, title: "公开" },
              { value: "private" as RepoFilter, title: "私有" },
            ]}
            onChanged={setFilter}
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

      {!configured && allRepos.length === 0 ? (
        <Section>
          <VStack alignment="center" spacing={12} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: Infinity }}>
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
              前往底部「设置」页填入 GitHub Personal Access Token 后，即可直接管理全部远端仓库、代码、Issues、PR、Actions 与 Gist。
            </Text>
            <Button buttonStyle="plain" action={() => void handleOpenAnyRepo()}>
              <ZStack alignment="center" background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.blue} />}>
                <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} padding={{ horizontal: 16, vertical: 10 }}>
                  先浏览公开仓库（owner/repo）
                </Text>
              </ZStack>
            </Button>
          </VStack>
        </Section>
      ) : (
        <Section
          header={
            <HStack alignment="center">
              <Text>仓库（{visibleRepos.length}）</Text>
              <Spacer />
              <Text font="caption" foregroundStyle={COLOR_TERTIARY_LABEL || COLOR_SECONDARY_LABEL}>
                {loading ? "正在刷新…" : "下拉刷新"}
              </Text>
            </HStack>
          }
        >
          {stats.total > 0 ? (
            <HStack alignment="center" spacing={8}>
              <Image systemName="magnifyingglass" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <TextField title="搜索仓库名、简介或语言" value={query} onChanged={setQuery} />
              {query ? (
                <Button buttonStyle="plain" action={() => setQuery("")}>
                  <Image systemName="xmark.circle.fill" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </Button>
              ) : null}
            </HStack>
          ) : null}
          {visibleRepos.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
              {loading ? "正在从 GitHub 加载仓库…" : "没有匹配的仓库"}
            </Text>
          ) : (
            visibleRepos.map((repo) => {
              const isPinned = pinSet.has(repo.fullName.toLowerCase())
              const isOwned = myRepoSet.has(repo.fullName.toLowerCase())
              return (
                <HStack
                  key={repo.fullName}
                  alignment="center"
                  trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: [
                      <Button
                        title={isPinned ? "取消置顶" : "置顶"}
                        tint="systemOrange"
                        action={() => handleTogglePin(repo)}
                      />,
                      ...(isOwned
                        ? [
                            <Button
                              title={repo.private ? "设为公开" : "设为私有"}
                              tint="systemPurple"
                              action={() => void handleToggleVisibility(repo)}
                            />,
                          ]
                        : []),
                      <Button
                        title={isOwned ? "删除" : "移除"}
                        tint="systemRed"
                        action={() => setPendingDelete(repo)}
                      />,
                    ],
                  }}
                >
                  <NavigationLink
                    destination={
                      <RepoDetailPage
                        fullName={repo.fullName}
                        initialRepo={repo}
                        onRepoUpdated={(updated) => {
                          setMyRepos((prev) =>
                            prev.map((r) => (sameFullName(r.fullName, updated.fullName) ? updated : r))
                          )
                        }}
                        onRepoDeleted={(deletedFullName) => {
                          setMyRepos((prev) => prev.filter((r) => !sameFullName(r.fullName, deletedFullName)))
                          setBookmarked(removeBookmarkedRepo(deletedFullName))
                          setPinned(removePinnedRepo(deletedFullName))
                        }}
                      />
                    }
                  >
                    <RepoRow repo={repo} pinned={isPinned} currentLogin={currentLogin} />
                  </NavigationLink>
                </HStack>
              )
            })
          )}
        </Section>
      )}
    </List>
  )
}
