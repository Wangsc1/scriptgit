/**
 * intent.tsx - iOS 分享菜单（Share Sheet）与快捷指令直达入口（v2.25）
 *
 * 在 Safari、Telegram 等 App 中分享任意 GitHub 链接（仓库 / Issue / PR / Commit / Releases / Actions / Gist / 用户主页 / Topic）
 * 到 Scripting -> scriptgit，即可直接打开对应的原生页面。
 */

import {
  Button,
  HStack,
  Image,
  Intent,
  List,
  Navigation,
  NavigationStack,
  Script,
  Section,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
} from "scripting"
import { parseGitHubShareInput, type GitHubRouteTarget } from "./utils/githubUrlRouter"
import { RepoDetailPage } from "./pages/RepoDetailPage"
import { GitHubItemDetailPage } from "./pages/GitHubItemDetailPage"
import { GitHubWorkPage } from "./pages/GitHubWorkPage"
import { CommitDetailPage } from "./pages/CommitDetailPage"
import { ReleasesPage } from "./pages/ReleasesPage"
import { ActionsPage } from "./pages/ActionsPage"
import { DiscussionsPage } from "./pages/DiscussionsPage"
import { BranchesTagsPage } from "./pages/BranchesTagsPage"
import { GistDetailPage } from "./pages/GistDetailPage"
import { MemberProfilePage, TopicSearchReposPage } from "./pages/RepoMorePages"
import { GitHubSearchPage } from "./pages/GitHubSearchPage"
import { COLOR_ACCENT, COLOR_LABEL, COLOR_SECONDARY_LABEL } from "./constants/colors"

function readIncomingShareString(): string {
  try {
    if (typeof Intent !== "undefined") {
      const url0 = Intent.urlsParameter?.[0]
      if (typeof url0 === "string" && url0.trim()) return url0.trim()
      const text0 = Intent.textsParameter?.[0]
      if (typeof text0 === "string" && text0.trim()) return text0.trim()
      const sp = Intent.shortcutParameter
      if (sp && typeof sp.value === "string" && sp.value.trim()) return sp.value.trim()
    }
  } catch {
    // 忽略宿主不可用异常
  }
  return ""
}

function ShareUnsupportedView({ raw }: { raw: string }) {
  const dismiss = Navigation.useDismiss()
  return (
    <List
      navigationTitle="scriptgit"
      navigationBarTitleDisplayMode="inline"
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button action={dismiss}>
              <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
            </Button>
          </ToolbarItem>
        </Toolbar>
      }
    >
      <Section>
        <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
          <HStack alignment="center" spacing={8}>
            <Image systemName="link.badge.plus" font={18} foregroundStyle={COLOR_ACCENT} />
            <Text font={16} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
              未识别为 GitHub 链接
            </Text>
          </HStack>
          <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
            {raw ? `收到内容：${raw}` : "未收到 URL 或文本，支持分享 GitHub 仓库、Issue、PR、Commit、Releases、Gist 或用户主页链接。"}
          </Text>
        </VStack>
      </Section>
    </List>
  )
}

function IntentTargetView({ target, raw }: { target: GitHubRouteTarget | null; raw: string }) {
  const dismiss = Navigation.useDismiss()
  const renderRepoDestination = (repo: any) => (
    <RepoDetailPage key={repo.fullName} fullName={repo.fullName} initialRepo={repo} />
  )

  if (!target) {
    const isUrl = /^(?:https?:\/\/|[a-z][a-z0-9+.-]*:\/\/)/i.test(raw)
    if (!raw || isUrl) {
      return <ShareUnsupportedView raw={raw} />
    }
    return <GitHubSearchPage initialQuery={raw} onClose={dismiss} />
  }

  switch (target.kind) {
    case "repo":
      return <RepoDetailPage fullName={target.fullName} onClose={dismiss} />
    case "issue_or_pr":
      return <GitHubItemDetailPage fullName={target.fullName} number={target.number} onClose={dismiss} />
    case "issues_new":
      return (
        <GitHubWorkPage
          fullName={target.fullName}
          initialKind={0}
          initialCreateIssue={{
            template: target.template,
            title: target.title,
            body: target.body,
            labels: target.labels,
          }}
          onClose={dismiss}
        />
      )
    case "issues_list":
      return <GitHubWorkPage fullName={target.fullName} initialKind={0} onClose={dismiss} />
    case "pulls_list":
      return <GitHubWorkPage fullName={target.fullName} initialKind={1} onClose={dismiss} />
    case "commit":
      return <CommitDetailPage fullName={target.fullName} sha={target.sha} onClose={dismiss} />
    case "releases":
      return <ReleasesPage fullName={target.fullName} onClose={dismiss} />
    case "actions":
      return <ActionsPage fullName={target.fullName} onClose={dismiss} />
    case "discussions":
      return <DiscussionsPage fullName={target.fullName} initialNumber={target.number} onClose={dismiss} />
    case "branches_tags":
      return <BranchesTagsPage fullName={target.fullName} initialTab={target.tab} onClose={dismiss} />
    case "gist":
      return <GistDetailPage gistId={target.gistId} onClose={dismiss} />
    case "profile":
      return (
        <MemberProfilePage
          login={target.login}
          renderRepoDestination={renderRepoDestination}
          onClose={dismiss}
        />
      )
    case "topic":
      return (
        <TopicSearchReposPage
          topic={target.topic}
          renderRepoDestination={renderRepoDestination}
          onClose={dismiss}
        />
      )
  }
}

async function runIntent() {
  const raw = readIncomingShareString()
  const target = parseGitHubShareInput(raw)
  await Navigation.present({
    element: (
      <NavigationStack>
        <IntentTargetView target={target} raw={raw} />
      </NavigationStack>
    ),
    modalPresentationStyle: "fullScreen",
  })
  Script.exit()
}

void runIntent()
