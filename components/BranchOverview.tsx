import { Button, HStack, Image, Path, Rectangle, RoundedRectangle, Script, Spacer, Text, TextField, VStack } from "scripting"
import { BRANCH } from "../constants/theme"

export function StackArt({ width, gist = false }: { width: number; gist?: boolean }) {
  return (
    <Image
      filePath={Path.join(Script.directory, "assets", gist ? "gist-stack.png" : "branch-stack.png")}
      resizable
      scaleToFit
      frame={{ width, height: width * 13 / 18 }}
    />
  )
}

// 同一行内排版，避免系统分别为搜索区和 Section 标题添加不同间距。
export const overviewLayout = {
  spacing: 16,
  listRowInsets: 0,
  listRowSeparator: "hidden",
  listRowBackground: <Rectangle fill="clear" />,
} as const

export function BranchSearch({ title, query, onChange }: {
  title: string; query: string; onChange: (value: string) => void
}) {
  return (
    <HStack alignment="center" spacing={8} padding={{ horizontal: 20 }}
      frame={{ maxWidth: "infinity", minHeight: 50 }}
      background={<RoundedRectangle cornerRadius={25} fill={BRANCH.surface} />}>
      <Image systemName="magnifyingglass" font={14} foregroundStyle="secondaryLabel" />
      <TextField title={title} value={query} onChanged={onChange} />
      {query ? (
        <Button buttonStyle="plain" action={() => onChange("")}>
          <Image systemName="xmark.circle.fill" font={14} foregroundStyle="secondaryLabel" />
        </Button>
      ) : null}
    </HStack>
  )
}

type OverviewFilter<T> = "all" | "pinned" | "starred" | T

export function BranchOverview<T extends "private" | "secret">({
  myCount, pinnedCount, starredCount, restrictedCount, restrictedKey, activeFilter, onSelectFilter,
}: {
  myCount: number
  pinnedCount: number
  starredCount: number
  restrictedCount: number
  restrictedKey: T
  activeFilter: OverviewFilter<T>
  onSelectFilter: (filter: OverviewFilter<T>) => void
}) {
  const gist = restrictedKey === "secret"
  const filters = [
    { key: "pinned", icon: "pin", label: "已置顶", count: pinnedCount },
    { key: "starred", icon: "star", label: "已星标", count: starredCount },
    { key: restrictedKey, icon: "lock", label: gist ? "私密" : "私有", count: restrictedCount },
  ] as const
  return (
    <VStack
      spacing={0}
      background={<RoundedRectangle cornerRadius={25} fill={BRANCH.hero} />}
    >
      <Button buttonStyle="plain" action={() => onSelectFilter("all")}>
        <HStack
          foregroundStyle={BRANCH.heroInk}
          spacing={0}
          padding={{ leading: 20, trailing: 6 }}
          frame={{ maxWidth: "infinity", height: 104 }}
          contentShape={{ kind: "interaction", shape: "rect" }}
        >
          <VStack alignment="leading" spacing={1}>
            <HStack spacing={6}>
              <Image systemName={gist ? "doc.text" : "book.closed"} font={15} />
              <Text font={14} fontWeight="semibold" lineLimit={1}>{gist ? "我的 Gist" : "我的仓库"}</Text>
            </HStack>
            <Text font={46} fontWeight="bold" lineLimit={1} minimumScaleFactor={0.55}>{String(myCount)}</Text>
          </VStack>
          <Spacer minLength={0} />
          <StackArt gist={gist} width={142} />
        </HStack>
      </Button>
      <VStack padding={{ leading: 10, trailing: 10, bottom: 10 }}>
        <HStack spacing={2} padding={4} background={<RoundedRectangle cornerRadius={16} fill={BRANCH.glass} />}>
          {filters.map(({ key, icon, label, count }) => {
            const selected = activeFilter === key
            return (
              <Button
                key={key}
                buttonStyle="plain"
                frame={{ maxWidth: "infinity" }}
                action={() => onSelectFilter(selected ? "all" : key)}
              >
                <HStack
                  spacing={4}
                  frame={{ maxWidth: "infinity", height: 36 }}
                  contentShape={{ kind: "interaction", shape: "rect" }}
                  background={<RoundedRectangle cornerRadius={12} fill={selected ? BRANCH.heroInk : "clear"} />}
                  foregroundStyle={selected ? BRANCH.surface : BRANCH.heroMuted}
                >
                  <Image systemName={icon} font={12} />
                  <Text font={12} fontWeight="medium" lineLimit={1} minimumScaleFactor={0.78}>{label}</Text>
                  <Text font={16} fontWeight="bold" lineLimit={1} minimumScaleFactor={0.55}>{String(count)}</Text>
                </HStack>
              </Button>
            )
          })}
        </HStack>
      </VStack>
    </VStack>
  )
}

export function ListOrder({ title, loading, oldest, onToggle }: {
  title: string; loading: boolean; oldest: boolean; onToggle: () => void
}) {
  return (
    <HStack alignment="center" spacing={6}>
      <Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink} lineLimit={1}>{title}</Text>
      <Spacer minLength={0} />
      <Button buttonStyle="plain" action={onToggle}>
        <HStack spacing={4} foregroundStyle={BRANCH.muted} padding={{ vertical: 4 }}>
          <Image systemName="arrow.up.arrow.down" font={11} />
          <Text font={12}>{loading ? "正在刷新…" : oldest ? "最早更新" : "最近更新"}</Text>
        </HStack>
      </Button>
    </HStack>
  )
}
