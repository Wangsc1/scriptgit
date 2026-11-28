/**
 * pages/HistoryTab.tsx - 历史 Tab
 *
 * - 详情由父页受控导航，避免 NavigationLink 标签复用导致空白行
 * - 左滑仅 HEAD：重编 / 回退 / 撤销
 */

import {
  Section,
  Text,
  HStack,
  Button,
  Capsule,
  Image,
  VStack,
  ZStack,
  Spacer,
  useEffect,
  useMemo,
  useState,
  type ShapeStyle,
} from "scripting"
import type { CommitEntry } from "../types/git"
import type {
  CommitCheckState,
  CommitCheckStatusMap,
  GitHubCommitAvatarMap,
} from "../types/github"
import { getCommitAvatarUrls, getCommitCheckStatuses } from "../api/githubApi"
import { HistorySearchBar } from "../components/HistorySearchBar"
import { AvatarView } from "../components/AvatarView"
import { resolvedGitAuthorAvatarUrl } from "../utils/github"
import {
  shortOid,
  relativeTime,
  commitTitle,
  commitBody,
} from "../utils/format"
import {
  COLOR_LABEL,
  COLOR_SECONDARY_LABEL,
  COLOR_ACCENT,
  COLOR_ORANGE,
  COLOR_GREEN,
  COLOR_RED,
} from "../constants/colors"

