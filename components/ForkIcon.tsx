/**
 * components/ForkIcon.tsx - GitHub 风格 Fork 矢量图标（Octicon repo-forked）
 *
 * 使用 Scripting 原生 <SVG> 按浅色/深色模式分别着色，替代系统音叉图标。
 */

import { SVG } from "scripting"

const FORK_PATH =
  "M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"

function buildForkSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 16 16"><path fill="${color}" fill-rule="evenodd" d="${FORK_PATH}"/></svg>`
}

const DEFAULT_FORK_CODE = {
  light: buildForkSvg("#59636e"),
  dark: buildForkSvg("#9198a1"),
}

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
      ? {
          light: buildForkSvg(lightColor || "#59636e"),
          dark: buildForkSvg(darkColor || "#9198a1"),
        }
      : DEFAULT_FORK_CODE

  return <SVG code={code} resizable frame={{ width: size, height: size }} />
}
