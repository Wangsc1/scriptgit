/**
 * constants/theme.ts - 统一柔和色板、边框与 GitHub 官方语言配色
 *
 * 所有自定义底色与描边均提供 { light, dark } 动态值，自动适配 iOS 浅色与深色外观。
 */

export interface AdaptiveColor {
  light: string
  dark: string
}

/** 图标与徽章柔和底色 */
export const SOFT_BG = {
  blue: { light: "rgba(0, 122, 255, 0.12)", dark: "rgba(10, 132, 255, 0.22)" },
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
  amber: { light: "rgba(181, 129, 0, 0.13)", dark: "rgba(255, 214, 10, 0.20)" },
  red: { light: "rgba(255, 59, 48, 0.12)", dark: "rgba(255, 69, 58, 0.22)" },
  purple: { light: "rgba(175, 82, 222, 0.12)", dark: "rgba(191, 90, 242, 0.22)" },
  teal: { light: "rgba(48, 176, 199, 0.13)", dark: "rgba(64, 200, 224, 0.22)" },
  gray: { light: "rgba(142, 142, 147, 0.12)", dark: "rgba(142, 142, 147, 0.22)" },
  tile: { light: "rgba(118, 118, 128, 0.075)", dark: "rgba(118, 118, 128, 0.17)" },
  pillIdle: { light: "rgba(118, 118, 128, 0.095)", dark: "rgba(118, 118, 128, 0.22)" },
  codeChip: { light: "rgba(118, 118, 128, 0.11)", dark: "rgba(142, 142, 147, 0.24)" },
} as const

/** 卡片、按钮与选中态边框 */
export const CARD_BORDER = {
  subtle: { light: "rgba(60, 60, 67, 0.10)", dark: "rgba(235, 235, 245, 0.12)" },
  pillIdle: { light: "rgba(60, 60, 67, 0.16)", dark: "rgba(235, 235, 245, 0.18)" },
  pillStar: { light: "rgba(255, 149, 0, 0.50)", dark: "rgba(255, 159, 10, 0.60)" },
} as const

export const ACTIVE_BORDER = {
  blue: { light: "rgba(0, 122, 255, 0.55)", dark: "rgba(10, 132, 255, 0.68)" },
  orange: { light: "rgba(255, 149, 0, 0.55)", dark: "rgba(255, 159, 10, 0.68)" },
  green: { light: "rgba(52, 199, 89, 0.55)", dark: "rgba(48, 209, 88, 0.68)" },
  purple: { light: "rgba(175, 82, 222, 0.55)", dark: "rgba(191, 90, 242, 0.68)" },
} as const

/** GitHub Linguist 经典语言配色表 */
const LANGUAGE_COLORS: Record<string, string> = {
  typescript: "#3178c6",
  javascript: "#f1e05a",
  swift: "#f05138",
  python: "#3572a5",
  go: "#00add8",
  rust: "#dea584",
  java: "#b07219",
  kotlin: "#a97bff",
  dart: "#00b4ab",
  c: "#555555",
  "c++": "#f34b7d",
  "c#": "#178600",
  "objective-c": "#438eff",
  "objective-c++": "#6866fb",
  ruby: "#701516",
  php: "#4f5d95",
  shell: "#89e051",
  bash: "#89e051",
  zsh: "#89e051",
  powershell: "#012456",
  html: "#e34c26",
  css: "#563d7c",
  scss: "#c6538c",
  less: "#1d365d",
  vue: "#41b883",
  svelte: "#ff3e00",
  astro: "#ff5a03",
  markdown: "#083fa1",
  json: "#292929",
  yaml: "#cb171e",
  toml: "#9c4221",
  dockerfile: "#384d54",
  sql: "#e38c00",
  lua: "#000080",
  zig: "#ec915c",
  elixir: "#6e4a7e",
  scala: "#c22d40",
  haskell: "#5e5086",
  r: "#198ce7",
  julia: "#a270ba",
  nix: "#7e7eff",
  makefile: "#427819",
  cmake: "#da3434",
  graphql: "#e10098",
  solidity: "#aa6746",
  tex: "#3d6117",
}

/** 返回编程语言对应的 GitHub 标志色，未知语言返回柔和中性灰 */
export function languageColor(language?: string | null): string {
  if (!language) return "#8e8e93"
  return LANGUAGE_COLORS[language.trim().toLowerCase()] || "#8e8e93"
}

/** 紧凑计数格式化（例如 1864 -> 1.9k，1200000 -> 1.2M） */
export function formatCompactCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`
  return String(Math.floor(n))
}
