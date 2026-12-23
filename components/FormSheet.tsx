/**
 * components/FormSheet.tsx - 半屏表单弹窗外壳
 *
 * 统一 sheet 的呈现参数：可拖拽 detents（避免固定 medium 下收起键盘后输入框失效）、
 * 半透明材质背景（输入时保持通透）、左取消右确认工具栏。
 * 支持 interactiveDismissDisabled：提交进行中时禁止下拉关闭原生 Sheet，避免状态失步。
 */

import { NavigationStack, List, Button, Text, Section, type VirtualNode } from "scripting"
import { groupedNavigation } from "../constants/theme"
import { COLOR_RED } from "../constants/colors"

export function FormSheet({
  navigationTitle,
  confirmTitle,
  confirmDisabled = false,
  cancelDisabled = false,
  interactiveDismissDisabled = false,
  error = null,
  onCancel,
  onConfirm,
  children,
}: {
  navigationTitle: string
  confirmTitle: string
  confirmDisabled?: boolean
  cancelDisabled?: boolean
  interactiveDismissDisabled?: boolean
  /** 表单内错误文案（校验失败或提交失败），为空时不占位 */
  error?: string | null
  onCancel: () => void
  onConfirm: () => void
  children: (VirtualNode | null)[] | VirtualNode
}) {
  return (
    <NavigationStack
      presentationDetents={["medium", "large"]}
      presentationDragIndicator="visible"
      presentationBackground="systemGroupedBackground"
      interactiveDismissDisabled={interactiveDismissDisabled}
    >
      <List
        {...groupedNavigation}
        navigationTitle={navigationTitle}
        navigationBarTitleDisplayMode="inline"
        scrollContentBackground="hidden"
        scrollDismissesKeyboard="interactively"
        toolbar={{
          cancellationAction: (
            <Button
              title="取消"
              action={onCancel}
              disabled={cancelDisabled || interactiveDismissDisabled}
            />
          ),
          confirmationAction: (
            <Button
              title={confirmTitle}
              action={onConfirm}
              disabled={confirmDisabled}
            />
          ),
        }}
      >
        {error ? (
          <Section>
            <Text font={13} foregroundStyle={COLOR_RED}>
              {error}
            </Text>
          </Section>
        ) : null}
        {children}
      </List>
    </NavigationStack>
  )
}
