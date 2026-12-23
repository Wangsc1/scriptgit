import { Button, DragGesture, GeometryReader, HStack, Image, Path, Rectangle, RoundedRectangle, Script, Spacer, Text, TextField, VStack } from "scripting"
import { FilledSegmentedControl } from "./FilledSegmentedControl"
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
  const filters: { value: "pinned" | "starred" | T; title: string }[] = [
    { value: "pinned", title: `已置顶 ${pinnedCount}` },
    { value: "starred", title: `已星标 ${starredCount}` },
    { value: restrictedKey, title: `${gist ? "私密" : "私有"} ${restrictedCount}` },
  ]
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
        {/* 原生 Picker 要求值对应一个可见选项，全部状态不能借用首项。 */}
        {activeFilter === "all" ? (
          <HStack spacing={0} padding={{ horizontal: 2 }}
            frame={{ maxWidth: "infinity", height: 32 }}
            background={<RoundedRectangle cornerRadius={16} fill={BRANCH.line} />}>
            {filters.map(({ value, title }) => (
              <Button key={value} buttonStyle="plain" action={() => onSelectFilter(value)}>
                <Text font={13} lineLimit={1} minimumScaleFactor={0.75} foregroundStyle={BRANCH.ink}
                  frame={{ maxWidth: "infinity", height: 32 }}
                  contentShape={{ kind: "interaction", shape: "rect" }}>{title}</Text>
              </Button>
            ))}
          </HStack>
        ) : (
          <GeometryReader frame={{ height: 32 }}>
            {({ size }) => (
              <VStack spacing={0} frame={{ width: size.width, height: 32 }}
                simultaneousGesture={DragGesture({ minDistance: 0, coordinateSpace: "local" }).onEnded(
                  ({ startLocation, translation }) => {
                    // Picker 不回调重复选择，只补充原地轻点的取消操作；拖动仍由系统处理。
                    if (size.width <= 0 || Math.hypot(translation.width, translation.height) > 5) return
                    const index = Math.floor(startLocation.x * filters.length / size.width)
                    const end = Math.floor((startLocation.x + translation.width) * filters.length / size.width)
                    if (index === end && filters[index]?.value === activeFilter) onSelectFilter("all")
                  }
                )}>
                <FilledSegmentedControl value={activeFilter} options={filters} onChanged={onSelectFilter} />
              </VStack>
            )}
          </GeometryReader>
        )}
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
