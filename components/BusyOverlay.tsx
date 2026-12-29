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
  useState,
  useRef,
} from "scripting"
import type { Color } from "scripting"
import {
  COLOR_LABEL,
  COLOR_SECONDARY_LABEL,
  COLOR_RED,
} from "../constants/colors"

/** 文件读取和写操作复用同一张卡片，但只有写操作等阻塞任务需要压暗背景。 */
export function useFileBusy() {
  const opening = useRef(false)
  const [busy, setBusy] = useState<{ title: string; openingFile: boolean } | null>(null)
  return {
    busyMessage: busy?.title ?? null,
    openingFile: busy?.openingFile ?? false,
    setBusyMessage(title: string | null) {
      opening.current = false
      setBusy(title ? { title, openingFile: false } : null)
    },
    showFileOpening(title: string) {
      if (opening.current) return false
      opening.current = true
      setBusy({ title, openingFile: true })
      return true
    },
  }
}

export function BusyOverlay({
  title,
  message,
  onCancel,
  cancelling = false,
  dimBackground = true,
}: {
  title: string
  message?: string
  dimBackground?: boolean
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
      contentShape={dimBackground ? undefined : { kind: "interaction", shape: "rect" }}
      background={dimBackground ? {
        light: "rgba(242, 242, 242, 0.62)",
        dark: "rgba(0, 0, 0, 0.48)",
      } : "clear"}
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
        overlay={dimBackground ? (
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
        ) : undefined}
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
