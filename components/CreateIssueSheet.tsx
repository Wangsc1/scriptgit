import { Section, Text, useObservable } from "scripting"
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

  return (
    <FormSheet
      navigationTitle={navigationTitle}
      confirmTitle={busy ? "创建中…" : "创建"}
      confirmDisabled={busy || !title.value.trim()}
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
