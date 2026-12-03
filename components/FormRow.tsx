/**
 * components/FormRow.tsx - 表单输入行
 *
 * 左侧固定宽标签 + 右侧 TextField/SecureField + 有内容时显示清空按钮。
 *
 * 两种互斥用法：
 * - List 表单：value + onChanged（受控，父组件持有状态）
 * - 弹窗内部：observable（草稿由弹窗自身持有，仅在非空布尔状态翻转时更新清空按钮显隐，零逐字符重渲染）
 */

import {
  HStack,
  Text,
  TextField,
  SecureField,
  Button,
  Image,
  useEffect,
  useState,
} from "scripting"

type FormRowBaseProps = {
  /** 左侧标签文案 */
  label: string
  prompt?: string
  /** 为 true 时使用 SecureField（Token 等敏感输入） */
  secure?: boolean
  /** 为 true 时输入框纵向扩展，可换行（secure 时忽略） */
  multiline?: boolean
  /** 左侧标签宽度，标签较长时可调大 */
  labelWidth?: number
}

export type FormRowProps = FormRowBaseProps &
  (
    | {
        value: string
        onChanged: (value: string) => void
        observable?: never
      }
    | {
        observable: Observable<string>
        value?: never
        onChanged?: never
      }
  )

/** 表单输入行：左标签、右输入、可选清空 */
export function FormRow(props: FormRowProps) {
  const {
    label,
    prompt,
    secure = false,
    multiline = false,
    labelWidth = 72,
  } = props

  const obs = props.observable
  const [obsHasText, setObsHasText] = useState<boolean>(() =>
    obs !== undefined ? String(obs.value || "").length > 0 : false
  )

  useEffect(() => {
    if (obs === undefined) return
    setObsHasText(String(obs.value || "").length > 0)
    if (typeof obs.subscribe !== "function") return
    const listener = (val: string) => {
      const nextHas = String(val || "").length > 0
      setObsHasText((prev) => (prev !== nextHas ? nextHas : prev))
    }
    obs.subscribe(listener)
    return () => {
      if (typeof obs.unsubscribe === "function") {
        obs.unsubscribe(listener)
      }
    }
  }, [obs])

  const hasText = obs !== undefined ? obsHasText : String(props.value ?? "").length > 0

  const clear = () => {
    if (obs !== undefined) {
      obs.setValue("")
      setObsHasText(false)
    } else {
      props.onChanged?.("")
    }
  }

  // observable 模式下把 Observable 直接交给输入框，不传 onChanged
  const field = secure ? (
    obs ? (
      <SecureField
        label={<Text>{label}</Text>}
        value={obs}
        prompt={prompt}
      />
    ) : (
      <SecureField
        label={<Text>{label}</Text>}
        value={props.value}
        prompt={prompt}
        onChanged={props.onChanged}
      />
    )
  ) : obs ? (
    <TextField
      label={<Text>{label}</Text>}
      value={obs}
      prompt={prompt}
      axis={multiline ? "vertical" : undefined}
    />
  ) : (
    <TextField
      label={<Text>{label}</Text>}
      value={props.value}
      prompt={prompt}
      axis={multiline ? "vertical" : undefined}
      onChanged={props.onChanged}
    />
  )

  return (
    <HStack
      alignment={multiline ? "top" : "center"}
      spacing={12}
      frame={{ maxWidth: "infinity" }}
    >
      <Text frame={{ width: labelWidth, alignment: "leading" }}>{label}</Text>
      {field}
      {hasText ? (
        <Button action={clear} buttonStyle="plain">
          <Image
            systemName="xmark.circle.fill"
            font={16}
            foregroundStyle="tertiaryLabel"
          />
        </Button>
      ) : null}
    </HStack>
  )
}
