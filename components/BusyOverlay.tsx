/**
 * components/BusyOverlay.tsx - 中央忙态浮层
 *
 * 全屏淡化 + 毛玻璃卡片 + ProgressView（自适应屏幕旋转与深浅色动态切换）。
 */

import {
  ZStack,
  VStack,
  Text,
  Button,
  ProgressView,
  RoundedRectangle,
  useColorScheme,
} from "scripting"
import type { Color } from "scripting"
import {
  COLOR_LABEL,
  COLOR_SECONDARY_LABEL,
  COLOR_RED,
} from "../constants/colors"

export function BusyOverlay({
  title,
  message,
  onCancel,
  cancelling = false,
}: {
  title: string
  message?: string
  /** 传入则显示取消按钮 */
  onCancel?: () => void
  /** 已请求取消：隐藏取消按钮（「取消中…」由进度文案展示） */
  cancelling?: boolean
}) {
  const colorScheme = useColorScheme()
  const isDark = colorScheme === "dark"
  const cardShadow = isDark
    ? { color: "rgba(255, 255, 255, 0.15)" as Color, radius: 18, y: 0 }
    : { color: "rgba(0, 0, 0, 0.15)" as Color, radius: 18, y: 0 }
  const cardRadius = 22
  const detail = String(message || "").trim()

  return (
    <ZStack
      alignment="center"
      frame={{
        maxWidth: "infinity",
        maxHeight: "infinity",
      }}
      ignoresSafeArea={{ regions: "all", edges: "all" }}
      background={{
        light: "rgba(242, 242, 247, 0.62)",
        dark: "rgba(0, 0, 0, 0.48)",
      }}
    >
      <VStack
        alignment="center"
        spacing={12}
        padding={{ horizontal: 28, vertical: 22 }}
        frame={{ minWidth: 168 }}
        background={{
          style: "regularMaterial",
          shape: { type: "rect", cornerRadius: cardRadius, style: "continuous" },
        }}
        clipShape={{ type: "rect", cornerRadius: cardRadius, style: "continuous" }}
        overlay={
          <RoundedRectangle
            cornerRadius={cardRadius}
            stroke={{
              shapeStyle: {
                light: "rgba(255, 255, 255, 0.40)",
                dark: "rgba(0, 0, 0, 0.40)",
              },
              strokeStyle: { lineWidth: 0.5 },
            }}
          />
        }
        shadow={cardShadow}
      >
        <ProgressView />
        <VStack alignment="center" spacing={4}>
          <Text font="subheadline" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
            {title}
          </Text>
          {detail ? (
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {detail}
            </Text>
          ) : null}
        </VStack>
        {onCancel && !cancelling ? (
          <Button
            title="取消"
            buttonStyle="plain"
            font={14}
            foregroundStyle={COLOR_RED}
            action={onCancel}
          />
        ) : null}
      </VStack>
    </ZStack>
  )
}
