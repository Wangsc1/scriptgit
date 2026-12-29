/**
 * index.tsx - scriptgit 入口
 *
 * 纯远端 GitHub 客户端：底部四标签原生液态玻璃 TabView（仓库 / Gist / 消息 / 设置）。
 * - 启动时自动后台并行预加载仓库、Gist、消息通知及常用详情快照，切换页面秒开不等待；
 * - 实时订阅未读消息计数，有未读消息时在「消息」Tab 图标右上角渲染 7.5pt 黑白未读点，全部已读或退出登录后自动恢复原图标。
 */

import {
  Circle,
  HStack,
  Image,
  ImageRenderer,
  Label,
  Navigation,
  NavigationStack,
  Script,
  Spacer,
  TabView,
  Text,
  VStack,
  ZStack,
  useEffect,
  useState,
} from "scripting"
import { ListBackdrop } from "./components/ListBackdrop"
import { BRANCH, floatingTabStyle } from "./constants/theme"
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

interface UnreadTabIcons {
  lightIdle: UIImage
  lightActive: UIImage
  darkIdle: UIImage
  darkActive: UIImage
}

let cachedUnreadTabIcons: UnreadTabIcons | null = null
let unreadTabIconsPromise: Promise<UnreadTabIcons | null> | null = null

async function renderInboxDotIcon(iconColor: string, dotColor: string): Promise<UIImage | null> {
  if (typeof ImageRenderer === "undefined" || typeof ImageRenderer.toUIImage !== "function") {
    return null
  }
  const img = await ImageRenderer.toUIImage(
    <ZStack alignment="center" frame={{ width: 34, height: 26 }}>
      <Image
        systemName="tray.fill"
        font={21}
        foregroundStyle={iconColor as any}
      />
      <VStack spacing={0} frame={{ width: 34, height: 26 }}>
        <HStack spacing={0}>
          <Spacer minLength={0} />
          <Circle fill={dotColor as any} frame={{ width: 7.5, height: 7.5 }} />
        </HStack>
        <Spacer minLength={0} />
      </VStack>
    </ZStack>,
    { opaque: false }
  )
  if (!img) return null
  return typeof img.withRenderingMode === "function"
    ? (img.withRenderingMode("alwaysOriginal") ?? img)
    : img
}

function getOrCreateUnreadTabIcons(): Promise<UnreadTabIcons | null> {
  if (cachedUnreadTabIcons) return Promise.resolve(cachedUnreadTabIcons)
  if (unreadTabIconsPromise) return unreadTabIconsPromise
  unreadTabIconsPromise = Promise.all([
    renderInboxDotIcon(BRANCH.muted.light, BRANCH.accent.light),
    renderInboxDotIcon(BRANCH.accent.light, BRANCH.accent.light),
    renderInboxDotIcon(BRANCH.muted.dark, BRANCH.accent.dark),
    renderInboxDotIcon(BRANCH.accent.dark, BRANCH.accent.dark),
  ])
    .then(([lightIdle, lightActive, darkIdle, darkActive]) => {
      if (!lightIdle || !lightActive || !darkIdle || !darkActive) {
        unreadTabIconsPromise = null
        return null
      }
      cachedUnreadTabIcons = { lightIdle, lightActive, darkIdle, darkActive }
      return cachedUnreadTabIcons
    })
    .catch(() => {
      unreadTabIconsPromise = null
      return null
    })
  return unreadTabIconsPromise
}

export function View() {
  const [tabIndex, setTabIndex] = useState(0)
  const [visited, setVisited] = useState<number[]>([0])
  const [unreadCount, setUnreadCount] = useState(0)
  const [unreadTabIcons, setUnreadTabIcons] = useState<UnreadTabIcons | null>(
    () => cachedUnreadTabIcons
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
    const timer = setTimeout(() => syncUnread(), 120)
    void startAppPreload(false, true, { homeLoadsRepos: true })
    return () => {
      clearTimeout(timer)
      unsubStore()
      unsubPreload()
      unsubReset()
    }
  }, [])

  useEffect(() => {
    if (unreadCount <= 0 || unreadTabIcons) return
    let active = true
    void getOrCreateUnreadTabIcons().then((icons) => {
      if (active && icons) setUnreadTabIcons(icons)
    })
    return () => {
      active = false
    }
  }, [unreadCount > 0, unreadTabIcons])

  function selectTab(next: number) {
    setVisited((prev) => prev.includes(next) ? prev : [...prev, next])
    setTabIndex(next)
  }

  return (
    <TabView
      tint={BRANCH.accent}
      background={<ListBackdrop behindKeyboard={tabIndex === 0} />}
      {...floatingTabStyle}
      tabIndex={tabIndex}
      onTabIndexChanged={selectTab}
    >
      <NavigationStack
        background={<ListBackdrop behindKeyboard />}
        {...floatingTabStyle}
        tag={0}
        tabItem={<Label title="仓库" systemImage="book.closed" />}
      >
        <RepoListPage />
      </NavigationStack>
      <NavigationStack
        background={<ListBackdrop />}
        {...floatingTabStyle}
        tag={1}
        tabItem={<Label title="Gist" systemImage="doc.text" />}
      >
        {visited.includes(1) ? <GistsPage /> : <Text />}
      </NavigationStack>
      <NavigationStack
        background={<ListBackdrop />}
        {...floatingTabStyle}
        tag={2}
        tabItem={
          unreadCount > 0 && unreadTabIcons ? (
            <VStack>
              <Image
                image={
                  tabIndex === 2
                    ? { light: unreadTabIcons.lightActive, dark: unreadTabIcons.darkActive }
                    : { light: unreadTabIcons.lightIdle, dark: unreadTabIcons.darkIdle }
                }
                renderingMode="original"
              />
              <Text>消息</Text>
            </VStack>
          ) : (
            <Label title="消息" systemImage="tray.fill" />
          )
        }
      >
        {visited.includes(2) ? <NotificationsPage /> : <Text />}
      </NavigationStack>
      <NavigationStack
        background={<ListBackdrop />}
        {...floatingTabStyle}
        tag={3}
        tabItem={<Label title="设置" systemImage="gearshape.fill" />}
      >
        {visited.includes(3) ? <SettingsPage /> : <Text />}
      </NavigationStack>
    </TabView>
  )
}

async function run() {
  await Navigation.present({ element: <View />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}

run()
