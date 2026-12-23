/**
 * constants/colors.ts - 语义色常量
 *
 * Scripting 的 Color 是字符串联合类型（非对象），
 * 这里集中定义项目用到的语义色，确保组件统一、且自动适配暗黑模式。
 */

// 文本语义色（自动随系统外观切换）
export const COLOR_LABEL = "label"
export const COLOR_SECONDARY_LABEL = "secondaryLabel"
export const COLOR_TERTIARY_LABEL = "tertiaryLabel"
export const COLOR_GRAY = "systemGray" // 头像占位/回退

// 背景语义色
export const COLOR_BG = "systemBackground"
export const COLOR_SECONDARY_BG = "secondarySystemBackground"
export const COLOR_TERTIARY_BG = "tertiarySystemBackground"

// 分隔线
export const COLOR_SEPARATOR = "separator"

// 黑白主题使用原生自适应文字色，状态沿用各自的符号与文字。
export const COLOR_ACCENT = COLOR_LABEL
export const COLOR_GREEN = COLOR_LABEL
export const COLOR_ORANGE = COLOR_SECONDARY_LABEL
export const COLOR_RED = COLOR_LABEL
export const COLOR_PURPLE = COLOR_LABEL

// 左滑操作由系统绘制白字，深色模式下也使用深底。
export const SWIPE = {
  normal: "#434343",
  alternate: "#5c5c5c",
  destructive: "#161616",
} as const
