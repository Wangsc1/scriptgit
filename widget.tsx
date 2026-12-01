/**
 * widget.tsx - scriptgit v2.0 桌面与锁屏小组件
 *
 * 读取纯远端缓存的 GitHub 仓库列表与置顶状态，零网络阻塞。
 */

import {
  AccessoryWidgetBackground,
  HStack,
  Image,
  Path,
  Script,
  Spacer,
  Text,
  VStack,
  Widget,
  ZStack,
} from "scripting"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_SECONDARY_BG,
  COLOR_SECONDARY_LABEL,
} from "./constants/colors"
import { readCachedRepos, readPinnedRepos } from "./services/remoteStore"
import type { GitHubRepo } from "./types/git"
import { relativeTime } from "./utils/format"

const BRAND_ICON_PATH = Path.join(Script.directory, "icon-white.png")

function BrandIcon({ size, tinted = false }: { size: number; tinted?: boolean }) {
  const fallbackFont = Math.round(size * 0.8)
  if (!FileManager.existsSync(BRAND_ICON_PATH)) {
    return (
      <Image
        systemName="point.topleft.down.to.point.bottomright.curvepath"
        font={fallbackFont}
        foregroundStyle={COLOR_ACCENT}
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
      widgetAccentedRenderingMode={tinted ? "accented" : "fullColor"}
      foregroundStyle={tinted ? undefined : COLOR_LABEL}
      renderingMode="template"
    />
  )
}

function Metric({
  icon,
  value,
  label,
  color,
}: {
  icon: string
  value: number
  label: string
  color: any
}) {
  return (
    <VStack alignment="leading" spacing={2} frame={{ minWidth: 50 }}>
      <HStack alignment="firstTextBaseline" spacing={4}>
        <Image systemName={icon} font={11} foregroundStyle={color} />
        <Text font={20} fontWeight="semibold" foregroundStyle={color}>
          {String(value)}
        </Text>
      </HStack>
      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
        {label}
      </Text>
    </VStack>
  )
}

function WidgetRepoRow({ repo, pinned }: { repo: GitHubRepo; pinned: boolean }) {
  return (
    <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
      <Image
        systemName={pinned ? "pin.fill" : repo.private ? "lock.fill" : "globe"}
        font={10}
        foregroundStyle={pinned ? COLOR_ORANGE : repo.private ? COLOR_PURPLE : COLOR_GREEN}
      />
      <Text font={13} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
        {repo.name}
      </Text>
      <Spacer />
      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
        {repo.pushedAt || repo.updatedAt ? relativeTime(repo.pushedAt || repo.updatedAt) : ""}
      </Text>
    </HStack>
  )
}

async function run() {
  const { repos, updatedAt } = readCachedRepos()
  const pinned = new Set(readPinnedRepos().map((s) => s.toLowerCase()))
  const sorted = [...repos].sort((a, b) => {
    const pa = pinned.has(a.fullName.toLowerCase()) ? 0 : 1
    const pb = pinned.has(b.fullName.toLowerCase()) ? 0 : 1
    if (pa !== pb) return pa - pb
    return (new Date(b.pushedAt || b.updatedAt || 0).getTime() || 0) -
      (new Date(a.pushedAt || a.updatedAt || 0).getTime() || 0)
  })
  const total = sorted.length
  const pinnedCount = sorted.filter((r) => pinned.has(r.fullName.toLowerCase())).length
  const publicCount = sorted.filter((r) => !r.private).length
  const privateCount = sorted.filter((r) => r.private).length
  const updatedLabel = updatedAt > 0 ? relativeTime(updatedAt) : "未缓存"

  const family = Widget.family
  let view: any

  if (family === "accessoryCircular") {
    view = (
      <ZStack alignment="center">
        <AccessoryWidgetBackground />
        <VStack alignment="center" spacing={1}>
          <BrandIcon size={16} tinted />
          <Text font={14} fontWeight="bold" widgetAccentable>
            {String(total)}
          </Text>
        </VStack>
      </ZStack>
    )
  } else if (family === "accessoryInline") {
    view = (
      <Text>
        scriptgit · {total} 仓库{pinnedCount > 0 ? ` · ${pinnedCount} 置顶` : ""}
      </Text>
    )
  } else if (family === "accessoryRectangular") {
    view = (
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack spacing={4}>
          <BrandIcon size={12} tinted />
          <Text font={12} fontWeight="semibold">scriptgit</Text>
        </HStack>
        <Text font={11}>共 {total} 个仓库 · 公开 {publicCount} · 私有 {privateCount}</Text>
        {sorted[0] ? <Text font={11} lineLimit={1}>最近：{sorted[0].name}</Text> : null}
      </VStack>
    )
  } else if (family === "systemSmall") {
    view = (
      <VStack
        alignment="leading"
        spacing={8}
        padding={14}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        widgetBackground={COLOR_SECONDARY_BG}
      >
        <HStack alignment="center" spacing={6}>
          <BrandIcon size={16} />
          <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>scriptgit</Text>
        </HStack>
        <Spacer />
        <HStack spacing={14}>
          <Metric icon="folder.fill" value={total} label="仓库" color={COLOR_ACCENT} />
          <Metric icon="pin.fill" value={pinnedCount} label="置顶" color={COLOR_ORANGE} />
        </HStack>
        <Text font={10} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
          公开 {publicCount} · 私有 {privateCount}
        </Text>
      </VStack>
    )
  } else {
    const limit = family === "systemLarge" ? 7 : 3
    view = (
      <VStack
        alignment="leading"
        spacing={8}
        padding={14}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        widgetBackground={COLOR_SECONDARY_BG}
      >
        <HStack alignment="center" spacing={6}>
          <BrandIcon size={18} />
          <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>scriptgit</Text>
          <Spacer />
          <Text font={10} foregroundStyle={COLOR_SECONDARY_LABEL}>{updatedLabel}</Text>
        </HStack>
        <HStack spacing={16}>
          <Metric icon="folder.fill" value={total} label="全部" color={COLOR_ACCENT} />
          <Metric icon="pin.fill" value={pinnedCount} label="置顶" color={COLOR_ORANGE} />
          <Metric icon="globe" value={publicCount} label="公开" color={COLOR_GREEN} />
          <Metric icon="lock.fill" value={privateCount} label="私有" color={COLOR_PURPLE} />
        </HStack>
        {sorted.slice(0, limit).map((repo) => (
          <WidgetRepoRow key={repo.fullName} repo={repo} pinned={pinned.has(repo.fullName.toLowerCase())} />
        ))}
        {sorted.length === 0 ? (
          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>打开 App 刷新 GitHub 仓库</Text>
        ) : null}
      </VStack>
    )
  }

  Widget.present(view, {
    reloadPolicy: { policy: "after", date: new Date(Date.now() + 30 * 60 * 1000) },
  })
}

void run()
