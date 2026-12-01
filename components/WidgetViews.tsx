/**
 * components/WidgetViews.tsx - scriptgit 桌面与锁屏小组件多尺寸视图（v2.56）
 *
 * - 视觉语言与 App 首页统一：柔和动态深浅渐变底色、半透明柔底圆角卡、语言色点、Star 紧凑计数与未读消息角标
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
import { SOFT_BG, formatCompactCount, languageColor } from "../constants/theme"
import { relativeTime } from "../utils/format"
import type { WidgetRepoEntry, WidgetSnapshot } from "../utils/widgetData"

type DynamicColor = { light: string; dark: string }

const WIDGET_BG = {
  light: {
    gradient: [
      { color: "#FFFFFF", location: 0 },
      { color: "#F6F8FB", location: 0.55 },
      { color: "#EBF2FA", location: 1 },
    ],
    startPoint: { x: 0.15, y: 0 },
    endPoint: { x: 0.85, y: 1 },
  },
  dark: {
    gradient: [
      { color: "#1C2129", location: 0 },
      { color: "#151921", location: 0.55 },
      { color: "#0E1218", location: 1 },
    ],
    startPoint: { x: 0.15, y: 0 },
    endPoint: { x: 0.85, y: 1 },
  },
} as any

const SURFACE_BG: DynamicColor = {
  light: "rgba(255, 255, 255, 0.84)",
  dark: "rgba(255, 255, 255, 0.065)",
}

const SURFACE_BORDER: DynamicColor = {
  light: "rgba(15, 23, 42, 0.07)",
  dark: "rgba(255, 255, 255, 0.10)",
}

const DIVIDER_COLOR: DynamicColor = {
  light: "rgba(15, 23, 42, 0.075)",
  dark: "rgba(255, 255, 255, 0.085)",
}

const UNREAD_BG: DynamicColor = {
  light: "rgba(255, 59, 48, 0.14)",
  dark: "rgba(255, 69, 58, 0.24)",
}

const BRAND_ICON_PATH = Path.join(Script.directory, "icon-white.png")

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
  const fallbackFont = Math.round(size * 0.85)
  const hasLocalIcon =
    typeof FileManager !== "undefined" &&
    typeof FileManager.existsSync === "function" &&
    FileManager.existsSync(BRAND_ICON_PATH)
  if (!hasLocalIcon) {
    return (
      <Image
        systemName="point.topleft.down.to.point.bottomright.curvepath"
        font={fallbackFont}
        foregroundStyle={COLOR_ACCENT}
        widgetAccentable
      />
    )
  }
  if (tinted) {
    return (
      <Image
        filePath={BRAND_ICON_PATH}
        resizable
        scaleToFit
        frame={{ width: size, height: size }}
        widgetAccentedRenderingMode="accented"
        renderingMode="template"
        widgetAccentable
      />
    )
  }
  return (
    <Image
      filePath={BRAND_ICON_PATH}
      resizable
      scaleToFit
      frame={{ width: size, height: size }}
      widgetAccentedRenderingMode="fullColor"
      foregroundStyle={COLOR_LABEL}
      renderingMode="template"
    />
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
    <ZStack alignment="center" background={<Capsule fill={UNREAD_BG} />} fixedSize>
      <HStack
        alignment="center"
        spacing={3}
        padding={{ horizontal: compact ? 6 : 7, vertical: 2.5 }}
      >
        <Image
          systemName="bell.badge.fill"
          font={compact ? 9 : 10}
          foregroundStyle={COLOR_RED}
          widgetAccentable
        />
        <Text
          font={compact ? 10 : 10.5}
          fontWeight="semibold"
          foregroundStyle={COLOR_RED}
          lineLimit={1}
          widgetAccentable
        >
          {label}
        </Text>
      </HStack>
    </ZStack>
  )
}

function repoStatusMeta(entry: WidgetRepoEntry): { icon: string; color: any } {
  if (entry.pinned) return { icon: "pin.fill", color: COLOR_ORANGE }
  if (entry.repo.archived) return { icon: "archivebox.fill", color: COLOR_SECONDARY_LABEL }
  if (entry.repo.private) return { icon: "lock.fill", color: COLOR_PURPLE }
  return { icon: "book.closed.fill", color: COLOR_GREEN }
}

/** 柔底圆角卡片壳（统一桌面端统计块与列表卡片风格） */
function SoftCard({
  cornerRadius = 12,
  bg = SURFACE_BG,
  padding,
  children,
}: {
  cornerRadius?: number
  bg?: DynamicColor
  padding?: { horizontal?: number; vertical?: number } | number
  children: VirtualNode | (VirtualNode | null)[]
}) {
  return (
    <VStack
      alignment="leading"
      spacing={0}
      padding={padding}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={<RoundedRectangle cornerRadius={cornerRadius} fill={bg} />}
      overlay={
        <RoundedRectangle
          cornerRadius={cornerRadius}
          stroke={{
            shapeStyle: SURFACE_BORDER,
            strokeStyle: { lineWidth: 0.6 },
          }}
        />
      }
    >
      {children}
    </VStack>
  )
}

