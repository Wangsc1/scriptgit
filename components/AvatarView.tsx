/**
 * components/AvatarView.tsx - GitHub 用户圆形头像
 *
 * 有头像 URL 时加载网络图片并裁剪为圆形；
 * 无 URL 或图片加载中回退为灰色人像图标。
 */

import { Image } from "scripting"
import { COLOR_GRAY } from "../constants/colors"

/** 将 GitHub 全尺寸头像 URL 规范为适配小头像的 3x 缩略图，大幅降低列表滚动解码内存与卡顿 */
function thumbnailAvatarUrl(url: string, size: number): string {
  const px = Math.min(128, Math.max(48, Math.ceil(size * 3)))
  if (/^https:\/\/avatars\.githubusercontent\.com\//i.test(url)) {
    if (/[?&](?:s|size)=\d+/i.test(url)) return url
    return url + (url.includes("?") ? "&" : "?") + `s=${px}`
  }
  if (/^https:\/\/github\.com\/[^/?#]+\.png$/i.test(url)) {
    return `${url}?size=${px}`
  }
  return url
}

export function AvatarView({
  url,
  size = 20,
}: {
  url?: string | null
  size?: number
}) {
  const fallback = (
    <Image
      systemName="person.crop.circle.fill"
      font={size}
      foregroundStyle={COLOR_GRAY}
    />
  )
  if (!url) return fallback
  return (
    <Image
      imageUrl={thumbnailAvatarUrl(url, size)}
      resizable={true}
      frame={{ width: size, height: size }}
      clipShape="circle"
      placeholder={fallback}
    />
  )
}
