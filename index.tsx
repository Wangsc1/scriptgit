/**
 * index.tsx - scriptgit v2.6 入口
 *
 * 纯远端 GitHub 客户端：底部四标签原生液态玻璃 TabView（仓库 / Gist / 消息 / 设置）。
 */

import {
  Script,
  Navigation,
  NavigationStack,
  TabView,
  Tab,
  useObservable,
} from "scripting"
import { RepoListPage } from "./pages/RepoListPage"
import { GistsPage } from "./pages/GistsPage"
import { NotificationsPage } from "./pages/NotificationsPage"
import { SettingsPage } from "./pages/SettingsPage"

function View() {
  const selection = useObservable(0)

  return (
    <TabView selection={selection}>
      <Tab title="仓库" systemImage="folder.fill" value={0}>
        <NavigationStack>
          <RepoListPage />
        </NavigationStack>
      </Tab>
      <Tab title="Gist" systemImage="doc.plaintext.fill" value={1}>
        <NavigationStack>
          <GistsPage />
        </NavigationStack>
      </Tab>
      <Tab title="消息" systemImage="tray.fill" value={2}>
        <NavigationStack>
          <NotificationsPage />
        </NavigationStack>
      </Tab>
      <Tab title="设置" systemImage="gearshape.fill" value={3}>
        <NavigationStack>
          <SettingsPage />
        </NavigationStack>
      </Tab>
    </TabView>
  )
}

async function run() {
  await Navigation.present({ element: <View />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}

run()
