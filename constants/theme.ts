/** 枝序 · 黑白。颜色随系统外观切换，状态由图标、文字与明度共同表达。 */
export interface AdaptiveColor {
  light: string
  dark: string
}

const ink = { light: "#151515", dark: "#f6f6f6" } as const
const secondary = { light: "#494949", dark: "#d4d4d4" } as const
const muted = { light: "#626262", dark: "#ababab" } as const
const wash = { light: "#eaeaea", dark: "#343434" } as const

export const BRANCH = {
  paper: { light: "#f5f5f5", dark: "#0c0c0c" },
  surface: { light: "#ffffff", dark: "#1c1c1c" },
  ink,
  muted,
  line: { light: "#e2e2e2", dark: "#383838" },
  accent: { light: "#000000", dark: "#ffffff" },
  wash,
  gold: secondary,
  purple: secondary,
  blue: ink,
  red: ink,
  heroInk: ink,
  heroMuted: secondary,
  glass: { light: "rgba(255,255,255,0.75)", dark: "rgba(0,0,0,0.42)" },
  hero: {
    light: {
      gradient: [{ color: "#ffffff", location: 0 }, { color: "#dedede", location: 1 }],
      startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0.6 },
    },
    dark: {
      gradient: [{ color: "#1c1c1c", location: 0 }, { color: "#3b3b3b", location: 1 }],
      startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0.6 },
    },
  },
} as const

// 顶栏在滚动到顶时也要显示页面底色；底栏背板由外层导航栈单独隐藏。
function navigationStyle(style: typeof BRANCH.paper | "systemGroupedBackground" | "systemBackground") {
  return {
    toolbarBackground: { style, bars: ["navigationBar" as const] },
    toolbarBackgroundVisibility: { visibility: "visible" as const, bars: ["navigationBar" as const] },
    toolbarColorScheme: { colorScheme: null, bars: ["navigationBar" as const] },
  }
}

export const groupedNavigation = navigationStyle("systemGroupedBackground")
export const documentNavigation = navigationStyle("systemBackground")
export const paperNavigation = navigationStyle(BRANCH.paper)
export const floatingTabStyle = {
  toolbarBackgroundVisibility: { visibility: "hidden" as const, bars: ["tabBar" as const] },
  toolbarColorScheme: { colorScheme: null, bars: ["tabBar" as const] },
}

export const rootListStyle = {
  ...paperNavigation,
  tint: BRANCH.accent,
  scrollContentBackground: "hidden" as const,
  scrollClipDisabled: true,
}

function overlay(light: number, dark: number): AdaptiveColor {
  return { light: `rgba(0, 0, 0, ${light})`, dark: `rgba(255, 255, 255, ${dark})` }
}

// 保留各状态独立的语义入口，避免页面根据明暗外观自行拼色。
export const SOFT_BG = {
  blue: overlay(0.065, 0.10),
  green: overlay(0.08, 0.13),
  orange: overlay(0.07, 0.12),
  amber: overlay(0.09, 0.12),
  red: overlay(0.11, 0.16),
  purple: overlay(0.075, 0.11),
  teal: overlay(0.06, 0.09),
  gray: overlay(0.07, 0.12),
  tile: overlay(0.045, 0.08),
  pillIdle: overlay(0.055, 0.10),
  codeChip: overlay(0.065, 0.13),
}

export const CARD_BORDER = {
  subtle: overlay(0.10, 0.12),
  pillIdle: overlay(0.16, 0.18),
  pillStar: overlay(0.48, 0.62),
}

export const ACTIVE_BORDER = {
  blue: ink,
  orange: ink,
  green: ink,
  purple: ink,
}

/** 语言名称仍按原文显示，色点和统计条用稳定的灰阶区分。 */
const languageShades: Record<string, string> = {
  typescript: "#585858", javascript: "#ababab", swift: "#808080", python: "#686868",
  go: "#989898", rust: "#747474", java: "#636363", kotlin: "#a3a3a3", shell: "#999999",
  html: "#606060", css: "#939393", markdown: "#6e6e6e", vue: "#888888", ruby: "#505050",
}
export function languageColor(language?: string | null): string {
  return languageShades[language?.trim().toLowerCase() || ""] || "#828282"
}

export { formatCompactCount } from "../utils/format"

/** 标签只改变本地呈现，不写回 GitHub 的原始颜色。 */
export function githubLabelPalette(hex?: string | null) {
  const value = hex?.trim().replace(/^#/, "") || ""
  const rgb = /^[0-9a-f]{6}$/i.test(value) ? parseInt(value, 16) : 0x808080
  const luma = (0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255)) / 255
  return {
    bg: overlay(0.14 - luma * 0.1, 0.08 + luma * 0.1),
    border: CARD_BORDER.pillIdle,
    fg: ink,
  }
}
