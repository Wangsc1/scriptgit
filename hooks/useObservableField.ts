/**
 * hooks/useObservableField.ts - 半屏 FormSheet 输入字段专用 Observable Hook
 *
 * 由 Scripting 原生 Observable 持有输入草稿，仅在「空白 <-> 非空」布尔态翻转时触发一次轻量重绘，
 * 避免父组件逐字符 setState 重渲染导致 iOS 真机下滑收起键盘后输入框失焦或打字卡顿。
 */

import { useEffect, useObservable, useState } from "scripting"

export function useObservableField(initialValue = "") {
  const obs = useObservable(initialValue)
  const [hasValidText, setHasValidText] = useState<boolean>(() =>
    Boolean(String(initialValue || "").trim())
  )

  useEffect(() => {
    obs.setValue(initialValue)
    setHasValidText(Boolean(String(initialValue || "").trim()))
  }, [initialValue])

  useEffect(() => {
    if (typeof obs.subscribe !== "function") return
    const listener = (val: string) => {
      const nextValid = Boolean(String(val || "").trim())
      setHasValidText((prev) => (prev !== nextValid ? nextValid : prev))
    }
    obs.subscribe(listener)
    return () => {
      if (typeof obs.unsubscribe === "function") {
        obs.unsubscribe(listener)
      }
    }
  }, [obs])

  return {
    obs,
    hasValidText,
    getValue: () => String(obs.value ?? ""),
    setValue: (next: string) => {
      obs.setValue(next)
      setHasValidText(Boolean(String(next || "").trim()))
    },
  }
}
