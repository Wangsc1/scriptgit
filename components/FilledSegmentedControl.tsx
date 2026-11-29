import { Button, Capsule, HStack, Rectangle, Text } from "scripting"
import { COLOR_ACCENT } from "../constants/colors"

/**
 * 悬浮液态玻璃分段栏：与主页底部「仓库 / 设置」悬浮玻璃栏保持一致。
 * - iOS 26+ 使用原生 Liquid Glass 胶囊（UIGlass.regular().interactive(true)）
 * - iOS < 26 优雅回退为 ultraThinMaterial 胶囊
 * - 透明 listRowBackground 去掉外层白/深灰列表卡片底，让玻璃胶囊直接悬浮于分组背景之上
 */
const SELECTED_GLASS_FILL = {
  light: "rgba(118, 118, 128, 0.14)",
  dark: "rgba(255, 255, 255, 0.16)",
} as const
const SEGMENT_HEIGHT = 38

function supportsLiquidGlass(): boolean {
  if (typeof Device === "undefined" || typeof UIGlass === "undefined") return false
  const major = Number.parseInt(String(Device.systemVersion).split(".")[0] ?? "0", 10)
  return Number.isFinite(major) && major >= 26
}

function glassCapsuleSurfaceProps() {
  if (supportsLiquidGlass()) {
    return {
      glassEffect: {
        glass: UIGlass.regular().interactive(true),
        shape: "capsule" as const,
      },
    }
  }
  return {
    background: {
      style: "ultraThinMaterial" as const,
      shape: "capsule" as const,
    },
    clipShape: "capsule" as const,
  }
}

export function FilledSegmentedControl<T extends string | number>({ value, options, onChanged, disabled = false }: {
  value: T
  options: { value: T; title: string }[]
  onChanged(value: T): void
  disabled?: boolean
}) {
  return <HStack
    frame={{ maxWidth: "infinity" }}
    listRowBackground={<Rectangle fill="clear" />}
    listRowInsets={{ top: 0, bottom: 0, leading: 0, trailing: 0 }}
    listRowSeparator="hidden"
    {...glassCapsuleSurfaceProps()}
  >
    <HStack spacing={4} padding={5} frame={{ maxWidth: "infinity" }}>
      {options.map(option => {
        const selected = option.value === value
        return <Button key={String(option.value)} buttonStyle="plain" disabled={disabled}
          frame={{ maxWidth: "infinity" }}
          accessibilityLabel={option.title} accessibilityAddTraits={selected ? "isSelected" : undefined}
          action={() => { if (!disabled && !selected) onChanged(option.value) }}>
          <Text font="subheadline" fontWeight={selected ? "semibold" : "regular"}
            foregroundStyle={selected ? COLOR_ACCENT : "label"}
            frame={{ maxWidth: "infinity", minHeight: SEGMENT_HEIGHT, alignment: "center" }}
            background={selected ? <Capsule fill={SELECTED_GLASS_FILL} /> : undefined}
            contentShape={{ type: "rect" }}>{option.title}</Text>
        </Button>
      })}
    </HStack>
  </HStack>
}
