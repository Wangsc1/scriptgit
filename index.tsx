/**
 * index.tsx - scriptgit 入口
 *
 * 纯远端 GitHub 客户端：底部四标签原生液态玻璃 TabView（仓库 / Gist / 消息 / 设置）。
 * - 启动时自动后台并行预加载仓库、Gist、消息通知及常用详情快照，切换页面秒开不等待；
 * - 实时订阅未读消息计数，有未读消息时在「消息」Tab 右上角显示红点提示，全部已读或退出登录后自动消失。
 */

import {
  Label,
  Script,
  Navigation,
  NavigationStack,
  TabView,
  useEffect,
  useState,
} from "scripting"
import { RepoListPage } from "./pages/RepoListPage"
import { GistsPage } from "./pages/GistsPage"
import { NotificationsPage } from "./pages/NotificationsPage"
import { SettingsPage } from "./pages/SettingsPage"
import { hasToken } from "./services/authStore"
import {
  getCachedUnreadNotificationCount,
  subscribeNotificationsCache,
} from "./services/remoteStore"
import {
  startAppPreload,
  subscribeCacheReset,
  subscribePreload,
} from "./services/preloader"

function View() {
  const [tabIndex, setTabIndex] = useState(0)
  const [unreadCount, setUnreadCount] = useState<number>(() =>
    hasToken() ? getCachedUnreadNotificationCount() : 0
  )

  useEffect(() => {
    const syncUnread = (nextCount?: number) => {
      if (!hasToken()) {
        setUnreadCount(0)
        return
      }
      setUnreadCount(
        typeof nextCount === "number" ? nextCount : getCachedUnreadNotificationCount()
      )
    }
    const unsubStore = subscribeNotificationsCache((count) => syncUnread(count))
    const unsubPreload = subscribePreload("notifications", () => syncUnread())
    const unsubReset = subscribeCacheReset(() => setUnreadCount(0))
    syncUnread()
    void startAppPreload()
    return () => {
      unsubStore()
      unsubPreload()
      unsubReset()
    }
  }, [])

  return (
    <TabView tabIndex={tabIndex} onTabIndexChanged={setTabIndex}>
      <NavigationStack
        tag={0}
        tabItem={<Label title="仓库" systemImage="folder.fill" />}
      >
        <RepoListPage />
      </NavigationStack>
      <NavigationStack
        tag={1}
        tabItem={<Label title="Gist" systemImage="doc.plaintext.fill" />}
      >
        <GistsPage />
      </NavigationStack>
      <NavigationStack
        tag={2}
        tabItem={<Label title="消息" systemImage="tray.fill" />}
        badge={unreadCount > 0 ? "\u00A0" : undefined}
      >
        <NotificationsPage />
      </NavigationStack>
      <NavigationStack
        tag={3}
        tabItem={<Label title="设置" systemImage="gearshape.fill" />}
      >
        <SettingsPage />
      </NavigationStack>
    </TabView>
  )
}

async function run() {
  await Navigation.present({ element: <View />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}

run()
