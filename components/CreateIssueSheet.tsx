import { Section, Text, useEffect, useObservable, useState } from "scripting"
import { FormRow } from "./FormRow"
import { FormSheet } from "./FormSheet"
import { COLOR_SECONDARY_LABEL } from "../constants/colors"

export function CreateIssueSheet({
  navigationTitle = "新建 Issue",
  initialTitle = "",
  initialBody = "",
  guideText,
  busy,
  error = null,
  onCancel,
  onConfirm,
}: {
  navigationTitle?: string
  initialTitle?: string
  initialBody?: string
  guideText?: string
  busy: boolean
  /** 创建失败信息，展示在表单内 */
  error?: string | null
  onCancel: () => void
  onConfirm: (title: string, body: string) => void
}) {
  const title = useObservable(initialTitle)
  const body = useObservable(initialBody)
  const [hasValidTitle, setHasValidTitle] = useState<boolean>(() =>
    Boolean(String(initialTitle || "").trim())
  )

  // 当切换 Issue 模板导致初始值变化时同步重置草稿，防止串稿
  useEffect(() => {
    title.setValue(initialTitle)
    setHasValidTitle(Boolean(String(initialTitle || "").trim()))
  }, [initialTitle])

  useEffect(() => {
    body.setValue(initialBody)
  }, [initialBody])

  // 仅在标题非空状态翻转时触发重绘，既避免逐字重绘卡顿，又确保右上角「创建」按钮实时解禁
  useEffect(() => {
    if (typeof title.subscribe !== "function") return
    const listener = (val: string) => {
      const nextValid = Boolean(String(val || "").trim())
      setHasValidTitle((prev) => (prev !== nextValid ? nextValid : prev))
    }
    title.subscribe(listener)
    return () => {
      if (typeof title.unsubscribe === "function") {
        title.unsubscribe(listener)
      }
    }
  }, [title])

  return (
    <FormSheet
      navigationTitle={navigationTitle}
      confirmTitle={busy ? "创建中…" : "创建"}
      confirmDisabled={busy || !hasValidTitle}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onConfirm(title.value, body.value)}
    >
      {guideText ? (
        <Section header={<Text>模板说明</Text>}>
          <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
            {guideText}
          </Text>
        </Section>
      ) : null}
      <Section
        header={<Text>Issue 内容</Text>}
        footer={<Text>创建后可在详情页查看，并继续处理评论、标签、指派与里程碑。</Text>}
      >
        <FormRow
          label="标题"
          prompt="简要描述问题（必填）"
          observable={title}
        />
        <FormRow
          label="描述"
          prompt="补充复现步骤或背景（可选）"
          observable={body}
          multiline
        />
      </Section>
    </FormSheet>
  )
}