function ThinDivider() {
  return <Rectangle fill={DIVIDER_COLOR} frame={{ maxWidth: "infinity", height: 0.5 }} />
}

/** 小号(2×2)单格统计卡 */
function SmallStatTile({
  icon,
  value,
  label,
  color,
  bg,
}: {
  icon: string
  value: number
  label: string
  color: any
  bg: DynamicColor
}) {
  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      background={<RoundedRectangle cornerRadius={10} fill={bg} />}
      overlay={
        <RoundedRectangle
          cornerRadius={10}
          stroke={{ shapeStyle: SURFACE_BORDER, strokeStyle: { lineWidth: 0.5 } }}
        />
      }
    >
      <VStack
        alignment="center"
        spacing={2}
        padding={{ vertical: 6, horizontal: 4 }}
        frame={{ maxWidth: "infinity" }}
      >
        <HStack alignment="center" spacing={3}>
          <Image systemName={icon} font={10} fontWeight="semibold" foregroundStyle={color} widgetAccentable />
          <Text
            font={16}
            fontWeight="bold"
            foregroundStyle={COLOR_LABEL}
            lineLimit={1}
            minimumScaleFactor={0.75}
            widgetAccentable
          >
            {formatCompactCount(value)}
          </Text>
        </HStack>
        <Text font={9.5} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
          {label}
        </Text>
      </VStack>
    </ZStack>
  )
}

/** 中号(4×2)单行等宽紧凑统计胶囊 */
function MediumStatPill({
  icon,
  value,
  label,
  color,
  bg,
}: {
  icon: string
  value: number
  label: string
  color: any
  bg: DynamicColor
}) {
  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      background={<RoundedRectangle cornerRadius={9} fill={bg} />}
      overlay={
        <RoundedRectangle
          cornerRadius={9}
          stroke={{ shapeStyle: SURFACE_BORDER, strokeStyle: { lineWidth: 0.5 } }}
        />
      }
    >
      <HStack
        alignment="center"
        spacing={3}
        padding={{ vertical: 5, horizontal: 5 }}
        frame={{ maxWidth: "infinity" }}
      >
        <Image systemName={icon} font={10} fontWeight="semibold" foregroundStyle={color} widgetAccentable />
        <Text
          font={13}
          fontWeight="bold"
          foregroundStyle={COLOR_LABEL}
          lineLimit={1}
          minimumScaleFactor={0.75}
          widgetAccentable
        >
          {formatCompactCount(value)}
        </Text>
        <Text font={10} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1} minimumScaleFactor={0.8}>
          {label}
        </Text>
      </HStack>
    </ZStack>
  )
}

/** 大号(4×4)与 App 首页 OverviewCard 同款四格概览卡 */
function LargeStatTile({
  icon,
  value,
  label,
  color,
  bg,
}: {
  icon: string
  value: number
  label: string
  color: any
  bg: DynamicColor
}) {
  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      background={<RoundedRectangle cornerRadius={12} fill={bg} />}
      overlay={
        <RoundedRectangle
          cornerRadius={12}
          stroke={{ shapeStyle: SURFACE_BORDER, strokeStyle: { lineWidth: 0.6 } }}
        />
      }
    >
      <VStack
        alignment="center"
        spacing={2.5}
        padding={{ vertical: 7, horizontal: 4 }}
        frame={{ maxWidth: "infinity" }}
      >
        <HStack alignment="center" spacing={4}>
          <Image systemName={icon} font={11} fontWeight="semibold" foregroundStyle={color} widgetAccentable />
          <Text
            font={18}
            fontWeight="bold"
            foregroundStyle={COLOR_LABEL}
            lineLimit={1}
            minimumScaleFactor={0.75}
            widgetAccentable
          >
            {formatCompactCount(value)}
          </Text>
        </HStack>
        <Text font={10} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
          {label}
        </Text>
      </VStack>
    </ZStack>
  )
}

