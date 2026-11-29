import { Picker, Rectangle, Text } from "scripting"

/**
 * 原生分段选择器（pickerStyle="segmented"）：
 * - 在 iOS 26+ 自动获得系统原生 Liquid Glass 液态玻璃按住放大与跟手滑动效果，
 *   与主页底部「仓库 / 设置」原生玻璃栏交互一致。
 * - 使用透明 listRowBackground 去除 List 卡片白底，让原生玻璃分段栏直接悬浮在分组背景之上。
 */
export function FilledSegmentedControl<T extends string | number>({ value, options, onChanged, disabled = false }: {
  value: T
  options: { value: T; title: string }[]
  onChanged(value: T): void
  disabled?: boolean
}) {
  return <Picker
    title=""
    pickerStyle="segmented"
    disabled={disabled}
    value={value as any}
    onChanged={(next: any) => { if (!disabled && next !== value) onChanged(next as T) }}
    listRowBackground={<Rectangle fill="clear" />}
    listRowInsets={{ top: 0, bottom: 0, leading: 0, trailing: 0 }}
    listRowSeparator="hidden"
  >
    {options.map(option => (
      <Text key={String(option.value)} tag={option.value as any}>
        {option.title}
      </Text>
    ))}
  </Picker>
}
