/**
 * widget.tsx - scriptgit v2.56 桌面与锁屏小组件入口
 *
 * 合并本地仓库、关注仓库、置顶星标仓库与未读通知；在配置 Token 时尝试 4 秒短超时静默刷新，
 * 失败或离线无缝回退本地缓存，随后按当前 Widget.family 渲染对应尺寸的精致视图。
 */

import { Widget } from "scripting"
import { renderWidgetView } from "./components/WidgetViews"
import { loadWidgetSnapshot, type WidgetSnapshot } from "./utils/widgetData"

const FALLBACK_SNAPSHOT: WidgetSnapshot = {
  total: 0,
  pinnedCount: 0,
  publicCount: 0,
  privateCount: 0,
  starredCount: 0,
  unreadCount: 0,
  hasMoreUnread: false,
  displayRepos: [],
  updatedAt: 0,
  syncedLive: false,
  hasToken: false,
}

async function run() {
  let snapshot = FALLBACK_SNAPSHOT
  try {
    snapshot = await loadWidgetSnapshot({ allowNetwork: true })
  } catch {
    // 兜底空态，确保小组件永不崩溃白屏
  }
  const view = renderWidgetView(snapshot, Widget.family)
  Widget.present(view, {
    reloadPolicy: { policy: "after", date: new Date(Date.now() + 20 * 60 * 1000) },
  })
}

void run()