/** 小号(2×2)紧凑仓库行 */
function SmallRepoRow({ entry }: { entry: WidgetRepoEntry }) {
  const status = repoStatusMeta(entry)
  const timeText = safeTimeLabel(entry.repo.pushedAt || entry.repo.updatedAt)
  return (
    <HStack alignment="center" spacing={5} frame={{ maxWidth: "infinity" }}>
      <Image systemName={status.icon} font={9.5} foregroundStyle={status.color} widgetAccentable />
      <Text
        font={11.5}
        fontWeight="medium"
        foregroundStyle={COLOR_LABEL}
        lineLimit={1}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {entry.repo.name}
      </Text>
      {timeText ? (
        <Text font={9.5} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1} fixedSize>
          {timeText}
        </Text>
      ) : null}
    </HStack>
  )
}

/** 中号(4×2)仓库行：状态图标 + 名称 + 语言色点 + Star 数 + 相对时间 */
function MediumRepoRow({ entry }: { entry: WidgetRepoEntry }) {
  const status = repoStatusMeta(entry)
  const lang = entry.repo.language
  const stars = entry.repo.stargazersCount
  const timeText = safeTimeLabel(entry.repo.pushedAt || entry.repo.updatedAt)
  return (
    <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
      <Image
        systemName={status.icon}
        font={10.5}
        foregroundStyle={status.color}
        frame={{ width: 13 }}
        widgetAccentable
      />
      <Text
        font={12.5}
        fontWeight="semibold"
        foregroundStyle={COLOR_LABEL}
        lineLimit={1}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {entry.displayName}
      </Text>
      {lang ? (
        <Circle fill={languageColor(lang) as any} frame={{ width: 6, height: 6 }} />
      ) : null}
      {stars > 0 ? (
        <HStack alignment="center" spacing={2} fixedSize>
          <Image systemName="star.fill" font={9} foregroundStyle={COLOR_ORANGE} />
          <Text font={10.5} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {formatCompactCount(stars)}
          </Text>
        </HStack>
      ) : null}
      {timeText ? (
        <Text font={10.5} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1} fixedSize>
          {timeText}
        </Text>
      ) : null}
    </HStack>
  )
}

/** 大号(4×4)富信息双行仓库行：名称 + 简介 + 语言色点/语言名 + Star + 更新时间 */
function LargeRepoRow({ entry }: { entry: WidgetRepoEntry }) {
  const status = repoStatusMeta(entry)
  const lang = entry.repo.language
  const stars = entry.repo.stargazersCount
  const desc = (entry.repo.description || "").replace(/\s+/g, " ").trim()
  const timeText = safeTimeLabel(entry.repo.pushedAt || entry.repo.updatedAt)
  const badgeText = entry.repo.archived
    ? "已归档"
    : entry.repo.private
      ? "私有"
      : entry.repo.fork
        ? "Fork"
        : ""

  return (
    <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
        <Image
          systemName={status.icon}
          font={11}
          foregroundStyle={status.color}
          frame={{ width: 14 }}
          widgetAccentable
        />
        <Text
          font={13}
          fontWeight="semibold"
          foregroundStyle={COLOR_LABEL}
          lineLimit={1}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {entry.displayName}
        </Text>
        {timeText ? (
          <Text font={10.5} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1} fixedSize>
            {timeText}
          </Text>
        ) : null}
      </HStack>
      <HStack alignment="center" spacing={8} padding={{ leading: 20 }} frame={{ maxWidth: "infinity" }}>
        {lang ? (
          <HStack alignment="center" spacing={4} fixedSize>
            <Circle fill={languageColor(lang) as any} frame={{ width: 6.5, height: 6.5 }} />
            <Text font={10.5} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {lang}
            </Text>
          </HStack>
        ) : null}
        {stars > 0 ? (
          <HStack alignment="center" spacing={2.5} fixedSize>
            <Image systemName="star.fill" font={9} foregroundStyle={COLOR_ORANGE} />
            <Text font={10.5} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {formatCompactCount(stars)}
            </Text>
          </HStack>
        ) : null}
        {badgeText ? (
          <Text font={10} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1} fixedSize>
            {badgeText}
          </Text>
        ) : null}
        {desc ? (
          <Text
            font={10.5}
            foregroundStyle={COLOR_TERTIARY_LABEL}
            lineLimit={1}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {desc}
          </Text>
        ) : (
          <Spacer minLength={0} />
        )}
      </HStack>
    </VStack>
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
        foregroundStyle={COLOR_ACCENT}
        widgetAccentable
      />
      <Text font={compact ? 11 : 12.5} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
        {hasToken ? "打开 App 刷新仓库" : "请先配置 GitHub Token"}
      </Text>
    </VStack>
  )
}

