/**
 * pages/NotificationsPage.tsx - GitHub 消息通知页（参考官方客户端收件箱）
 *
 * - 支持「全部 / 未读 / 重点」原生液态玻璃分段筛选与按仓库筛选
 * - 展示类型状态图标、未读圆点、仓库/编号、标题、来源原因与相对时间
 * - 点击消息自动标为已读并跳转到对应仓库的 Issue / PR（GitHubItemDetailPage）、
 *   Commit、Release 或仓库主页；左滑支持标记已读或标为完成
 */

import {
  Button,
  Circle,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  Rectangle,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
  Widget,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { ListBackdrop } from "../components/ListBackdrop"
import type { GitHubNotification, NotificationActivity } from "../types/github"
import {
  fetchNotificationActivities,
  listNotifications,
  markAllNotificationsRead,
  markNotificationDone,
  markNotificationRead,
  parseNotificationTarget,
} from "../api/githubApi"
import { hasToken } from "../services/authStore"
import {
  readCachedNotificationActivities,
  readCachedNotifications,
  writeCachedNotificationActivities,
  writeCachedNotifications,
} from "../services/remoteStore"
import {
  beginPageSync,
  cachedPagination,
  isPreloadFresh,
  isPreloadInFlight,
  markChannelSynced,
  subscribeCacheReset,
  subscribePreload,
} from "../services/preloader"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubItemDetailPage } from "./GitHubItemDetailPage"
import { CommitDetailPage } from "./CommitDetailPage"
import { ReleasesPage } from "./ReleasesPage"
import { ActionsPage } from "./ActionsPage"
import { RepoDetailPage } from "./RepoDetailPage"
import { relativeTime } from "../utils/format"
import { BRANCH, rootListStyle, SOFT_BG } from "../constants/theme"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type InboxFilter = "all" | "unread" | "participating"

function reloadWidgetsSafely(): void {
  try {
    if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
      Widget.reloadAll()
    }
  } catch {
    // 忽略小组件刷新异常
  }
}

const REASON_LABELS: Record<string, string> = {
  mention: "提及了你",
  team_mention: "提及了你的团队",
  author: "你创建的",
  comment: "新评论动态",
  assign: "指派给了你",
  review_requested: "请求你审查代码",
  state_change: "状态已变更",
  subscribed: "关注的仓库更新",
  ci_activity: "Actions 运行状态",
  security_alert: "安全告警",
  approval_requested: "等待部署审批",
  manual: "手动订阅",
}

function reasonText(reason: string, type: string): string {
  if (REASON_LABELS[reason]) return REASON_LABELS[reason]
  if (type === "Release") return "新版本发布"
  if (type === "PullRequest") return "Pull Request 动态"
  if (type === "Issue") return "Issue 动态"
  return reason || "通知"
}

function subjectVisual(
  type: string,
  state?: NotificationActivity["state"]
): { icon: string; color: any; bg: { light: string; dark: string } } {
  switch (type) {
    case "Issue":
      if (state === "closed") return { icon: "checkmark.circle", color: BRANCH.purple, bg: SOFT_BG.purple }
      if (state === "closed_not_planned") return { icon: "slash.circle", color: COLOR_SECONDARY_LABEL, bg: SOFT_BG.gray }
      return { icon: "smallcircle.filled.circle", color: BRANCH.accent, bg: SOFT_BG.green }
    case "PullRequest":
      if (state === "merged") return { icon: "arrow.triangle.merge", color: BRANCH.purple, bg: SOFT_BG.purple }
      if (state === "closed") return { icon: "xmark.circle", color: COLOR_RED, bg: SOFT_BG.red }
      if (state === "open") return { icon: "arrow.triangle.merge", color: BRANCH.accent, bg: SOFT_BG.green }
      return { icon: "arrow.triangle.merge", color: BRANCH.purple, bg: SOFT_BG.purple }
    case "Release":
      return { icon: "tag", color: BRANCH.gold, bg: SOFT_BG.orange }
    case "Commit":
      return { icon: "clock.arrow.circlepath", color: COLOR_SECONDARY_LABEL, bg: SOFT_BG.gray }
    case "CheckSuite":
      return { icon: "play.circle.fill", color: COLOR_ORANGE, bg: SOFT_BG.orange }
    case "Discussion":
      return { icon: "bubble.left.and.bubble.right", color: COLOR_ACCENT, bg: SOFT_BG.blue }
    default:
      return { icon: "bell.fill", color: COLOR_SECONDARY_LABEL, bg: SOFT_BG.gray }
  }
}

