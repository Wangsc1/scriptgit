/**
 * constants/theme.ts - 统一柔和色板、边框与 GitHub 官方语言配色
 *
 * 所有自定义底色与描边均提供 { light, dark } 动态值，自动适配 iOS 浅色与深色外观。
 */

export interface AdaptiveColor {
  light: string
  dark: string
}

/** 枝序：同一套动态样式用于 App 与桌面小组件。 */
export const BRANCH = {
  paper: { light: "#f5f7f6", dark: "#0e1312" },
  surface: { light: "#ffffff", dark: "#19201e" },
  ink: { light: "#15221e", dark: "#f3f8f6" },
  muted: { light: "#66756f", dark: "#a0afa9" },
  line: { light: "#e4e9e6", dark: "#2c3632" },
  accent: { light: "#007955", dark: "#71e6b2" },
  wash: { light: "#dbf6e8", dark: "#174335" },
  gold: { light: "#996006", dark: "#f3bf62" },
  purple: { light: "#7659d8", dark: "#b99afe" },
  blue: { light: "#2875d5", dark: "#7db9ff" },
  red: { light: "#bf363b", dark: "#ff8984" },
  heroInk: { light: "#053f31", dark: "#effff4" },
  heroMuted: { light: "#135942", dark: "#b2f3d9" },
  glass: { light: "rgba(255,255,255,0.54)", dark: "rgba(7,31,25,0.38)" },
  hero: {
    light: {
      gradient: [{ color: "#d7f6eb", location: 0 }, { color: "#cdf7c0", location: 1 }],
      startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0.6 },
    },
    dark: {
      gradient: [{ color: "#113e35", location: 0 }, { color: "#245539", location: 1 }],
      startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0.6 },
    },
  },
} as const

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

export { formatCompactCount } from "../utils/format"

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h * 60, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ]
}

function toHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
      .join("")
  )
}

/**
 * 将 GitHub 标签的 6 位 HEX 色值转换为自动适配浅/深色模式的 GitHub 风格胶囊配色。
 * 浅色模式压低文字亮度保证白底高对比；深色模式提升文字亮度保证黑底透亮清晰。
 */
export function githubLabelPalette(hex?: string | null): {
  bg: AdaptiveColor
  border: AdaptiveColor
  fg: AdaptiveColor
} {
  const cleaned = String(hex || "").trim().replace(/^#/, "")
  const valid = /^[0-9a-fA-F]{6}$/.test(cleaned) ? cleaned : "6e7781"
  const r = parseInt(valid.slice(0, 2), 16)
  const g = parseInt(valid.slice(2, 4), 16)
  const b = parseInt(valid.slice(4, 6), 16)
  const [h, s, l] = rgbToHsl(r, g, b)

  const lightFgRgb = hslToRgb(h, Math.min(1, s > 0.08 ? Math.max(s, 0.52) : s), Math.min(l, 0.34))
  const darkFgRgb = hslToRgb(h, Math.min(1, s > 0.08 ? Math.max(s, 0.62) : s), Math.max(l, 0.74))
  const darkTintRgb = hslToRgb(h, Math.min(1, s > 0.08 ? Math.max(s, 0.55) : s), Math.max(l, 0.55))

  return {
    bg: {
      light: `rgba(${r}, ${g}, ${b}, 0.14)`,
      dark: `rgba(${darkTintRgb[0]}, ${darkTintRgb[1]}, ${darkTintRgb[2]}, 0.20)`,
    },
    border: {
      light: `rgba(${r}, ${g}, ${b}, 0.38)`,
      dark: `rgba(${darkTintRgb[0]}, ${darkTintRgb[1]}, ${darkTintRgb[2]}, 0.46)`,
    },
    fg: {
      light: toHex(lightFgRgb[0], lightFgRgb[1], lightFgRgb[2]),
      dark: toHex(darkFgRgb[0], darkFgRgb[1], darkFgRgb[2]),
    },
  }
}
