/**
 * types/globals.d.ts - Scripting 宿主运行时全局对象与对话框类型声明（v2.55 纯远端架构）
 */

declare function alert(
  message: string | { title?: string; message: string; buttonLabel?: string }
): Promise<void>

declare function confirm(
  message:
    | string
    | {
        message: string
        title?: string
        cancelLabel?: string
        confirmLabel?: string
      }
): Promise<boolean>

declare function prompt(
  message:
    | string
    | {
        title: string
        message?: string
        defaultValue?: string
        placeholder?: string
        obscureText?: boolean
        selectAll?: boolean
        cancelLabel?: string
        confirmLabel?: string
      }
): Promise<string | null>

declare const Dialog: {
  prompt: (options: {
    title: string
    message?: string
    defaultValue?: string
    placeholder?: string
    obscureText?: boolean
    cancelLabel?: string
    confirmLabel?: string
  }) => Promise<string | null>
  alert: (options: {
    title?: string
    message: string
    buttonLabel?: string
  }) => Promise<void>
  confirm: (options: {
    title?: string
    message: string
    cancelLabel?: string
    confirmLabel?: string
  }) => Promise<boolean>
  actionSheet: (options: {
    title: string
    message?: string
    cancelButton?: boolean
    actions: { label: string; destructive?: boolean }[]
  }) => Promise<number | null>
}

declare const fetch: any