const HISTORY_PILL_BG = {
  blue: { light: "rgba(0, 122, 255, 0.12)", dark: "rgba(10, 132, 255, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  gray: { light: "rgba(142, 142, 147, 0.12)", dark: "rgba(142, 142, 147, 0.22)" },
} as const

function HistoryPill({
  text,
  fgColor,
  bgColor,
}: {
  text: string
  fgColor: string
  bgColor: { light: string; dark: string }
}) {
  return (
    <ZStack
      alignment="center"
      background={<Capsule fill={bgColor} />}
      fixedSize
    >
      <Text
        font={10}
        fontWeight="semibold"
        foregroundStyle={fgColor as any}
        lineLimit={1}
        padding={{ horizontal: 7, vertical: 2 }}
      >
        {text}
      </Text>
    </ZStack>
  )
}

/** 提交检查状态对应的图标与颜色（与 ActionsPage 运行状态语义对齐） */
function commitCheckVisual(
  state: CommitCheckState
): { icon: string; color: ShapeStyle } {
  switch (state) {
    case "success":
      return { icon: "checkmark.circle.fill", color: COLOR_GREEN }
    case "failure":
      return { icon: "xmark.circle.fill", color: COLOR_RED }
    case "pending":
      return { icon: "arrow.triangle.2.circlepath", color: COLOR_ORANGE }
    case "queued":
      return { icon: "clock", color: COLOR_ORANGE }
  }
}

/** 单行独立组件：单按钮扁平结构 + 仅高优先级状态用胶囊，显著降低滚动时 SwiftUI 桥接节点数 */
function HistoryRow({
  entry,
  titleText,
  bodyText,
  metaText,
  githubAvatarUrl,
  checkState,
  mergeInProgress,
  onSelectOid,
  onRevert,
  onSoftReset,
  onAmend,
}: {
  entry: CommitEntry
  titleText: string
  bodyText: string
  metaText: string
  githubAvatarUrl?: string
  checkState?: CommitCheckState
  /** 合并进行中：改写历史会让合并状态引用的 oid 失效，重编/回退/撤销全部禁用 */
  mergeInProgress: boolean
  /** 只回传 oid，避免 action 闭包持有错误 entry 引用 */
  onSelectOid: (oid: string) => void
  onRevert: (entry: CommitEntry) => void
  onSoftReset: (entry: CommitEntry) => void
  onAmend: (entry: CommitEntry) => void
}) {
  const oid = entry.oid
  const canRewrite =
    !!entry.isHead &&
    (entry.syncStatus === "unpushed" || entry.syncStatus === "local")
  const canRevert = !!entry.isHead

  const swipeActions: any[] = []
  if (canRewrite) {
    swipeActions.push(
      <Button
        title="重编"
        systemImage="pencil"
        action={() => onAmend(entry)}
        disabled={mergeInProgress}
      />,
      <Button
        title="回退"
        systemImage="arrow.uturn.backward"
        tint="systemRed"
        action={() => onSoftReset(entry)}
        disabled={mergeInProgress}
      />
    )
  }
  if (canRevert) {
    swipeActions.push(
      <Button
        title="撤销"
        systemImage="arrow.counterclockwise"
        tint="systemRed"
        action={() => onRevert(entry)}
        disabled={mergeInProgress}
      />
    )
  }

  const isUnpushed = entry.syncStatus === "unpushed"
  const syncLabel =
    isUnpushed ? "待推送"
      : entry.syncStatus === "remote" ? "远端"
        : entry.syncStatus === "local" ? "本地"
          : null
  const syncColor =
    isUnpushed ? COLOR_ORANGE
      : entry.syncStatus === "remote" ? COLOR_GREEN
        : COLOR_SECONDARY_LABEL

  const checkVisual = checkState ? commitCheckVisual(checkState) : null

  return (
    <Button
      buttonStyle="plain"
      action={() => onSelectOid(oid)}
      frame={{ maxWidth: Infinity, alignment: "leading" }}
      trailingSwipeActions={
        swipeActions.length > 0
          ? {
            allowsFullSwipe: false,
            actions: swipeActions,
          }
          : undefined
      }
    >
      <HStack alignment="center" spacing={8} padding={{ vertical: 2 }} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <VStack alignment="leading" spacing={4} frame={{ maxWidth: Infinity, alignment: "leading" }}>
          <HStack alignment="firstTextBaseline" spacing={6} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            {checkVisual ? (
              <Image
                systemName={checkVisual.icon}
                font={14}
                imageScale="small"
                foregroundStyle={checkVisual.color}
                fixedSize
              />
            ) : null}
            <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={2}>
              {titleText}
            </Text>
            {entry.isHead ? (
              <HistoryPill text="HEAD" fgColor={COLOR_ACCENT} bgColor={HISTORY_PILL_BG.blue} />
            ) : null}
            <Spacer minLength={4} />
            {isUnpushed ? (
              <HistoryPill text="待推送" fgColor={COLOR_ORANGE} bgColor={HISTORY_PILL_BG.orange} />
            ) : syncLabel ? (
              <Text font={11} fontWeight="medium" foregroundStyle={syncColor as any} lineLimit={1} fixedSize>
                {syncLabel}
              </Text>
            ) : null}
          </HStack>
          {bodyText ? (
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
              {bodyText}
            </Text>
          ) : null}
          <HStack alignment="center" spacing={5}>
            <AvatarView
              url={resolvedGitAuthorAvatarUrl(
                entry.author.email,
                githubAvatarUrl
              )}
              size={15}
            />
            <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {metaText}
            </Text>
          </HStack>
        </VStack>
        <Image
          systemName="chevron.right"
          font={11}
          foregroundStyle={COLOR_SECONDARY_LABEL}
        />
      </HStack>
    </Button>
  )
}

export function HistoryTab({
  log,
  loading,
  mergeInProgress,
  onCopy,
  onSelect,
  onRevert,
  onSoftReset,
  onAmend,
  onSearch,
  onLoadMore,
  hasMore,
  searchBusy,
  totalMatches,
  total,
  limited,
  githubFullName,
}: {
  log: CommitEntry[]
  loading: boolean
  mergeInProgress: boolean
  onCopy: (entry: CommitEntry) => void
  onSelect: (entry: CommitEntry) => void
  onRevert: (entry: CommitEntry) => void
  onSoftReset: (entry: CommitEntry) => void
  onAmend: (entry: CommitEntry) => void
  onSearch: (query: string) => void
  onLoadMore: () => void
  hasMore: boolean
  searchBusy: boolean
  total?: number | null
  totalMatches: number | null
  limited: boolean
  githubFullName?: string | null
}) {
  const [githubAvatars, setGithubAvatars] = useState<GitHubCommitAvatarMap>({})
  const [commitChecks, setCommitChecks] = useState<CommitCheckStatusMap>({})

  // 头像与检查状态共用同一签名并合并为单次并发提交，避免两次整表重绘
  const pageSignature = useMemo(
    () => log.map((entry) => `${entry.oid}:${entry.syncStatus || ""}`).join(","),
    [log]
  )

  const rowModels = useMemo(
    () =>
      log.map((entry) => ({
        entry,
        titleText: commitTitle(entry.message) || "(无提交信息)",
        bodyText: commitBody(entry.message),
        metaText: `${entry.author.name || "unknown"} · ${relativeTime(entry.date)} · ${shortOid(entry.oid)}`,
        lowerOid: entry.oid.toLowerCase(),
      })),
    [log]
  )

  useEffect(() => {
    if (!githubFullName || log.length === 0) {
      setGithubAvatars(prev => (Object.keys(prev).length === 0 ? prev : {}))
      setCommitChecks(prev => (Object.keys(prev).length === 0 ? prev : {}))
      return
    }
    let cancelled = false
    const oids = log.map((entry) => entry.oid)
    void Promise.allSettled([
      typeof getCommitAvatarUrls === "function" ? getCommitAvatarUrls(githubFullName, oids) : Promise.resolve({}),
      typeof getCommitCheckStatuses === "function" ? getCommitCheckStatuses(githubFullName, oids) : Promise.resolve({}),
    ]).then(([avatarsRes, checksRes]) => {
      if (cancelled) return
      if (avatarsRes.status === "fulfilled") {
        setGithubAvatars(avatarsRes.value || {})
      } else {
        setGithubAvatars({})
      }
      if (checksRes.status === "fulfilled" && checksRes.value) {
        setCommitChecks(checksRes.value)
      }
    })
    return () => {
      cancelled = true
    }
  }, [githubFullName, pageSignature])
  function handleSelectOid(oid: string) {
    const entry = log.find((item) => item.oid === oid)
    // 详情页只依赖 oid；找不到条目时仍用 oid 打开，避免点击无响应
    if (entry) {
      onSelect(entry)
      return
    }
    onSelect({
      oid,
      message: "",
      author: { name: "", email: "" },
      date: "",
    })
  }

  return (
    <Section
      header={
        <HistorySearchBar title={`提交历史${total != null ? `（${total}）` : ""}`} searching={searchBusy} onSearch={onSearch} />
      }
      footer={
        <VStack alignment="leading" spacing={8}>
          {totalMatches != null ? (
            <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
              找到 {totalMatches} 条匹配记录
            </Text>
          ) : null}
          {limited ? (
            <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
              仅扫描最近 5,000 条提交
            </Text>
          ) : null}
          {hasMore ? (
            <HStack frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <Button action={onLoadMore} disabled={searchBusy}>
                <HStack spacing={4}>
                  <Image
                    systemName={searchBusy ? "hourglass" : "chevron.down"}
                    font={14}
                  />
                  <Text font={14}>
                    {searchBusy ? "加载中…" : "加载更多"}
                  </Text>
                </HStack>
              </Button>
              <Spacer />
            </HStack>
          ) : null}
        </VStack>
      }
    >
      {loading ? (
        <Text foregroundStyle={COLOR_SECONDARY_LABEL}>加载中…</Text>
      ) : log.length === 0 ? (
        <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
          {limited && totalMatches == null
            ? "最近 5,000 条中没有匹配记录"
            : hasMore && totalMatches == null
              ? "当前批次没有匹配记录，可继续加载"
              : totalMatches === 0
                ? "没有匹配的提交"
                : "还没有提交记录"}
        </Text>
      ) : (
        rowModels.map((item) => (
          <HistoryRow
            key={item.entry.oid}
            entry={item.entry}
            titleText={item.titleText}
            bodyText={item.bodyText}
            metaText={item.metaText}
            githubAvatarUrl={githubAvatars[item.lowerOid]}
            checkState={commitChecks[item.lowerOid]}
            mergeInProgress={mergeInProgress}
            onSelectOid={handleSelectOid}
            onRevert={onRevert}
            onSoftReset={onSoftReset}
            onAmend={onAmend}
          />
        ))
      )}
    </Section>
  )
}
