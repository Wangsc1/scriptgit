/**
 * pages/GistsPage.tsx - GitHub Gist 管理列表页（全面参照 RepoListPage 设计）
 *
 * - 顶部概览直选筛选（我的 Gist / 已置顶 / 已星标 / 私密）
 * - 进入或切回 Tab 自动静默刷新「我的 Gist」与「星标 Gist」，首帧走本地缓存秒开
 * - 支持关键词搜索、新建 Gist、按 ID/链接打开任意 Gist、左滑置顶 / 复制链接 / 取消星标 / 删除
 */

import {
  Button,
  Rectangle,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  ProgressView,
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
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { ListBackdrop } from "../components/ListBackdrop"
import {
  createGist,
  deleteGist,
  getGist,
  listMyGists,
  listStarredGists,
  unstarGist,
} from "../api/githubApi"
import type { GitHubGist } from "../types/github"
import { getVerifiedUser, hasToken } from "../services/authStore"
import {
  readBookmarkedGists,
  readCachedGists,
  readCachedStarredGists,
  readPinnedGists,
  removeBookmarkedGist,
  removePinnedGist,
  togglePinnedGist,
  upsertBookmarkedGist,
  writeCachedGists,
  writeCachedStarredGists,
} from "../services/remoteStore"
import {
  beginPageSync,
  cachedPagination,
  isPreloadFresh,
  isPreloadInFlight,
  markChannelSynced,
  subscribeCacheReset,
  subscribePreload,
  warmHomeGists,
} from "../services/preloader"
import { BranchOverview, BranchSearch, ListOrder, overviewLayout } from "../components/BranchOverview"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormSheet } from "../components/FormSheet"
import { FormRow } from "../components/FormRow"
import { LanguageDot } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useObservableField } from "../hooks/useObservableField"
import { useToast } from "../hooks/useToast"
import { GistDetailPage } from "./GistDetailPage"
import { GistExplorePage, type GistExploreMode } from "./GistExplorePage"
import { relativeTime } from "../utils/format"
import { BRANCH, rootListStyle, SOFT_BG } from "../constants/theme"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type GistFilter = "all" | "starred" | "pinned" | "secret"

