/**
 * components/WidgetViews.tsx - scriptgit 桌面与锁屏小组件多尺寸视图（枝序）
 *
 * - 视觉语言与 App 首页统一：柔和动态深浅渐变底色、分层插画、语言色点、Star 紧凑计数与未读消息角标
 * - 针对小号(2×2)、中号(4×2)、大号(4×4)与 3 种锁屏尺寸各自独立排版，兼顾高密度信息与防裁切留白
 * - 关键图标与状态数值支持 widgetAccentable，完美适配 iOS 浅色、深色与桌面统一染色模式
 */

import {
  AccessoryWidgetBackground,
  Capsule,
  Circle,
  HStack,
  Image,
  Path,
  Rectangle,
  RoundedRectangle,
  Script,
  Spacer,
  Text,
  VStack,
  ZStack,
  type VirtualNode,
} from "scripting"
import { BRANCH, SOFT_BG, formatCompactCount, languageColor } from "../constants/theme"
import { relativeTime } from "../utils/format"
import type { WidgetRepoEntry, WidgetSnapshot } from "../utils/widgetData"

const BRAND_ICON_PATH = Path.join(Script.directory, "assets", "icon-84.png")
const STACK_PATH = Path.join(Script.directory, "assets", "branch-stack.png")

function safeTimeLabel(iso?: string | number): string {
  if (!iso) return ""
  const ts = typeof iso === "number" ? iso : Date.parse(iso)
  if (!Number.isFinite(ts) || ts <= 0) return ""
  return relativeTime(ts)
}

function formatUnreadText(count: number, hasMore: boolean): string {
  if (count <= 0) return "0"
  if (hasMore || count >= 50) return "50+"
  return String(count)
}

function BrandIcon({ size, tinted = false }: { size: number; tinted?: boolean }) {
  if (tinted || (typeof FileManager !== "undefined" && typeof FileManager.existsSync === "function" && !FileManager.existsSync(BRAND_ICON_PATH))) {
    return <Image systemName="arrow.triangle.branch" font={size * 0.85} widgetAccentable />
  }
  return (
    <Image filePath={BRAND_ICON_PATH} resizable scaleToFit renderingMode="original"
      frame={{ width: size, height: size }} clipShape={{ type: "rect", cornerRadius: size * 0.26, style: "continuous" }}
      widgetAccentedRenderingMode="fullColor" />
  )
}

function UnreadPill({
  count,
  hasMore,
  compact = false,
}: {
  count: number
  hasMore: boolean
  compact?: boolean
}) {
  if (count <= 0) return null
  const label = compact
    ? formatUnreadText(count, hasMore)
    : `${formatUnreadText(count, hasMore)} 未读`
  return (
    <ZStack alignment="center" background={<Capsule fill={BRANCH.ink} />} fixedSize>
      <HStack
        alignment="center"
        spacing={3}
        padding={{ horizontal: compact ? 6 : 7, vertical: 2.5 }}
      >
        <Image
          systemName="tray"
          font={compact ? 9 : 10}
          foregroundStyle={BRANCH.surface}
          widgetAccentable
        />
        <Text
          font={compact ? 10 : 10.5}
          fontWeight="semibold"
          foregroundStyle={BRANCH.surface}
          lineLimit={1}
          widgetAccentable
        >
          {label}
        </Text>
      </HStack>
    </ZStack>
  )
}

function Header({ snapshot, small = false, large = false }: {
  snapshot: WidgetSnapshot; small?: boolean; large?: boolean
}) {
  return (
    <HStack spacing={5} frame={{ maxWidth: "infinity" }}>
      <BrandIcon size={small ? 18 : 21} />
      <Text font={small ? 13 : 16} fontWeight="bold" foregroundStyle={large ? BRANCH.ink : BRANCH.heroInk}
        lineLimit={1} minimumScaleFactor={0.75}>scriptgit</Text>
      <Spacer minLength={0} />
      {!small || !snapshot.unreadCount ? (
        <Text font={10} foregroundStyle={large ? BRANCH.muted : BRANCH.heroMuted} lineLimit={1} minimumScaleFactor={0.7}>
          {snapshot.updatedAt > 0 ? safeTimeLabel(snapshot.updatedAt) : "未同步"}
        </Text>
      ) : null}
      <UnreadPill count={snapshot.unreadCount} hasMore={snapshot.hasMoreUnread} compact={small} />
    </HStack>
  )
}

