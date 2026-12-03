/**
 * components/GitHubMarkIcon.tsx - GitHub 官方 Octocat 矢量品牌图标（Octicon mark-github）
 *
 * 与 ForkIcon 保持一致，按颜色组合缓存不可变 SVG 对象引用，避免 SwiftUI 列表重绘重复光栅化。
 */

import { SVG } from "scripting"

const GITHUB_MARK_PATH =
  "M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943"

function buildMarkSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 24 24"><path fill="${color}" fill-rule="evenodd" d="${GITHUB_MARK_PATH}"/></svg>`
}

const SVG_CACHE = new Map<string, { light: string; dark: string }>()

function getCachedMarkCode(light: string, dark: string): { light: string; dark: string } {
  const key = `${light}|${dark}`
  let hit = SVG_CACHE.get(key)
  if (!hit) {
    hit = { light: buildMarkSvg(light), dark: buildMarkSvg(dark) }
    SVG_CACHE.set(key, hit)
  }
  return hit
}

const WHITE_MARK_CODE = getCachedMarkCode("#ffffff", "#ffffff")

export function GitHubMarkIcon({
  size = 24,
  lightColor,
  darkColor,
}: {
  size?: number
  lightColor?: string
  darkColor?: string
}) {
  const code =
    lightColor || darkColor
      ? getCachedMarkCode(lightColor ?? "#ffffff", darkColor ?? lightColor ?? "#ffffff")
      : WHITE_MARK_CODE
  return <SVG code={code} resizable frame={{ width: size, height: size }} />
}