function formatRepoAndNumber(n: GitHubNotification): string {
  const target = parseNotificationTarget(n)
  const displayRepo = n.repository.fullName.replace("/", " / ")
  if (target.kind === "issue_or_pr") {
    return `${displayRepo} #${target.number}`
  }
  return displayRepo
}

function NotificationDestination({
  notification,
  onOpened,
}: {
  notification: GitHubNotification
  onOpened: (n: GitHubNotification) => void
}) {
  const target = parseNotificationTarget(notification)
  useEffect(() => {
    onOpened(notification)
  }, [notification.id])

  if (target.kind === "issue_or_pr") {
    return <GitHubItemDetailPage fullName={target.fullName} number={target.number} />
  }
  if (target.kind === "commit") {
    return <CommitDetailPage fullName={target.fullName} sha={target.sha} />
  }
  if (target.kind === "release") {
    return <ReleasesPage fullName={target.fullName} />
  }
  if (target.kind === "actions") {
    return <ActionsPage fullName={target.fullName} />
  }
  return <RepoDetailPage fullName={target.fullName} />
}

export function NotificationsPage() {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [items, setItems] = useState<GitHubNotification[]>(() => readCachedNotifications())
  const [activities, setActivities] = useState<Record<string, NotificationActivity>>(
    () => readCachedNotificationActivities()
  )
  const [filter, setFilter] = useState<InboxFilter>("all")
  const [repoFilter, setRepoFilter] = useState<string>("__all__")
  const [page, setPage] = useState(() => cachedPagination("notifications")?.page ?? 1)
  const [hasMore, setHasMore] = useState(() => cachedPagination("notifications")?.hasMore ?? false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedNotification, setSelectedNotification] = useState<GitHubNotification | null>(null)

  const aliveRef = useRef(true)
  const generation = useRef(0)
  const account = generation.current
  const isCurrent = () => aliveRef.current && generation.current === account
  const filterRef = useRef(filter)
  const seqRef = useRef(0)
  const inFlightRef = useRef(false)
  const lastRefreshRef = useRef(0)
  const lastTokenRef = useRef(hasToken())

  useEffect(() => {
    aliveRef.current = true
    const syncFromStore = () => {
      if (!aliveRef.current) return
      const cursor = cachedPagination("notifications")
      setPage(cursor?.page ?? 1)
      setHasMore(cursor?.hasMore ?? false)
      setItems(readCachedNotifications())
      setActivities(readCachedNotificationActivities())
      setError(null)
    }
    const unsubActivities = subscribePreload("activities", () => {
      setActivities(readCachedNotificationActivities())
    })
    const unsub = subscribePreload("notifications", () => {
      if (filterRef.current === "participating") return
      syncFromStore()
      setLoading(false)
      lastRefreshRef.current = Date.now()
    })
    const unsubReset = subscribeCacheReset(() => {
      generation.current++
      seqRef.current++
      setSelectedNotification(null)
      filterRef.current = "all"
      setFilter("all")
      setRepoFilter("__all__")
      inFlightRef.current = false
      lastTokenRef.current = hasToken()
      setLoading(false)
      setLoadingMore(false)
      setBusyMessage(null)
      syncFromStore()
      lastRefreshRef.current = 0
    })
    if (!isPreloadInFlight("notifications") && !isPreloadFresh("notifications")) {
      void loadPage(1, false, items.length > 0)
    }
    return () => {
      aliveRef.current = false
      generation.current++
      seqRef.current++
      unsub()
      unsubActivities()
      unsubReset()
    }
  }, [])

  async function loadPage(
    targetPage: number,
    append: boolean,
    silent = false,
    filterOverride?: InboxFilter
  ) {
    if (!isCurrent() || (inFlightRef.current && filterOverride === undefined)) return
    const effectiveFilter = filterOverride ?? filter
    if (effectiveFilter !== "participating" && isPreloadInFlight("notifications") && !isPreloadFresh("notifications")) {
      seqRef.current++
      inFlightRef.current = false
      setItems(readCachedNotifications())
      setPage(1)
      setHasMore(false)
      setLoading(false)
      setLoadingMore(false)
      return
    }
    const seq = ++seqRef.current
    const tokenNow = hasToken()
    lastTokenRef.current = tokenNow
    if (!tokenNow) {
      setItems([])
      setError(null)
      setHasMore(false)
      setLoading(false)
      return
    }
    inFlightRef.current = true
    const finishSync = effectiveFilter !== "participating" && !append ? beginPageSync("notifications") : undefined
    lastRefreshRef.current = Date.now()
    if (append) setLoadingMore(true)
    else if (!silent) setLoading(true)
    setError(null)
    try {
      const res = await listNotifications({
        all: true,
        participating: effectiveFilter === "participating",
        page: targetPage,
        perPage: 50,
      })
      if (!aliveRef.current || seq !== seqRef.current) return
      setItems((prev) => {
        if (!isCurrent()) return prev
        if (!append) return res.notifications
        const seen = new Set(prev.map((e) => e.id))
        const merged = prev.concat(res.notifications.filter((n) => !seen.has(n.id)))
        if (effectiveFilter !== "participating" && seq === seqRef.current) {
          try { writeCachedNotifications(merged) } catch { /* 不影响翻页 */ }
          markChannelSynced("notifications", { page: targetPage, hasMore: res.hasMore })
        }
        return merged
      })
      setPage(targetPage)
      setHasMore(res.hasMore)
      if (!append && effectiveFilter !== "participating") {
        try { writeCachedNotifications(res.notifications) } catch { /* 忽略缓存错误 */ }
        markChannelSynced("notifications", { page: 1, hasMore: res.hasMore })
        reloadWidgetsSafely()
      }
      void fetchNotificationActivities(res.notifications).then((map) => {
        if (!aliveRef.current || seq !== seqRef.current) return
        if (Object.keys(map).length > 0) {
          setActivities((prev) => {
            if (!isCurrent() || seq !== seqRef.current) return prev
            const merged = { ...prev, ...map }
            try { writeCachedNotificationActivities(merged) } catch { /* 忽略 */ }
            return merged
          })
        }
      })
    } catch (e: any) {
      if (!aliveRef.current || seq !== seqRef.current) return
      const raw = String(e?.message || e)
      if (/403|scope|notifications/i.test(raw)) {
        setError("读取消息需要 GitHub Token 开启 notifications 权限（请在设置页更新 Token）。")
      } else {
        setError(raw)
      }
    } finally {
      finishSync?.()
      if (seq === seqRef.current) inFlightRef.current = false
      if (aliveRef.current && seq === seqRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  function handleAppear() {
    const tokenChanged = hasToken() !== lastTokenRef.current
    if (!tokenChanged && filter !== "participating" && (isPreloadInFlight("notifications") || isPreloadFresh("notifications"))) {
      if (page === 1) setItems(readCachedNotifications())
      setActivities(readCachedNotificationActivities())
      return
    }
    const stale = Date.now() - lastRefreshRef.current > 3000
    if (tokenChanged || stale) {
      void loadPage(1, false, !tokenChanged && items.length > 0)
    }
  }

  function handleFilterChange(next: InboxFilter) {
    const needRefetch =
      (filter === "participating" && next !== "participating") ||
      (filter !== "participating" && next === "participating")
    filterRef.current = next
    setFilter(next)
    if (needRefetch) {
      setItems([])
      setPage(1)
      setHasMore(false)
      setRepoFilter("__all__")
      void loadPage(1, false, false, next)
    }
  }

  async function handleMarkRead(n: GitHubNotification, silent = false) {
    if (!n.unread) return
    setItems((prev) => {
      if (!isCurrent()) return prev
      const next = prev.map((x) => (x.id === n.id ? { ...x, unread: false } : x))
      try {
        const cachedBase = filter === "participating" ? readCachedNotifications() : next
        const synced = cachedBase.map((x) => (x.id === n.id ? { ...x, unread: false } : x))
        writeCachedNotifications(synced)
        reloadWidgetsSafely()
      } catch { /* 忽略 */ }
      return next
    })
    try {
      await markNotificationRead(n.id)
      if (!silent && isCurrent()) showToast("已标为已读", "success")
    } catch (e: any) {
      if (isCurrent()) {
        setItems((prev) => {
          if (!isCurrent()) return prev
          const restored = prev.map((x) => (x.id === n.id ? { ...x, unread: true } : x))
          try {
            const cachedBase = filter === "participating" ? readCachedNotifications() : restored
            const synced = cachedBase.map((x) => (x.id === n.id ? { ...x, unread: true } : x))
            writeCachedNotifications(synced)
            reloadWidgetsSafely()
          } catch { /* 忽略 */ }
          return restored
        })
        showToast("标记已读失败：" + String(e?.message || e), "error")
      }
    }
  }

  async function handleMarkDone(n: GitHubNotification) {
    setBusyMessage("正在标为完成…")
    try {
      await markNotificationDone(n.id)
      if (!isCurrent()) return
      setItems((prev) => {
        if (!isCurrent()) return prev
        const next = prev.filter((x) => x.id !== n.id)
        try {
          const cachedBase = filter === "participating" ? readCachedNotifications() : next
          const synced = cachedBase.filter((x) => x.id !== n.id)
          writeCachedNotifications(synced)
          reloadWidgetsSafely()
        } catch { /* 忽略 */ }
        return next
      })
      showToast("已标为完成", "success")
    } catch (e: any) {
      if (isCurrent()) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (isCurrent()) setBusyMessage(null)
    }
  }

  async function handleMarkAllRead() {
    setBusyMessage("正在全部标为已读…")
    try {
      await markAllNotificationsRead()
      if (!isCurrent()) return
      setItems((prev) => {
        if (!isCurrent()) return prev
        const next = prev.map((x) => ({ ...x, unread: false }))
        try {
          const cachedBase = filter === "participating" ? readCachedNotifications() : next
          writeCachedNotifications(cachedBase.map((x) => ({ ...x, unread: false })))
          reloadWidgetsSafely()
        } catch { /* 忽略 */ }
        return next
      })
      showToast("全部消息已标为已读", "success")
    } catch (e: any) {
      if (isCurrent()) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (isCurrent()) setBusyMessage(null)
    }
  }

  const repoOptions = useMemo(() => {
    const names = new Set<string>()
    for (const item of items) {
      if (item.repository.fullName) names.add(item.repository.fullName)
    }
    return Array.from(names).sort()
  }, [items])

  useEffect(() => {
    if (repoFilter !== "__all__" && !repoOptions.includes(repoFilter)) {
      setRepoFilter("__all__")
    }
  }, [repoFilter, repoOptions])

  const unreadCount = useMemo(
    () => items.reduce((acc, n) => acc + (n.unread ? 1 : 0), 0),
    [items]
  )

  const visibleItems = useMemo(() => {
    return items.filter((n) => {
      if (filter === "unread" && !n.unread) return false
      if (repoFilter !== "__all__" && n.repository.fullName !== repoFilter) return false
      return true
    })
  }, [items, filter, repoFilter])

  const today = new Date().setHours(0, 0, 0, 0)
  const groups = useMemo(() => {
    const recent: GitHubNotification[] = []
    const earlier: GitHubNotification[] = []
    for (const item of visibleItems) {
      if (Date.parse(item.updatedAt) >= today) recent.push(item)
      else earlier.push(item)
    }
    const sections = [{ label: "今天", rows: recent }, { label: "更早", rows: earlier }]
    return visibleItems.length ? sections.filter((g) => g.rows.length) : sections.slice(0, 1)
  }, [visibleItems, today])
  const configured = hasToken()

  return (
    <List
      {...rootListStyle}
      background={<ListBackdrop />}
      listSectionSpacing={16}
      navigationTitle="消息"
      navigationBarTitleDisplayMode="inline"
      onAppear={handleAppear}
      refreshable={() => loadPage(1, false, false)}
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> }
          : undefined
      }
      navigationDestination={{
        isPresented: selectedNotification !== null,
        onChanged: (presented: boolean) => { if (!presented) setSelectedNotification(null) },
        content: selectedNotification ? (
          <NotificationDestination
            key={selectedNotification.id}
            notification={selectedNotification}
            onOpened={(opened) => void handleMarkRead(opened, true)}
          />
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
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button action={dismiss}>
              <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
            </Button>
          </ToolbarItem>
          {configured ? (
            <ToolbarItem placement="primaryAction">
              <Menu title="更多" systemImage="ellipsis">
                <Button
                  title="全部标为已读"
                  systemImage="checkmark.circle"
                  action={() => void handleMarkAllRead()}
                  disabled={unreadCount === 0 || busyMessage !== null}
                />
                <Button
                  title="刷新消息"
                  systemImage="arrow.clockwise"
                  action={() => void loadPage(1, false, false)}
                />
              </Menu>
            </ToolbarItem>
          ) : null}
        </Toolbar>
      }
    >
      {configured ? (
        <Section listSectionMargins={{ edges: "horizontal", length: 0 }}>
          {/* 缩进放在透明行内部，避免分组的外圆角切到两条控件。 */}
          <VStack spacing={16} padding={{ horizontal: 16 }} listRowInsets={0} listRowSeparator="hidden"
            listRowBackground={<Rectangle fill="clear" />}>
            <FilledSegmentedControl
              value={filter}
              options={[
                { value: "all" as InboxFilter, title: "全部" },
                { value: "unread" as InboxFilter, title: unreadCount > 0 ? `未读 (${unreadCount}${hasMore ? "+" : ""})` : "未读" },
                { value: "participating" as InboxFilter, title: "重点" },
              ]}
              onChanged={handleFilterChange}
            />
            <HStack spacing={8} padding={{ horizontal: 16 }}
              frame={{ maxWidth: "infinity", minHeight: 48 }}
              background={<RoundedRectangle cornerRadius={16} fill={BRANCH.surface} />}>
              <Menu label={
                <HStack spacing={6} foregroundStyle={BRANCH.ink}
                  frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }}
                  contentShape={{ kind: "interaction", shape: "rect" }}>
                  <Image systemName="line.3.horizontal.decrease" font={14} />
                  <Text font={14} fontWeight="medium" lineLimit={1}>
                    {repoFilter === "__all__" ? "全部仓库" : repoFilter}
                  </Text>
                  <Image systemName="chevron.down" font={10} foregroundStyle={BRANCH.muted} />
                </HStack>
              }>
                <Button title="全部仓库" systemImage={repoFilter === "__all__" ? "checkmark" : undefined}
                  action={() => setRepoFilter("__all__")} />
                {repoOptions.map((repo) => (
                  <Button key={repo} title={repo} systemImage={repoFilter === repo ? "checkmark" : undefined}
                    action={() => setRepoFilter(repo)} />
                ))}
              </Menu>
              <Spacer minLength={0} />
              <Button buttonStyle="plain" disabled={unreadCount === 0 || busyMessage !== null}
                action={() => void handleMarkAllRead()}>
                <HStack spacing={4} foregroundStyle={BRANCH.accent} fixedSize
                  frame={{ minHeight: 44 }} contentShape={{ kind: "interaction", shape: "rect" }}>
                  <Image systemName="checkmark" font={13} />
                  <Text font={13} fontWeight="semibold">全部已读</Text>
                </HStack>
              </Button>
            </HStack>
          </VStack>
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text font="caption" foregroundStyle={COLOR_RED}>
            {error}
          </Text>
        </Section>
      ) : null}

      {!configured ? (
        <Section>
          <VStack alignment="center" spacing={10} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: "infinity" }}>
            <ZStack
              alignment="center"
              frame={{ width: 52, height: 52 }}
              background={
                <RoundedRectangle
                  cornerRadius={14}
                  fill={BRANCH.wash}
                />
              }
            >
              <Image systemName="tray.fill" font={22} foregroundStyle={COLOR_ACCENT} />
            </ZStack>
            <Text font="headline" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
              先配置 GitHub Token
            </Text>
            <Text font="subheadline" foregroundStyle={COLOR_SECONDARY_LABEL} multilineTextAlignment="center">
              在「设置」页配置具备 notifications 权限的 GitHub Token 后，即可接收并查看 Issues、Pull Requests 和仓库消息通知。
            </Text>
          </VStack>
        </Section>
      ) : (
        groups.map(({ label, rows }, index) => (
          <Section key={label} header={rows.length ? (
            <Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>{label}</Text>
          ) : undefined}>
            {loading && visibleItems.length === 0 ? (
              <HStack spacing={8}>
                <ProgressView />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载消息…</Text>
              </HStack>
            ) : visibleItems.length === 0 ? (
              <VStack alignment="center" spacing={8} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: "infinity" }}>
                <ZStack
                  alignment="center"
                  frame={{ width: 46, height: 46 }}
                  background={<RoundedRectangle cornerRadius={13} fill={SOFT_BG.green} />}
                >
                  <Image systemName="checkmark.circle.fill" font={21} foregroundStyle={COLOR_GREEN} />
                </ZStack>
                <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                  {error ? (filter === "unread" ? "暂时无法确认未读状态" : "消息加载失败") : filter !== "unread" ? "暂无消息通知"
                    : hasMore ? "已加载的消息中暂无未读" : repoFilter !== "__all__" ? "此仓库暂无未读消息" : "全部消息已读"}
                </Text>
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {hasMore ? "继续加载以查看更早的消息" : "下拉可重新同步 GitHub 收件箱"}
                </Text>
              </VStack>
            ) : (
              rows.map((n) => {
                const activity = activities[n.id]
                const vis = subjectVisual(n.subject.type, activity?.state)
                const actorAvatar = activity?.actorAvatarUrl || n.repository.ownerAvatarUrl
                const summaryLine = activity?.summaryText || reasonText(n.reason, n.subject.type)
                return (
                  <HStack
                    key={n.id}
                    listRowBackground={<Rectangle fill={BRANCH.surface} />}
                    alignment="center"
                    trailingSwipeActions={{
                      allowsFullSwipe: false,
                      actions: [
                        ...(n.unread
                          ? [
                              <Button
                                title="已读"
                                tint={SWIPE.normal}
                                action={() => void handleMarkRead(n, false)}
                              />,
                            ]
                          : []),
                        <Button
                          title="完成"
                          tint={SWIPE.alternate}
                          action={() => void handleMarkDone(n)}
                        />,
                      ],
                    }}
                  >
                    <Button
                      buttonStyle="plain"
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      action={() => setSelectedNotification(n)}
                    >
                      <HStack
                        alignment="top"
                        spacing={11}
                        padding={{ vertical: 5 }}
                        frame={{ maxWidth: "infinity", alignment: "leading" }}
                        contentShape={{ kind: "interaction", shape: "rect" }}
                      >
                        <ZStack alignment="center" frame={{ width: 39, height: 39 }}
                          background={<RoundedRectangle cornerRadius={11} fill={vis.bg} />} fixedSize>
                          <Image systemName={vis.icon} font={18} fontWeight="medium" foregroundStyle={vis.color} />
                        </ZStack>
                        <VStack alignment="leading" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                          <HStack alignment="center" spacing={5}>
                            {n.unread ? <Circle fill={BRANCH.accent} frame={{ width: 8, height: 8 }} /> : null}
                            <Text font={12} fontWeight="semibold" foregroundStyle={BRANCH.muted} lineLimit={1}>
                              {formatRepoAndNumber(n)}
                            </Text>
                            <Spacer minLength={4} />
                            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                              {relativeTime(n.updatedAt)}
                            </Text>
                          </HStack>

                          <Text
                            font={15}
                            fontWeight={n.unread ? "semibold" : "medium"}
                            foregroundStyle={COLOR_LABEL}
                            lineLimit={2}
                          >
                            {n.subject.title || "(无标题)"}
                          </Text>

                          <HStack alignment="center" spacing={6}>
                            <AvatarView url={actorAvatar} size={15} />
                            <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                              {summaryLine}
                            </Text>
                          </HStack>
                        </VStack>
                      </HStack>
                    </Button>
                  </HStack>
                )
              })
            )}

            {index === groups.length - 1 && hasMore ? (
              <Button
                title={loadingMore ? "加载更多中…" : "加载更多消息"}
                disabled={loadingMore}
                action={() => void loadPage(page + 1, true, false)}
              />
            ) : null}
          </Section>
        ))
      )}
    </List>
  )
}
