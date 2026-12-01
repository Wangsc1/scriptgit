/**
 * hooks/useToast.ts - 顶部提示状态管理
 *
 * 适配 Scripting 内置 toast prop，提供 showToast / dismissToast。
 * 支持 success / error / warning / info 四种类型，自动消失由内置 toast 的 duration 控制（秒）。
 */

import { useState } from "scripting"

export type ToastType = "success" | "error" | "warning" | "info"

export type ToastState = {
  /** 提示文案 */
  message: string
  /** 提示类型 */
  type: ToastType
  /** 自动消失时长（秒），默认 2.5 */
  duration: number
} | null

export function useToast(defaultDuration = 2.5) {
  const [toastState, setToastState] = useState<ToastState>(null)

  function dismissToast() {
    setToastState(null)
  }

  function showToast(
    message: string,
    type: ToastType = "info",
    duration = defaultDuration
  ) {
    setToastState({ message, type, duration })
  }

  function handleToastChanged(presented: boolean) {
    if (!presented) {
      setToastState(null)
    }
  }

  return {
    toastState,
    showToast,
    dismissToast,
    handleToastChanged,
    /** 是否正在显示 toast */
    toastPresented: toastState != null,
  }
}
