/**
 * components/ForkIcon.tsx - GitHub 风格 Fork 矢量图标（Octicon repo-forked）
 *
 * 按颜色组合缓存不可变 SVG 对象引用，避免 SwiftUI 每次列表重绘重复光栅化 SVG 位图。
 */

import { SVG } from "scripting"

const FORK_PATH =
  "M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"

function buildForkSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 16 16"><path fill="${color}" fill-rule="evenodd" d="${FORK_PATH}"/></svg>`
}

const SVG_CACHE = new Map<string, { light: string; dark: string }>()

function getCachedForkCode(light: string, dark: string): { light: string; dark: string } {
  const key = `${light}|${dark}`
  let hit = SVG_CACHE.get(key)
  if (!hit) {
    hit = { light: buildForkSvg(light), dark: buildForkSvg(dark) }
    SVG_CACHE.set(key, hit)
  }
  return hit
}

const DEFAULT_FORK_CODE = getCachedForkCode("#59636e", "#9198a1")

export function ForkIcon({
  size = 12,
  lightColor,
  darkColor,
}: {
  size?: number
  lightColor?: string
  darkColor?: string
}) {
  const code =
    lightColor || darkColor
      ? getCachedForkCode(lightColor || "#59636e", darkColor || "#9198a1")
      : DEFAULT_FORK_CODE

  return <SVG code={code} resizable frame={{ width: size, height: size }} />
}