function Stats({ snapshot, large }: { snapshot: WidgetSnapshot; large: boolean }) {
  const metrics = [
    { icon: "book.closed", label: "仓库", value: snapshot.total, color: BRANCH.accent },
    { icon: "pin", label: "置顶", value: snapshot.pinnedCount, color: BRANCH.blue },
    { icon: "star", label: "星标", value: snapshot.starredCount, color: BRANCH.gold },
    { icon: "lock", label: "私有", value: snapshot.privateCount, color: BRANCH.purple },
  ]
  return (
    <HStack spacing={4} frame={{ maxWidth: "infinity" }}>
      {metrics.map((stat) => (
        <HStack key={stat.label} spacing={3} frame={{ maxWidth: "infinity" }}>
          <Image systemName={stat.icon} font={11} foregroundStyle={large ? stat.color : BRANCH.heroMuted} widgetAccentable />
          <Text font={11} foregroundStyle={large ? BRANCH.muted : BRANCH.heroMuted} lineLimit={1} minimumScaleFactor={0.8}>
            {stat.label}
          </Text>
          <Text font={large ? 19 : 17} fontWeight="bold" foregroundStyle={large ? BRANCH.ink : BRANCH.heroInk}
            lineLimit={1} minimumScaleFactor={0.58}>{formatCompactCount(stat.value)}</Text>
        </HStack>
      ))}
    </HStack>
  )
}

function RepoDot({ entry }: { entry: WidgetRepoEntry }) {
  return <Circle fill={languageColor(entry.repo.language) as any} frame={{ width: 7, height: 7 }} widgetAccentable />
}

function RepoSymbol({ entry }: { entry: WidgetRepoEntry }) {
  const repo = entry.repo
  if (repo.fullName.toLowerCase() === "wangsc1/scriptgit") return <BrandIcon size={30} />
  const [icon, fg, bg] = repo.archived ? ["archivebox", BRANCH.gold, SOFT_BG.orange] as const
    : repo.private ? ["lock", BRANCH.purple, SOFT_BG.purple] as const
    : repo.fork ? ["arrow.triangle.branch", BRANCH.blue, SOFT_BG.blue] as const
    : ["chevron.left.forwardslash.chevron.right", BRANCH.accent, BRANCH.wash] as const
  return (
    <ZStack frame={{ width: 30, height: 30 }} background={<RoundedRectangle cornerRadius={8} fill={bg} />}>
      <Image systemName={icon} font={14} foregroundStyle={fg} widgetAccentable />
    </ZStack>
  )
}

function RepoRow({ entry, large }: { entry: WidgetRepoEntry; large: boolean }) {
  const repo = entry.repo
  const time = safeTimeLabel(repo.pushedAt || repo.updatedAt)
  const description = (repo.description || "").replace(/\s+/g, " ").trim()
  const secondary = large ? BRANCH.muted : BRANCH.heroMuted
  return (
    <HStack alignment="center" spacing={large ? 8 : 6} frame={{ maxWidth: "infinity" }}>
      {large ? <RepoSymbol entry={entry} /> : <RepoDot entry={entry} />}
      <VStack spacing={2} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font={large ? 14 : 12.5} fontWeight="semibold" lineLimit={1} minimumScaleFactor={0.78}
          foregroundStyle={large ? BRANCH.ink : BRANCH.heroInk}>{entry.displayName}</Text>
        {large ? (
          <HStack spacing={4}>
            {repo.language ? <RepoDot entry={entry} /> : null}
            {repo.language ? <Text font={10} foregroundStyle={secondary} lineLimit={1}>{repo.language}</Text> : null}
            {description ? <Text font={10} foregroundStyle={secondary} lineLimit={1}>{description}</Text> : null}
          </HStack>
        ) : null}
      </VStack>
      {!large && (repo.private || repo.archived) ? (
        <Image systemName={repo.private ? "lock" : "archivebox"} font={10} foregroundStyle={secondary} />
      ) : null}
      {entry.pinned ? <Image systemName="pin.fill" font={9} foregroundStyle={secondary} /> : null}
      {repo.stargazersCount > 0 ? (
        <HStack spacing={3} foregroundStyle={secondary} fixedSize>
          <Image systemName="star" font={10} />
          <Text font={11} lineLimit={1}>{formatCompactCount(repo.stargazersCount)}</Text>
        </HStack>
      ) : null}
      {time ? <Text font={10.5} foregroundStyle={secondary} frame={{ width: 55, alignment: "trailing" }}
        minimumScaleFactor={0.75} lineLimit={1}>{time}</Text> : null}
    </HStack>
  )
}