/** 渲染指定尺寸的 scriptgit 小组件视图 */
export function renderWidgetView(snapshot: WidgetSnapshot, family: string): VirtualNode {
  const updatedLabel = snapshot.updatedAt > 0 ? safeTimeLabel(snapshot.updatedAt) : "未同步"
  const unreadText = formatUnreadText(snapshot.unreadCount, snapshot.hasMoreUnread)

  // === 锁屏：圆形 ===
  if (family === "accessoryCircular") {
    return (
      <ZStack alignment="center">
        <AccessoryWidgetBackground />
        <VStack alignment="center" spacing={1}>
          <BrandIcon size={15} tinted />
          <Text font={14} fontWeight="bold" lineLimit={1} minimumScaleFactor={0.7} widgetAccentable>
            {snapshot.unreadCount > 0 ? `${unreadText}` : formatCompactCount(snapshot.total)}
          </Text>
          <Text font={8} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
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
      <Text>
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
          <Text font={12} fontWeight="semibold" lineLimit={1}>scriptgit</Text>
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
          <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {topRepo.pinned ? "置顶：" : "最近："}{topRepo.repo.name}{topTime ? ` · ${topTime}` : ""}
          </Text>
        ) : (
          <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            打开 App 刷新仓库
          </Text>
        )}
      </VStack>
    )
  }

  // === 桌面小号（2×2） ===
  if (family === "systemSmall") {
    const showStarTile = snapshot.pinnedCount === 0 && snapshot.starredCount > 0
    const topTwo = snapshot.displayRepos.slice(0, 2)
    return (
      <VStack
        alignment="leading"
        spacing={7}
        padding={12}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        widgetBackground={WIDGET_BG}
      >
        {/* 顶栏：品牌 + 未读角标 / 同步时间 */}
        <HStack alignment="center" spacing={5} frame={{ maxWidth: "infinity" }}>
          <BrandIcon size={15} />
          <Text font={13} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
            scriptgit
          </Text>
          <Spacer minLength={2} />
          {snapshot.unreadCount > 0 ? (
            <UnreadPill count={snapshot.unreadCount} hasMore={snapshot.hasMoreUnread} compact />
          ) : (
            <Text font={9.5} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
              {updatedLabel}
            </Text>
          )}
        </HStack>

        {/* 双格等宽核心指标 */}
        <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
          <SmallStatTile
            icon="folder.fill"
            value={snapshot.total}
            label="仓库"
            color={COLOR_ACCENT}
            bg={SOFT_BG.blue}
          />
          {showStarTile ? (
            <SmallStatTile
              icon="star.fill"
              value={snapshot.starredCount}
              label="星标"
              color={COLOR_ORANGE}
              bg={SOFT_BG.orange}
            />
          ) : (
            <SmallStatTile
              icon="pin.fill"
              value={snapshot.pinnedCount}
              label="置顶"
              color={COLOR_ORANGE}
              bg={SOFT_BG.orange}
            />
          )}
        </HStack>

        {/* 底部置顶/最近活跃速览（最多 2 条） */}
        {topTwo.length > 0 ? (
          <SoftCard cornerRadius={10} padding={{ horizontal: 8, vertical: 5 }}>
            <VStack alignment="leading" spacing={3.5} frame={{ maxWidth: "infinity" }}>
              {topTwo.map((entry, idx) => (
                <VStack key={entry.repo.fullName} alignment="leading" spacing={3.5} frame={{ maxWidth: "infinity" }}>
                  {idx > 0 ? <ThinDivider /> : null}
                  <SmallRepoRow entry={entry} />
                </VStack>
              ))}
            </VStack>
          </SoftCard>
        ) : (
          <EmptyWidgetBody compact hasToken={snapshot.hasToken} />
        )}
      </VStack>
    )
  }

  // === 桌面中号（4×2） ===
  if (family === "systemMedium") {
    const topThree = snapshot.displayRepos.slice(0, 3)
    return (
      <VStack
        alignment="leading"
        spacing={7}
        padding={{ horizontal: 13, vertical: 11 }}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        widgetBackground={WIDGET_BG}
      >
        {/* 顶栏 */}
        <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
          <BrandIcon size={15} />
          <Text font={14} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
            scriptgit
          </Text>
          <Spacer />
          <UnreadPill count={snapshot.unreadCount} hasMore={snapshot.hasMoreUnread} />
          <Text font={10} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
            {updatedLabel}
          </Text>
        </HStack>

        {/* 等宽四格紧凑统计条（铺满全宽，告别靠左留白） */}
        <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
          <MediumStatPill icon="folder.fill" value={snapshot.total} label="仓库" color={COLOR_ACCENT} bg={SOFT_BG.blue} />
          <MediumStatPill icon="pin.fill" value={snapshot.pinnedCount} label="置顶" color={COLOR_ORANGE} bg={SOFT_BG.orange} />
          <MediumStatPill icon="star.fill" value={snapshot.starredCount} label="星标" color={COLOR_GREEN} bg={SOFT_BG.green} />
          <MediumStatPill icon="lock.fill" value={snapshot.privateCount} label="私有" color={COLOR_PURPLE} bg={SOFT_BG.purple} />
        </HStack>

        {/* 置顶与最近活跃 3 条列表卡 */}
        {topThree.length > 0 ? (
          <SoftCard cornerRadius={11} padding={{ horizontal: 10, vertical: 5 }}>
            <VStack alignment="leading" spacing={3.5} frame={{ maxWidth: "infinity" }}>
              {topThree.map((entry, idx) => (
                <VStack key={entry.repo.fullName} alignment="leading" spacing={3.5} frame={{ maxWidth: "infinity" }}>
                  {idx > 0 ? <ThinDivider /> : null}
                  <MediumRepoRow entry={entry} />
                </VStack>
              ))}
            </VStack>
          </SoftCard>
        ) : (
          <EmptyWidgetBody hasToken={snapshot.hasToken} />
        )}
      </VStack>
    )
  }

  // === 桌面大号（4×4）及其他大尺寸 ===
  const topFive = snapshot.displayRepos.slice(0, 5)
  const pinnedHeader =
    snapshot.pinnedCount > 0 ? `置顶与最近活跃（${snapshot.pinnedCount} 置顶）` : "最近活跃仓库"

  return (
    <VStack
      alignment="leading"
      spacing={8}
      padding={13}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      widgetBackground={WIDGET_BG}
    >
      {/* 顶栏 */}
      <HStack alignment="center" spacing={7} frame={{ maxWidth: "infinity" }}>
        <BrandIcon size={18} />
        <Text font={15.5} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
          scriptgit
        </Text>
        <Spacer />
        <UnreadPill count={snapshot.unreadCount} hasMore={snapshot.hasMoreUnread} />
        <Text font={10.5} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
          {updatedLabel}
        </Text>
      </HStack>

      {/* 与 App 首页同款四格柔底概览卡 */}
      <HStack alignment="center" spacing={7} frame={{ maxWidth: "infinity" }}>
        <LargeStatTile icon="folder.fill" value={snapshot.total} label="我的仓库" color={COLOR_ACCENT} bg={SOFT_BG.blue} />
        <LargeStatTile icon="pin.fill" value={snapshot.pinnedCount} label="已置顶" color={COLOR_ORANGE} bg={SOFT_BG.orange} />
        <LargeStatTile icon="star.fill" value={snapshot.starredCount} label="已星标" color={COLOR_GREEN} bg={SOFT_BG.green} />
        <LargeStatTile icon="lock.fill" value={snapshot.privateCount} label="私有" color={COLOR_PURPLE} bg={SOFT_BG.purple} />
      </HStack>

      {/* 分区列表卡片：5 条富信息双行仓库行 */}
      <VStack alignment="leading" spacing={5} frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}>
        <HStack alignment="center" padding={{ horizontal: 2 }} frame={{ maxWidth: "infinity" }}>
          <Text font={11} fontWeight="semibold" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {pinnedHeader}
          </Text>
          <Spacer />
          <Text font={10} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
            公开 {snapshot.publicCount} · 私有 {snapshot.privateCount}
          </Text>
        </HStack>

        {topFive.length > 0 ? (
          <SoftCard cornerRadius={13} padding={{ horizontal: 11, vertical: 7 }}>
            <VStack alignment="leading" spacing={4.5} frame={{ maxWidth: "infinity" }}>
              {topFive.map((entry, idx) => (
                <VStack key={entry.repo.fullName} alignment="leading" spacing={4.5} frame={{ maxWidth: "infinity" }}>
                  {idx > 0 ? <ThinDivider /> : null}
                  <LargeRepoRow entry={entry} />
                </VStack>
              ))}
            </VStack>
          </SoftCard>
        ) : (
          <SoftCard cornerRadius={13} padding={12}>
            <EmptyWidgetBody hasToken={snapshot.hasToken} />
          </SoftCard>
        )}
      </VStack>
    </VStack>
  )
}