function mergeGists(...groups: GitHubGist[][]): GitHubGist[] {
  const map = new Map<string, GitHubGist>()
  for (const list of groups) {
    for (const g of list) {
      if (!map.has(g.id)) map.set(g.id, g)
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

function parseGistIdInput(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, "")
  const urlMatch = cleaned.match(/gist\.github\.com\/(?:[^/]+\/)?([a-zA-Z0-9_-]+)$/i)
  if (urlMatch) return urlMatch[1]
  return cleaned
}

function GistRow({
  gist,
  pinned,
  starred,
  currentLogin,
  forceShowOwner = false,
}: {
  gist: GitHubGist
  pinned: boolean
  starred: boolean
  currentLogin: string
  forceShowOwner?: boolean
}) {
  const primaryName = gist.files[0]?.filename || gist.description || gist.id.slice(0, 8)
  const ownerLogin = gist.owner?.login || ""
  const isOtherOwner = Boolean(
    ownerLogin && (!currentLogin || ownerLogin.toLowerCase() !== currentLogin.toLowerCase())
  )
  const showOwner = Boolean(ownerLogin) && (forceShowOwner || isOtherOwner)
  const updated = safeRelativeUpdated(gist.updatedAt)
  const primaryLang = gist.files[0]?.language || null

  const badgeIcon = !gist.public
    ? "lock.fill"
    : starred && forceShowOwner
      ? "star.fill"
      : "doc.plaintext.fill"
  const badgeColor = !gist.public
    ? BRANCH.purple
    : starred && forceShowOwner
      ? BRANCH.gold
      : BRANCH.accent
  const badgeBg = !gist.public
    ? SOFT_BG.purple
    : starred && forceShowOwner
      ? SOFT_BG.orange
      : BRANCH.wash

  return (
    <HStack alignment="top" spacing={12} padding={{ vertical: 6 }}>
      {isOtherOwner && gist.owner?.avatarUrl ? (
        <AvatarView url={gist.owner.avatarUrl} size={39} />
      ) : (
        <ZStack
          alignment="center"
          frame={{ width: 39, height: 39 }}
          background={<RoundedRectangle cornerRadius={11} fill={badgeBg} />}
          fixedSize
        >
          <Image systemName={badgeIcon} font={17} fontWeight="semibold" foregroundStyle={badgeColor} />
        </ZStack>
      )}

      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack alignment="center" spacing={5}>
          <Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink} lineLimit={1}>
            {primaryName}
          </Text>
          {pinned ? (
            <Image systemName="pin.fill" font={10} foregroundStyle={BRANCH.accent} />
          ) : null}
          {starred && !forceShowOwner ? (
            <Image systemName="star.fill" font={10} foregroundStyle={COLOR_ORANGE} />
          ) : null}
          {!gist.public ? <Image systemName="lock" font={11} foregroundStyle={BRANCH.muted} /> : null}
          <Spacer minLength={0} />
          {updated ? (
            <Text font={11} foregroundStyle={BRANCH.muted} lineLimit={1} minimumScaleFactor={0.75}>
              {updated}
            </Text>
          ) : null}
        </HStack>

        {gist.description && gist.description !== primaryName ? (
          <Text font={13} foregroundStyle={BRANCH.muted} lineLimit={1}>
            {gist.description}
          </Text>
        ) : null}

        <HStack alignment="center" spacing={10}>
          {showOwner ? (
            <Text font={11} foregroundStyle={BRANCH.muted} lineLimit={1}>
              @{ownerLogin}
            </Text>
          ) : null}
          {primaryLang ? <LanguageDot language={primaryLang} fontSize={12} dotSize={8} /> : null}
          <Text font={11} foregroundStyle={BRANCH.muted} lineLimit={1}>
            {gist.files.length} 个文件
          </Text>
          <Text font={11} foregroundStyle={BRANCH.muted} lineLimit={1}>{gist.public ? "公开" : "私密"}</Text>
          {gist.comments > 0 ? <Text font={11} foregroundStyle={BRANCH.muted} lineLimit={1}>{gist.comments} 评论</Text> : null}
        </HStack>
      </VStack>
    </HStack>
  )
}

function CreateGistFileRow({
  index,
  canRemove,
  initialFilename,
  initialContent,
  onChangeFilename,
  onChangeContent,
  onRegister,
  onRemove,
}: {
  index: number
  canRemove: boolean
  initialFilename: string
  initialContent: string
  onChangeFilename: (v: string) => void
  onChangeContent: (v: string) => void
  onRegister: (getters: { getFilename: () => string; getContent: () => string } | null) => void
  onRemove: () => void
}) {
  const filename = useObservableField(initialFilename)
  const content = useObservableField(initialContent)

  useEffect(() => {
    onRegister({
      getFilename: filename.getValue,
      getContent: content.getValue,
    })
    return () => {
      onRegister(null)
    }
  }, [filename.obs, content.obs])

  useEffect(() => {
    if (typeof filename.obs.subscribe !== "function") return
    const listener = (v: string) => onChangeFilename(String(v ?? ""))
    filename.obs.subscribe(listener)
    return () => {
      if (typeof filename.obs.unsubscribe === "function") {
        filename.obs.unsubscribe(listener)
      }
    }
  }, [filename.obs])

  useEffect(() => {
    if (typeof content.obs.subscribe !== "function") return
    const listener = (v: string) => onChangeContent(String(v ?? ""))
    content.obs.subscribe(listener)
    return () => {
      if (typeof content.obs.unsubscribe === "function") {
        content.obs.unsubscribe(listener)
      }
    }
  }, [content.obs])

  return (
    <Section
      header={
        <HStack alignment="center">
          <Text>文件 {index + 1}</Text>
          <Spacer />
          {canRemove ? (
            <Button title="移除" role="destructive" action={onRemove} />
          ) : null}
        </HStack>
      }
    >
      <FormRow
        label="文件名"
        observable={filename.obs}
        prompt="例如 notes.md"
      />
      <TextField
        title="粘贴或输入代码/文本内容"
        value={content.obs}
        axis="vertical"
        lineLimit={{ min: 5, max: 14 }}
      />
    </Section>
  )
}

function CreateGistSheet({
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  busy: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (payload: {
    description: string
    isPublic: boolean
    files: Array<{ filename: string; content: string }>
  }) => void
}) {
  const desc = useObservableField("")
  const [isPublic, setIsPublic] = useState(false)
  const nextIdRef = useRef(2)
  const filesDataRef = useRef<Map<number, { filename: string; content: string }>>(
    new Map([[1, { filename: "snippet.txt", content: "" }]])
  )
  const fileGettersRef = useRef<Map<number, { getFilename: () => string; getContent: () => string }>>(
    new Map()
  )
  const [fileIds, setFileIds] = useState<number[]>([1])

  function handleAddFile() {
    const id = nextIdRef.current++
    const used = new Set<string>()
    for (const existingId of fileIds) {
      const getter = fileGettersRef.current.get(existingId)
      const name = (getter ? getter.getFilename() : filesDataRef.current.get(existingId)?.filename || "")
        .trim()
        .toLowerCase()
      if (name) used.add(name)
    }
    let suffix = id
    while (used.has(`file${suffix}.txt`)) {
      suffix++
    }
    filesDataRef.current.set(id, { filename: `file${suffix}.txt`, content: "" })
    setFileIds((prev) => prev.concat(id))
  }

  function handleRemoveFile(id: number) {
    if (fileIds.length <= 1) return
    filesDataRef.current.delete(id)
    fileGettersRef.current.delete(id)
    setFileIds((prev) => prev.filter((item) => item !== id))
  }

  function handleConfirm() {
    const files: Array<{ filename: string; content: string }> = []
    for (const id of fileIds) {
      const getter = fileGettersRef.current.get(id)
      const fallback = filesDataRef.current.get(id)
      if (getter) {
        files.push({ filename: getter.getFilename(), content: getter.getContent() })
      } else if (fallback) {
        files.push({ filename: fallback.filename, content: fallback.content })
      }
    }
    onSubmit({
      description: desc.getValue(),
      isPublic,
      files,
    })
  }

  return (
    <FormSheet
      navigationTitle="新建 Gist"
      confirmTitle={busy ? "创建中…" : "创建"}
      confirmDisabled={busy}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={handleConfirm}
    >
      <Section>
        <FormRow
          label="描述"
          observable={desc.obs}
          prompt="可选描述"
          multiline
        />
        <Toggle title="公开 Gist" value={isPublic} onChanged={setIsPublic} />
      </Section>

      {fileIds.map((id, idx) => {
        const seed = filesDataRef.current.get(id) || { filename: "", content: "" }
        return (
          <CreateGistFileRow
            key={id}
            index={idx}
            canRemove={fileIds.length > 1}
            initialFilename={seed.filename}
            initialContent={seed.content}
            onChangeFilename={(v) => {
              const cur = filesDataRef.current.get(id) || { filename: "", content: "" }
              filesDataRef.current.set(id, { ...cur, filename: v })
            }}
            onChangeContent={(v) => {
              const cur = filesDataRef.current.get(id) || { filename: "", content: "" }
              filesDataRef.current.set(id, { ...cur, content: v })
            }}
            onRegister={(getters) => {
              if (getters) fileGettersRef.current.set(id, getters)
              else fileGettersRef.current.delete(id)
            }}
            onRemove={() => handleRemoveFile(id)}
          />
        )
      })}

      <Section>
        <Button
          title="＋ 添加更多文件"
          disabled={busy || fileIds.length >= 10}
          action={handleAddFile}
        />
      </Section>
    </FormSheet>
  )
}

type GistsNavTarget =
  | { kind: "detail"; gist: GitHubGist; starred: boolean }
  | { kind: "explore"; mode: GistExploreMode }

export function GistsPage() {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [myGists, setMyGists] = useState<GitHubGist[]>(() => readCachedGists())
  const [starredGists, setStarredGists] = useState<GitHubGist[]>(() => readCachedStarredGists())
  const [bookmarked, setBookmarked] = useState<GitHubGist[]>(() => readBookmarkedGists())
  const [pinned, setPinned] = useState<string[]>(() => readPinnedGists())
  const [filter, setFilter] = useState<GistFilter>("all")
  const [query, setQuery] = useState("")
  const [oldest, setOldest] = useState(false)
  const [page, setPage] = useState(() => cachedPagination("gists")?.page ?? 1)
  const [hasMore, setHasMore] = useState(() => cachedPagination("gists")?.hasMore ?? false)
  const [starPage, setStarPage] = useState(() => cachedPagination("gists")?.starPage ?? 1)
  const [hasMoreStars, setHasMoreStars] = useState(() => cachedPagination("gists")?.hasMoreStars ?? false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [navTarget, setNavTarget] = useState<GistsNavTarget | null>(null)
  const [renderLimit, setRenderLimit] = useState(30)

  // 新建 Gist 表单
  const [showCreate, setShowCreate] = useState(false)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [pendingDelete, setPendingDelete] = useState<GitHubGist | null>(null)

  const aliveRef = useRef(true)
  const generation = useRef(0)
  const account = generation.current
  const isCurrent = () => aliveRef.current && generation.current === account
  const reqRef = useRef(0)
  const loadMoreReqRef = useRef(0)
  const inFlightRef = useRef(false)
  const lastRefreshAtRef = useRef(0)
  const lastTokenPresentRef = useRef(hasToken())
  const currentLogin = getVerifiedUser()?.login || ""

  useEffect(() => {
    aliveRef.current = true
    const syncFromStore = () => {
      if (!aliveRef.current) return
      const cursor = cachedPagination("gists")
      setPage(cursor?.page ?? 1)
      setHasMore(cursor?.hasMore ?? false)
      setStarPage(cursor?.starPage ?? 1)
      setHasMoreStars(cursor?.hasMoreStars ?? false)
      setMyGists(readCachedGists())
      setStarredGists(readCachedStarredGists())
      setBookmarked(readBookmarkedGists())
      setPinned(readPinnedGists())
      setError(null)
    }
    const unsub = subscribePreload("gists", () => {
      syncFromStore()
      setLoading(false)
      lastRefreshAtRef.current = Date.now()
    })
    const unsubReset = subscribeCacheReset(() => {
      generation.current++
      reqRef.current++
      loadMoreReqRef.current++
      setNavTarget(null)
      setPendingDelete(null)
      setShowCreate(false)
      setCreateBusy(false)
      setCreateError(null)
      setQuery("")
      setFilter("all")
      inFlightRef.current = false
      lastTokenPresentRef.current = hasToken()
      setLoading(false)
      setLoadingMore(false)
      setBusyMessage(null)
      syncFromStore()
      lastRefreshAtRef.current = 0
    })
    if (!isPreloadInFlight("gists") && !isPreloadFresh("gists")) {
      void refreshGists(myGists.length > 0 || starredGists.length > 0, true)
    }
    return () => {
      aliveRef.current = false
      generation.current++
      reqRef.current++
      loadMoreReqRef.current++
      unsub()
      unsubReset()
    }
  }, [])

  async function refreshGists(silent = false, warm = false) {
    if (!isCurrent() || inFlightRef.current || isPreloadInFlight("gists")) return
    const seq = ++reqRef.current
    loadMoreReqRef.current++
    setLoadingMore(false)
    const tokenNow = hasToken()
    lastTokenPresentRef.current = tokenNow
    if (!tokenNow) {
      setMyGists([])
      setStarredGists([])
      setHasMore(false)
      setHasMoreStars(false)
      setError(null)
      setLoading(false)
      return
    }
    inFlightRef.current = true
    const finishSync = beginPageSync("gists")
    lastRefreshAtRef.current = Date.now()
    if (!silent) setLoading(true)
    setError(null)
    try {
      const [mineRes, starredRes] = await Promise.allSettled([
        listMyGists(1, 50),
        listStarredGists(1, 50),
      ])
      if (!aliveRef.current || seq !== reqRef.current) return
      if (mineRes.status === "fulfilled") {
        setMyGists(mineRes.value.gists)
        setPage(1)
        setHasMore(mineRes.value.hasMore)
        try { writeCachedGists(mineRes.value.gists) } catch { /* 忽略 */ }
      }
      if (starredRes.status === "fulfilled") {
        setStarredGists(starredRes.value.gists)
        setStarPage(1)
        setHasMoreStars(starredRes.value.hasMore)
        try { writeCachedStarredGists(starredRes.value.gists) } catch { /* 忽略 */ }
      }
      setBookmarked(readBookmarkedGists())
      setPinned(readPinnedGists())
      if (mineRes.status === "rejected") throw mineRes.reason
      if (starredRes.status === "rejected") throw starredRes.reason
      markChannelSynced("gists", { page: 1, hasMore: mineRes.value.hasMore, starPage: 1, hasMoreStars: starredRes.value.hasMore })
      if (warm) warmHomeGists(mineRes.value.gists, readCachedStarredGists())
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      finishSync()
      if (seq === reqRef.current) inFlightRef.current = false
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function loadMoreGists(stars = false) {
    if (!isCurrent() || inFlightRef.current || isPreloadInFlight("gists") || loadingMore || !hasToken()) return
    if (!(stars ? hasMoreStars : hasMore)) return
    const seq = ++loadMoreReqRef.current
    setLoadingMore(true)
    const finish = beginPageSync("gists")
    try {
      const nextPage = (stars ? starPage : page) + 1
      const res = await (stars ? listStarredGists : listMyGists)(nextPage, 50)
      if (!isCurrent() || seq !== loadMoreReqRef.current) return
      const cursor = { page, hasMore, starPage, hasMoreStars }
      if (stars) {
        cursor.starPage = nextPage
        cursor.hasMoreStars = res.hasMore
        setStarPage(nextPage)
        setHasMoreStars(res.hasMore)
      } else {
        cursor.page = nextPage
        cursor.hasMore = res.hasMore
        setPage(nextPage)
        setHasMore(res.hasMore)
      }
      markChannelSynced("gists", cursor)
      const update = stars ? setStarredGists : setMyGists
      const save = stars ? writeCachedStarredGists : writeCachedGists
      update((prev) => {
        if (!isCurrent() || seq !== loadMoreReqRef.current) return prev
        const next = mergeGists(prev, res.gists)
        try { save(next) } catch { /* 保留内存列表 */ }
        return next
      })
      setRenderLimit(n => n + 50)
    } catch (e: any) {
      if (aliveRef.current && seq === loadMoreReqRef.current) showToast("加载更多失败：" + String(e?.message || e), "error")
    } finally {
      finish()
      if (aliveRef.current && seq === loadMoreReqRef.current) setLoadingMore(false)
    }
  }

  function handleAppear() {
    setPinned(readPinnedGists())
    setBookmarked(readBookmarkedGists())
    const tokenChanged = hasToken() !== lastTokenPresentRef.current
    if (!tokenChanged && (isPreloadInFlight("gists") || isPreloadFresh("gists"))) {
      setMyGists(readCachedGists())
      setStarredGists(readCachedStarredGists())
      return
    }
    const stale = Date.now() - lastRefreshAtRef.current > 3000
    if (tokenChanged || stale) {
      void refreshGists(!tokenChanged && (myGists.length > 0 || starredGists.length > 0))
    }
  }

  const pinSet = useMemo(() => new Set(pinned), [pinned])
  const myGistSet = useMemo(() => new Set(myGists.map((g) => g.id)), [myGists])
  const starredSet = useMemo(() => new Set(starredGists.map((g) => g.id)), [starredGists])

  const personalGists = useMemo(() => {
    return mergeGists(myGists, bookmarked)
      .map((gist) => ({
        gist,
        priority: pinSet.has(gist.id) ? 0 : 1,
        time: Date.parse(gist.updatedAt) || 0,
      }))
      .sort((a, b) => a.priority - b.priority || (oldest ? a.time - b.time : b.time - a.time))
      .map(({ gist }) => gist)
  }, [myGists, bookmarked, pinSet, oldest])

  const allUniqueGists = useMemo(
    () => mergeGists(personalGists, starredGists),
    [personalGists, starredGists]
  )

  const stats = useMemo(() => {
    let pinnedCount = 0
    let secretCount = 0
    for (const g of allUniqueGists) {
      if (pinSet.has(g.id)) pinnedCount++
    }
    for (const g of personalGists) {
      if (!g.public) secretCount++
    }
    return {
      myCount: personalGists.length,
      starredCount: starredGists.length,
      pinnedCount,
      secretCount,
    }
  }, [allUniqueGists, personalGists, starredGists, pinSet])

  const visibleGists = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base =
      filter === "starred"
        ? starredGists
        : filter === "pinned"
          ? allUniqueGists.filter((g) => pinSet.has(g.id))
          : filter === "secret"
            ? personalGists.filter((g) => !g.public)
            : personalGists
    const ordered = filter === "starred" || filter === "pinned"
      ? base.map((gist) => ({ gist, time: Date.parse(gist.updatedAt) || 0 }))
          .sort((a, b) => oldest ? a.time - b.time : b.time - a.time)
          .map(({ gist }) => gist)
      : base
    if (!q) return ordered
    return ordered.filter(
      (g) =>
        g.description.toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q) ||
        (g.owner?.login || "").toLowerCase().includes(q) ||
        g.files.some(
          (f) =>
            f.filename.toLowerCase().includes(q) ||
            (f.language || "").toLowerCase().includes(q)
        )
    )
  }, [personalGists, starredGists, allUniqueGists, filter, query, pinSet, oldest])

  async function handleOpenAnyGist() {
    const input = await Dialog.prompt({
      title: "打开任意 Gist",
      message: "输入 Gist ID 或完整链接（https://gist.github.com/...），将加入列表并立即访问。",
      placeholder: "Gist ID 或链接",
      confirmLabel: "打开",
      cancelLabel: "取消",
    })
    if (!isCurrent() || !input || !input.trim()) return
    const id = parseGistIdInput(input)
    setBusyMessage(`正在读取 Gist ${id.slice(0, 8)}…`)
    try {
      const detail = await getGist(id)
      if (!isCurrent()) return
      const nextBookmarks = upsertBookmarkedGist(detail)
      setBookmarked(nextBookmarks)
      setNavTarget({ kind: "detail", gist: detail, starred: starredSet.has(detail.id) })
    } catch (e: any) {
      if (isCurrent()) showToast("读取失败：" + String(e?.message || e), "error")
    } finally {
      if (isCurrent()) setBusyMessage(null)
    }
  }

  async function handleCreateGist(payload: {
    description: string
    isPublic: boolean
    files: Array<{ filename: string; content: string }>
  }) {
    const filesMap: Record<string, { content: string }> = {}
    const seen = new Set<string>()
    for (const item of payload.files) {
      const name = item.filename.trim()
      if (!name) {
        setCreateError("每个文件都必须填写文件名")
        return
      }
      if (name.includes("/")) {
        setCreateError(`文件名「${name}」不能包含斜杠 /`)
        return
      }
      const key = name.toLowerCase()
      if (seen.has(key)) {
        setCreateError(`存在重复文件名「${name}」`)
        return
      }
      seen.add(key)
      if (!item.content) {
        setCreateError(`文件「${name}」内容不能为空（GitHub Gist 不允许空文件）`)
        return
      }
      filesMap[name] = { content: item.content }
    }
    if (Object.keys(filesMap).length === 0) {
      setCreateError("请至少添加一个文件")
      return
    }
    setCreateBusy(true)
    setCreateError(null)
    try {
      const created = await createGist({
        description: payload.description.trim(),
        public: payload.isPublic,
        files: filesMap,
      })
      if (!isCurrent()) return
      setMyGists((prev) => {
        const next = [created, ...prev.filter((g) => g.id !== created.id)]
        try { writeCachedGists(next) } catch { /* 忽略 */ }
        return next
      })
      setShowCreate(false)
      showToast(`Gist 已创建（${created.files.length} 个文件）`, "success")
    } catch (e: any) {
      if (isCurrent()) setCreateError(String(e?.message || e))
    } finally {
      if (isCurrent()) setCreateBusy(false)
    }
  }

  function handleForkCreated(forked: GitHubGist) {
    if (!isCurrent()) return
    setMyGists((prev) => {
      const next = [forked, ...prev.filter((g) => g.id !== forked.id)]
      try { writeCachedGists(next) } catch { /* 忽略 */ }
      return next
    })
  }

  function handleTogglePin(gist: GitHubGist) {
    try {
      const next = togglePinnedGist(gist.id)
      setPinned(next)
      const nowPinned = next.includes(gist.id)
      const name = gist.files[0]?.filename || gist.id.slice(0, 8)
      showToast(nowPinned ? `已置顶 ${name}` : `已取消置顶 ${name}`, "success")
    } catch { showToast("置顶状态保存失败，请重试", "error") }
  }

  async function handleUnstar(gist: GitHubGist) {
    const name = gist.files[0]?.filename || gist.id.slice(0, 8)
    setBusyMessage(`正在取消星标「${name}」…`)
    try {
      await unstarGist(gist.id)
      if (!isCurrent()) return
      setStarredGists((prev) => {
        const next = prev.filter((g) => g.id !== gist.id)
        try { writeCachedStarredGists(next) } catch { /* 忽略 */ }
        return next
      })
      showToast(`已取消星标 ${name}`, "success")
    } catch (e: any) {
      if (isCurrent()) showToast("取消星标失败：" + String(e?.message || e), "error")
    } finally {
      if (isCurrent()) setBusyMessage(null)
    }
  }

  function removeLocalEntry(key: string) {
    try {
      setBookmarked(removeBookmarkedGist(key))
      setPinned(removePinnedGist(key))
      return true
    } catch { return false }
  }

  async function confirmDeleteOrRemove() {
    const target = pendingDelete
    setPendingDelete(null)
    if (!target) return
    const isExternalOnly = !myGistSet.has(target.id)
    if (isExternalOnly) {
      if (!removeLocalEntry(target.id)) return showToast("本地移除未完成，请重试", "error")
      showToast("已从列表移除", "success")
      return
    }
    setBusyMessage("正在删除 Gist…")
    try {
      await deleteGist(target.id)
      if (!isCurrent()) return
      setMyGists((prev) => {
        const next = prev.filter((g) => g.id !== target.id)
        try { writeCachedGists(next) } catch { /* 忽略 */ }
        return next
      })
      setStarredGists((prev) => {
        const nextStarred = prev.filter((g) => g.id !== target.id)
        try { writeCachedStarredGists(nextStarred) } catch { /* 忽略 */ }
        return nextStarred
      })
      const removed = removeLocalEntry(target.id)
      if (!removed) return showToast("Gist 已删除，本地收藏清理未完成", "warning")
      showToast("已删除 Gist", "success")
    } catch (e: any) {
      if (isCurrent()) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (isCurrent()) setBusyMessage(null)
    }
  }

  const configured = hasToken()
  const hasAnyGists = stats.myCount > 0 || stats.starredCount > 0

  const moreMine = filter !== "starred" && hasMore
  const moreStars = (filter === "starred" || filter === "pinned") && hasMoreStars
  const listOrder = (
    <ListOrder
      title={`${filter === "starred" ? "星标 Gist" : filter === "pinned" ? "置顶 Gist" : filter === "secret" ? "私密 Gist" : "我的 Gist"}（${visibleGists.length}${moreMine || moreStars ? "+" : ""}）`}
      loading={loading}
      oldest={oldest}
      onToggle={() => { setOldest((v) => !v); setRenderLimit(30) }}
    />
  )

  return (
    <List
      {...rootListStyle}
      background={<ListBackdrop />}
      navigationTitle="Gist"
      navigationBarTitleDisplayMode="inline"
      listSectionSpacing={12}
      scrollDismissesKeyboard="interactively"
      onAppear={handleAppear}
      refreshable={() => refreshGists(false)}
      overlay={busyMessage ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> } : undefined}
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget ? (
          navTarget.kind === "detail" ? (
            <GistDetailPage
              key={navTarget.gist.id}
              gistId={navTarget.gist.id}
              initialGist={navTarget.gist}
              initialStarred={navTarget.starred}
              onForkCreated={handleForkCreated}
              onUpdated={(updated) => {
                if (!isCurrent()) return
                const hasDiff = (g: GitHubGist) =>
                  g.description !== updated.description ||
                  g.updatedAt !== updated.updatedAt ||
                  g.comments !== updated.comments ||
                  g.files.length !== updated.files.length ||
                  g.files.some((f, idx) => g.files[idx]?.filename !== f.filename)
                setMyGists((prev) => {
                  const idx = prev.findIndex((g) => g.id === updated.id)
                  if (idx < 0 || !hasDiff(prev[idx])) return prev
                  const next = prev.slice()
                  next[idx] = updated
                  try { writeCachedGists(next) } catch { /* 忽略 */ }
                  return next
                })
                setStarredGists((prev) => {
                  const idx = prev.findIndex((g) => g.id === updated.id)
                  if (idx < 0 || !hasDiff(prev[idx])) return prev
                  const next = prev.slice()
                  next[idx] = updated
                  try { writeCachedStarredGists(next) } catch { /* 忽略 */ }
                  return next
                })
              }}
              onDeleted={(deletedId) => {
                if (!isCurrent()) return
                setMyGists((prev) => {
                  const next = prev.filter((g) => g.id !== deletedId)
                  try { writeCachedGists(next) } catch { /* 忽略 */ }
                  return next
                })
                setStarredGists((prev) => {
                  const next = prev.filter((g) => g.id !== deletedId)
                  try { writeCachedStarredGists(next) } catch { /* 忽略 */ }
                  return next
                })
                if (!removeLocalEntry(deletedId)) showToast("已删除，本地收藏清理未完成", "warning")
              }}
              onStarChanged={(targetId, nowStarred, nextGist) => {
                if (!isCurrent()) return
                setStarredGists((prev) => {
                  const filtered = prev.filter((g) => g.id !== targetId)
                  const next = nowStarred && nextGist ? [nextGist, ...filtered] : filtered
                  try { writeCachedStarredGists(next) } catch { /* 忽略 */ }
                  return next
                })
              }}
            />
          ) : (
            <GistExplorePage
              key={`explore:${navTarget.mode}`}
              initialMode={navTarget.mode}
              onBookmarked={() => setBookmarked(readBookmarkedGists())}
              onForkCreated={handleForkCreated}
            />
          )
        ) : <Text />,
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
      sheet={{
        isPresented: showCreate,
        onChanged: (presented: boolean) => { if (!presented && !createBusy) setShowCreate(false) },
        content: showCreate ? (
          <CreateGistSheet
            busy={createBusy}
            error={createError}
            onCancel={() => setShowCreate(false)}
            onSubmit={(payload) => void handleCreateGist(payload)}
          />
        ) : <></>,
      }}
      alert={{
        title: pendingDelete
          ? myGistSet.has(pendingDelete.id)
            ? "永久删除 Gist？"
            : "移除关注的 Gist？"
          : "",
        message: (
          <Text>
            {pendingDelete
              ? myGistSet.has(pendingDelete.id)
                ? `将永久删除「${pendingDelete.files[0]?.filename || pendingDelete.description || pendingDelete.id}」，不可恢复。`
                : `仅从当前列表移除「${pendingDelete.files[0]?.filename || pendingDelete.id}」，不会影响原 Gist。`
              : ""}
          </Text>
        ),
        isPresented: pendingDelete !== null,
        onChanged: (presented: boolean) => { if (!presented) setPendingDelete(null) },
        actions: (
          <>
            <Button title="取消" role="cancel" action={() => setPendingDelete(null)} />
            <Button
              title={pendingDelete && myGistSet.has(pendingDelete.id) ? "确认删除" : "移除"}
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
            <Menu title="更多" systemImage="plus.circle.fill">
              {configured ? (
                <Button
                  title="新建 Gist"
                  systemImage="doc.badge.plus"
                  action={() => { setCreateError(null); setShowCreate(true) }}
                />
              ) : null}
              <Button
                title="发现公开 Gist"
                systemImage="globe"
                action={() => setNavTarget({ kind: "explore", mode: "discover" })}
              />
              <Button
                title="按用户名查看 Gist"
                systemImage="person.crop.circle.badge.magnifyingglass"
                action={() => setNavTarget({ kind: "explore", mode: "user" })}
              />
              <Button
                title="打开任意 Gist（ID / 链接）"
                systemImage="magnifyingglass"
                action={() => void handleOpenAnyGist()}
              />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
    >
      {hasAnyGists ? (
        <Section>
          <VStack {...overviewLayout}>
            <BranchOverview
              myCount={stats.myCount}
              starredCount={stats.starredCount}
              pinnedCount={stats.pinnedCount}
              restrictedKey="secret"
              restrictedCount={stats.secretCount}
              activeFilter={filter}
              onSelectFilter={(next) => {
                setFilter(next)
                setRenderLimit(30)
              }}
            />
            <BranchSearch
              title="搜索文件名、描述或语言"
              query={query}
              onChange={(value) => { setQuery(value); setRenderLimit(30) }}
            />
            {!error ? <VStack padding={{ horizontal: 20 }}>{listOrder}</VStack> : null}
          </VStack>
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text font="caption" foregroundStyle={COLOR_ORANGE}>
            同步 Gist 失败：{error}（请确认 Token 包含 gist 权限）
          </Text>
        </Section>
      ) : null}

      {!configured && !hasAnyGists ? (
        <Section>
          <VStack alignment="center" spacing={12} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: "infinity" }}>
            <ZStack
              alignment="center"
              frame={{ width: 56, height: 56 }}
              background={<RoundedRectangle cornerRadius={15} fill={SOFT_BG.blue} />}
            >
              <Image systemName="doc.plaintext.fill" font={24} foregroundStyle={COLOR_ACCENT} />
            </ZStack>
            <Text font="headline" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
              先配置 GitHub Token
            </Text>
            <Text font="subheadline" foregroundStyle={COLOR_SECONDARY_LABEL} multilineTextAlignment="center">
              在底部「设置」页配置带 gist 权限的 Token 后，即可直接管理你的公开、私密与星标 Gist。
            </Text>
            <HStack spacing={10}>
              <Button buttonStyle="plain" action={() => setNavTarget({ kind: "explore", mode: "discover" })}>
                <ZStack alignment="center" background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.blue} />}>
                  <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} padding={{ horizontal: 14, vertical: 10 }}>
                    发现公开 Gist
                  </Text>
                </ZStack>
              </Button>
              <Button buttonStyle="plain" action={() => void handleOpenAnyGist()}>
                <ZStack alignment="center" background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.tile} />}>
                  <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_LABEL} padding={{ horizontal: 14, vertical: 10 }}>
                    按 ID / 链接打开
                  </Text>
                </ZStack>
              </Button>
            </HStack>
          </VStack>
        </Section>
      ) : (
        <Section
          header={!hasAnyGists || error ? listOrder : undefined}
          footer={
            moreMine || moreStars ? (
              <VStack spacing={6} frame={{ maxWidth: "infinity" }}>
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>数量和筛选仅统计已加载的 Gist</Text>
                {moreMine ? <Button title={loadingMore ? "加载中…" : "加载更多 Gist"}
                  disabled={loadingMore} action={() => void loadMoreGists()} /> : null}
                {moreStars ? <Button title="加载更多星标 Gist" disabled={loadingMore}
                  action={() => void loadMoreGists(true)} /> : null}
              </VStack>
            ) : undefined
          }
        >


          {loading && !hasAnyGists ? (
            <HStack spacing={8}>
              <ProgressView />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在从 GitHub 加载 Gist…</Text>
            </HStack>
          ) : visibleGists.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
              {filter === "starred" ? "暂无星标 Gist" : filter === "pinned" ? "暂无置顶 Gist" : "没有匹配的 Gist"}
            </Text>
          ) : (
            visibleGists.slice(0, renderLimit).map((gist) => {
              const isPinned = pinSet.has(gist.id)
              const isStarred = starredSet.has(gist.id)
              const isOwned = myGistSet.has(gist.id)
              return (
                <HStack
                  key={`${filter}:${gist.id}`}
                  listRowBackground={<Rectangle fill={BRANCH.surface} />}
                  alignment="center"
                  trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: filter === "starred"
                      ? [
                          <Button
                            title={isPinned ? "取消置顶" : "置顶"}
                            tint={SWIPE.alternate}
                            action={() => handleTogglePin(gist)}
                          />,
                          <Button
                            title="取消星标"
                            tint={SWIPE.destructive}
                            action={() => void handleUnstar(gist)}
                          />,
                        ]
                      : [
                          <Button
                            title={isPinned ? "取消置顶" : "置顶"}
                            tint={SWIPE.alternate}
                            action={() => handleTogglePin(gist)}
                          />,
                          <Button
                            title="复制链接"
                            tint={SWIPE.normal}
                            action={async () => {
                              await Pasteboard.setString(gist.htmlUrl)
                              showToast("已复制 Gist 链接", "success")
                            }}
                          />,
                          <Button
                            title={isOwned ? "删除" : "移除"}
                            tint={SWIPE.destructive}
                            action={() => setPendingDelete(gist)}
                          />,
                        ],
                  }}
                >
                  <Button
                    buttonStyle="plain"
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    action={() => setNavTarget({ kind: "detail", gist, starred: isStarred })}
                  >
                    <HStack
                      alignment="center"
                      spacing={6}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      contentShape={{ kind: "interaction", shape: "rect" }}
                    >
                      <GistRow
                        gist={gist}
                        pinned={isPinned}
                        starred={isStarred}
                        currentLogin={currentLogin}
                        forceShowOwner={filter === "starred"}
                      />
                    </HStack>
                  </Button>
                </HStack>
              )
            })
          )}
          {visibleGists.length > renderLimit ? (
            <Button
              title={`显示更多 Gist（还有 ${visibleGists.length - renderLimit} 个）`}
              action={() => setRenderLimit((n) => n + 40)}
            />
          ) : null}
        </Section>
      )}
    </List>
  )
}