function EmptyWidgetBody({ compact = false, hasToken = true }: { compact?: boolean; hasToken?: boolean }) {
  return (
    <VStack
      alignment="center"
      spacing={compact ? 4 : 6}
      padding={{ vertical: compact ? 8 : 16, horizontal: 8 }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "center" }}
    >
      <Image
        systemName={hasToken ? "arrow.clockwise.circle" : "key.fill"}
        font={compact ? 16 : 20}
        foregroundStyle={BRANCH.accent}
        widgetAccentable
      />
      <Text font={compact ? 11 : 12.5} fontWeight="medium" foregroundStyle={BRANCH.muted} lineLimit={1}>
        {hasToken ? "打开 App 刷新仓库" : "请先配置 GitHub Token"}
      </Text>
    </VStack>
  )
}

/** 渲染指定尺寸的 scriptgit 小组件视图 */
export function renderWidgetView(snapshot: WidgetSnapshot, family: string): VirtualNode {
  const unreadText = formatUnreadText(snapshot.unreadCount, snapshot.hasMoreUnread)

  // === 锁屏：圆形 ===
  if (family === "accessoryCircular") {
    return (
      <ZStack alignment="center">
        <AccessoryWidgetBackground />
        <VStack alignment="center" spacing={1}>
          <Text font={21} fontWeight="bold" lineLimit={1} minimumScaleFactor={0.7} widgetAccentable>
            {snapshot.unreadCount > 0 ? `${unreadText}` : formatCompactCount(snapshot.total)}
          </Text>
          <Text font={10} foregroundStyle="secondaryLabel" lineLimit={1}>
            {snapshot.unreadCount > 0 ? "未读" : "仓库"}
          </Text>
        </VStack>
      </ZStack>
    )
  }

  // === 锁屏：顶部单行 ===
  if (family === "accessoryInline") {
    const tail =
      snapshot.unreadCount > 0
        ? ` · ${unreadText} 未读`
        : snapshot.pinnedCount > 0
          ? ` · ${snapshot.pinnedCount} 置顶`
          : ""
    return (
      <Text lineLimit={1}>
        scriptgit · {formatCompactCount(snapshot.total)} 仓{tail}
      </Text>
    )
  }

  // === 锁屏：矩形 ===
  if (family === "accessoryRectangular") {
    const topRepo = snapshot.displayRepos[0]
    const topTime = topRepo ? safeTimeLabel(topRepo.repo.pushedAt || topRepo.repo.updatedAt) : ""
    return (
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack alignment="center" spacing={4} frame={{ maxWidth: "infinity" }}>
          <BrandIcon size={12} tinted />
          <Text font={13} fontWeight="bold" lineLimit={1}>scriptgit</Text>
          <Spacer />
          {snapshot.unreadCount > 0 ? (
            <Text font={10.5} fontWeight="semibold" lineLimit={1} widgetAccentable>
              {unreadText} 未读
            </Text>
          ) : null}
        </HStack>
        <Text font={11} lineLimit={1}>
          {snapshot.total} 仓库 · {snapshot.pinnedCount} 置顶 · {snapshot.privateCount} 私有
        </Text>
        {topRepo ? (
          <Text font={11} foregroundStyle="secondaryLabel" lineLimit={1}>
            {topRepo.pinned ? "置顶：" : "最近："}{topRepo.repo.name}{topTime ? ` · ${topTime}` : ""}
          </Text>
        ) : (
          <Text font={11} foregroundStyle="secondaryLabel" lineLimit={1}>
            {snapshot.hasToken ? "打开 App 刷新仓库" : "请先配置 GitHub Token"}
          </Text>
        )}
      </VStack>
    )
  }

  if (family === "systemSmall") {
    const useStar = snapshot.pinnedCount === 0 && snapshot.starredCount > 0
    const count = useStar ? snapshot.starredCount : snapshot.pinnedCount
    return (
      <VStack alignment="leading" spacing={4} padding={10} widgetBackground={BRANCH.hero}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}>
        <Header snapshot={snapshot} small />
        <Spacer minLength={0} />
        <HStack alignment="center" spacing={0} frame={{ maxWidth: "infinity" }}>
          <VStack alignment="leading" spacing={0}>
            <Text font={32} fontWeight="bold" foregroundStyle={BRANCH.heroInk} lineLimit={1}
              minimumScaleFactor={0.55} widgetAccentable>{formatCompactCount(snapshot.total)}</Text>
            <Text font={10} foregroundStyle={BRANCH.heroMuted} lineLimit={1} minimumScaleFactor={0.68}>
              仓库 · {formatCompactCount(count)} {useStar ? "星标" : "置顶"}
            </Text>
          </VStack>
          <Spacer minLength={0} />
          <Image filePath={STACK_PATH} resizable scaleToFit frame={{ width: 65, height: 47 }}
            widgetAccentedRenderingMode="fullColor" />
        </HStack>
        <Spacer minLength={0} />
        {snapshot.displayRepos.length ? snapshot.displayRepos.slice(0, 2).map((entry) => (
          <HStack key={entry.repo.fullName} spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <RepoDot entry={entry} />
            <Text font={12} fontWeight="semibold" lineLimit={1} foregroundStyle={BRANCH.heroInk}>{entry.repo.name}</Text>
          </HStack>
        )) : (
          <Text font={11} lineLimit={2} foregroundStyle={BRANCH.heroMuted}>
            {snapshot.hasToken ? "打开 App 刷新仓库" : "请先配置 GitHub Token"}
          </Text>
        )}
      </VStack>
    )
  }

  const large = family !== "systemMedium"
  const rows = snapshot.displayRepos.slice(0, large ? 5 : 3)
  return (
    <VStack alignment="leading" spacing={large ? 9 : 6}
      padding={{ horizontal: 14, vertical: large ? 14 : 10 }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      widgetBackground={large ? BRANCH.surface : BRANCH.hero}>
      <Header snapshot={snapshot} large={large} />
      <Stats snapshot={snapshot} large={large} />
      {large ? (
        <HStack spacing={4}>
          <Text font={11} fontWeight="semibold" foregroundStyle={BRANCH.muted} lineLimit={1} minimumScaleFactor={0.75}>
            {snapshot.pinnedCount ? `置顶与最近活跃（${snapshot.pinnedCount} 置顶）` : "最近活跃仓库"}
          </Text>
          <Spacer minLength={0} />
          <Text font={10} foregroundStyle={BRANCH.muted} lineLimit={1}>公开 {snapshot.publicCount} · 私有 {snapshot.privateCount}</Text>
        </HStack>
      ) : null}
      {rows.length ? rows.map((entry, index) => (
        <VStack key={entry.repo.fullName} alignment="leading" spacing={large ? 4 : 0}
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}>
          {large && index > 0 ? <Rectangle fill={BRANCH.line} frame={{ height: 0.5 }} /> : null}
          <RepoRow entry={entry} large={large} />
        </VStack>
      )) : <EmptyWidgetBody compact={!large} hasToken={snapshot.hasToken} />}
    </VStack>
  )
}
