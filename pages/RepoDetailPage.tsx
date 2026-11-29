/**
 * pages/RepoDetailPage.tsx - 类 GitHub 官方 App 仓库首页（v2.0 纯远端版）
 *
 * 顶部仓库信息卡 + 分支切换 + 7 大远端功能入口（代码/提交/分支与对比/Issues/PR/Actions/Releases）
 * + 首页下方直接渲染 README.md 预览。
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  NavigationLink,
  Picker,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { GitHubRepo } from "../types/git"
import {
  deleteRepo,
  getRepo,
  getRepoReadme,
  listRepoBranchDetails,
  updateRepoSettings,
} from "../api/githubApi"
import type { GitHubBranch } from "../types/github"
import { isRepoPinned, togglePinnedRepo } from "../services/remoteStore"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubFilesPage } from "./GitHubFilesPage"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { RemoteBranchesPage } from "./RemoteBranchesPage"
import { GitHubWorkPage } from "./GitHubWorkPage"
import { ActionsPage } from "./ActionsPage"
import { ReleasesPage } from "./ReleasesPage"
import { relativeTime } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const BADGE_BG = {
  blue: { light: "rgba(0, 122, 255, 0.12)", dark: "rgba(10, 132, 255, 0.22)" },
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  purple: { light: "rgba(175, 82, 222, 0.12)", dark: "rgba(191, 90, 242, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
  red: { light: "rgba(255, 59, 48, 0.12)", dark: "rgba(255, 69, 58, 0.22)" },
  gray: { light: "rgba(142, 142, 147, 0.12)", dark: "rgba(142, 142, 147, 0.22)" },
} as const

function NavItemRow({
  icon,
  title,
  trailing,
  fgColor,
  bgColor,
}: {
  icon: string
  title: string
  trailing?: string
  fgColor: string
  bgColor: { light: string; dark: string }
}) {
  return (
    <HStack alignment="center" spacing={11} padding={{ vertical: 2 }}>
      <ZStack
        alignment="center"
        frame={{ width: 30, height: 30 }}
        background={<RoundedRectangle cornerRadius={8} fill={bgColor} />}
        fixedSize
      >
        <Image systemName={icon} font={14} fontWeight="semibold" foregroundStyle={fgColor as any} />
      </ZStack>
      <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL}>
        {title}
      </Text>
      <Spacer />
      {trailing ? (
        <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
          {trailing}
        </Text>
      ) : null}
    </HStack>
  )
}

function MetaPill({
  text,
  fgColor,
  bgColor,
}: {
  text: string
  fgColor: string
  bgColor: { light: string; dark: string }
}) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      <Text
        font={11}
        fontWeight="medium"
        foregroundStyle={fgColor as any}
        lineLimit={1}
        padding={{ horizontal: 8, vertical: 3 }}
      >
        {text}
      </Text>
    </ZStack>
  )
}

export function RepoDetailPage({
  fullName,
  initialRepo,
  onRepoUpdated,
  onRepoDeleted,
}: {
  fullName: string
  initialRepo?: GitHubRepo
  onRepoUpdated?: (repo: GitHubRepo) => void
  onRepoDeleted?: (fullName: string) => void
}) {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [repo, setRepo] = useState<GitHubRepo | null>(initialRepo ?? null)
  const [branches, setBranches] = useState<GitHubBranch[]>([])
  const [branch, setBranch] = useState<string>(initialRepo?.defaultBranch || "")
  const [readme, setReadme] = useState<{ path: string; content: string } | null>(null)
  const [loading, setLoading] = useState(!initialRepo)
  const [readmeLoading, setReadmeLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pinned, setPinned] = useState(() => isRepoPinned(fullName))
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null)
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)

  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    void loadAll()
    return () => {
      aliveRef.current = false
      loadSeqRef.current++
    }
  }, [fullName])

  async function loadAll(preferredBranch?: string) {
    const seq = ++loadSeqRef.current
    setError(null)
    setReadmeLoading(true)
    try {
      const [detailRes, branchesRes] = await Promise.allSettled([
        getRepo(fullName),
        listRepoBranchDetails(fullName),
      ])
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      let activeRepo = repo
      if (detailRes.status === "fulfilled") {
        activeRepo = detailRes.value
        setRepo(detailRes.value)
        onRepoUpdated?.(detailRes.value)
      } else if (!activeRepo) {
        throw detailRes.reason
      }

      const branchList = branchesRes.status === "fulfilled" ? branchesRes.value : []
      setBranches(branchList)
      const defaultName = activeRepo?.defaultBranch || branchList[0]?.name || ""
      const nextBranch =
        preferredBranch && branchList.some((b) => b.name === preferredBranch)
          ? preferredBranch
          : branch && branchList.some((b) => b.name === branch)
            ? branch
            : defaultName
      setBranch(nextBranch)
      setLoading(false)

      const rm = await getRepoReadme(fullName, nextBranch || undefined)
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      setReadme(rm ? { path: rm.path, content: rm.content } : null)
    } catch (e: any) {
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      setError(String(e?.message || e))
      setLoading(false)
    } finally {
      if (aliveRef.current && seq === loadSeqRef.current) setReadmeLoading(false)
    }
  }

  async function handleBranchChange(nextBranch: string) {
    if (!nextBranch || nextBranch === branch) return
    setBranch(nextBranch)
    setReadmeLoading(true)
    try {
      const rm = await getRepoReadme(fullName, nextBranch)
      if (aliveRef.current) setReadme(rm ? { path: rm.path, content: rm.content } : null)
    } catch {
      if (aliveRef.current) setReadme(null)
    } finally {
      if (aliveRef.current) setReadmeLoading(false)
    }
  }

  async function handleEditDescription() {
    if (!repo) return
    const next = await Dialog.prompt({
      title: "修改仓库简介",
      message: `编辑 ${repo.fullName} 的描述信息`,
      defaultValue: repo.description || "",
      confirmLabel: "保存",
      cancelLabel: "取消",
    })
    if (next == null) return
    setBusyMessage("正在保存简介…")
    try {
      const updated = await updateRepoSettings(repo.fullName, { description: next.trim() })
      if (!aliveRef.current) return
      setRepo(updated)
      onRepoUpdated?.(updated)
      showToast("简介已更新", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("更新失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleToggleVisibility() {
    if (!repo) return
    const targetPrivate = !repo.private
    const ok = await Dialog.confirm({
      title: targetPrivate ? "切换为私有仓库？" : "切换为公开仓库？",
      message: targetPrivate
        ? `将「${repo.fullName}」设为私有后，未授权用户将无法访问。`
        : `将「${repo.fullName}」设为公开后，任何人均可查看代码、提交和 Issue。`,
      confirmLabel: targetPrivate ? "设为私有" : "设为公开",
    })
    if (ok !== true) return
    setBusyMessage("正在修改可见性…")
    try {
      const updated = await updateRepoSettings(repo.fullName, { private: targetPrivate })
      if (!aliveRef.current) return
      setRepo(updated)
      onRepoUpdated?.(updated)
      showToast(`已设为${updated.private ? "私有" : "公开"}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("修改失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function confirmDeleteRepo() {
    setShowDeleteAlert(false)
    setBusyMessage(`正在删除 ${fullName}…`)
    try {
      await deleteRepo(fullName)
      if (!aliveRef.current) return
      onRepoDeleted?.(fullName)
      dismiss()
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  function handleTogglePin() {
    togglePinnedRepo(fullName)
    const nowPinned = isRepoPinned(fullName)
    setPinned(nowPinned)
    showToast(nowPinned ? "已置顶到首页" : "已取消置顶", "success")
  }

  const displayTitle = repo?.name || fullName.split("/")[1] || fullName
  const webUrl = repo?.htmlUrl || `https://github.com/${fullName}`

  return (
    <List
      navigationTitle={displayTitle}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => loadAll(branch)}
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> }
          : undefined
      }
      toast={
        toastState
          ? {
              isPresented: toastPresented,
              onChanged: handleToastChanged,
              content: toastContent(toastState.message, toastState.type),
              duration: toastState.duration,
              position: "top",
            }
          : undefined
      }
      fullScreenCover={
        previewImageUrl
          ? {
              isPresented: true,
              onChanged: (presented: boolean) => { if (!presented) setPreviewImageUrl(null) },
              content: <ImageViewer key={previewImageUrl} url={previewImageUrl} onClose={() => setPreviewImageUrl(null)} />,
            }
          : undefined
      }
      alert={{
        title: "永久删除 GitHub 仓库？",
        message: <Text>将不可逆地删除「{fullName}」及其全部分支、提交、Issues、PR 与 Releases。</Text>,
        isPresented: showDeleteAlert,
        onChanged: (presented: boolean) => { if (!presented) setShowDeleteAlert(false) },
        actions: (
          <>
            <Button title="取消" role="cancel" action={() => setShowDeleteAlert(false)} />
            <Button title="确认删除" role="destructive" action={() => void confirmDeleteRepo()} />
          </>
        ),
      }}
      toolbar={{
        topBarTrailing: (
          <Menu title="更多" systemImage="ellipsis.circle">
            <Button
              title={pinned ? "取消置顶" : "置顶仓库"}
              systemImage={pinned ? "pin.slash" : "pin"}
              action={handleTogglePin}
            />
            <Button
              title="修改仓库简介"
              systemImage="pencil"
              action={() => void handleEditDescription()}
              disabled={!repo}
            />
            <Button
              title={repo?.private ? "设为公开仓库" : "设为私有仓库"}
              systemImage={repo?.private ? "globe" : "lock"}
              action={() => void handleToggleVisibility()}
              disabled={!repo}
            />
            <Button
              title="复制 GitHub 链接"
              systemImage="link"
              action={async () => {
                await Pasteboard.setString(webUrl)
                showToast("已复制链接", "success")
              }}
            />
            <Button
              title="在浏览器中打开"
              systemImage="safari"
              action={() => {
                if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(webUrl)
                }
              }}
            />
            <Button
              title="删除仓库"
              systemImage="trash"
              role="destructive"
              action={() => setShowDeleteAlert(true)}
            />
          </Menu>
        ),
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section>
        <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
          <HStack alignment="center" spacing={10}>
            <AvatarView url={repo?.ownerAvatarUrl} size={32} />
            <VStack alignment="leading" spacing={2}>
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                {repo?.ownerLogin || fullName.split("/")[0]}
              </Text>
              <Text font={18} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                {displayTitle}
              </Text>
            </VStack>
            <Spacer />
            {repo ? (
              <MetaPill
                text={repo.private ? "私有" : "公开"}
                fgColor={repo.private ? COLOR_PURPLE : COLOR_GREEN}
                bgColor={repo.private ? BADGE_BG.purple : BADGE_BG.green}
              />
            ) : null}
          </HStack>

          {repo?.description ? (
            <Text font={14} foregroundStyle={COLOR_LABEL}>
              {repo.description}
            </Text>
          ) : null}

          <HStack alignment="center" spacing={12}>
            <HStack alignment="center" spacing={3}>
              <Image systemName="star.fill" font={11} foregroundStyle={COLOR_ORANGE} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {repo?.stargazersCount ?? 0}
              </Text>
            </HStack>
            <HStack alignment="center" spacing={3}>
              <Image systemName="tuningfork" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {repo?.forksCount ?? 0}
              </Text>
            </HStack>
            {repo?.language ? (
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {repo.language}
              </Text>
            ) : null}
            <Spacer />
            {repo?.pushedAt || repo?.updatedAt ? (
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                更新于 {relativeTime(repo.pushedAt || repo.updatedAt)}
              </Text>
            ) : null}
          </HStack>
        </VStack>

        {branches.length > 0 ? (
          <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
            <ZStack
              alignment="center"
              frame={{ width: 28, height: 28 }}
              background={<RoundedRectangle cornerRadius={7} fill={BADGE_BG.blue} />}
              fixedSize
            >
              <Image systemName="arrow.triangle.branch" font={13} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
            </ZStack>
            <Picker
              title="当前分支"
              value={branch}
              onChanged={(next: string) => void handleBranchChange(next)}
            >
              {branches.map((b) => (
                <Text key={b.name} tag={b.name}>
                  {b.name === repo?.defaultBranch ? `${b.name}（默认）` : b.name}
                </Text>
              ))}
            </Picker>
          </HStack>
        ) : loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>加载仓库信息…</Text>
          </HStack>
        ) : null}
      </Section>

      <Section header={<Text>远端管理</Text>}>
        <NavigationLink
          destination={<GitHubFilesPage fullName={fullName} initialBranch={branch || repo?.defaultBranch || ""} />}
        >
          <NavItemRow
            icon="chevron.left.forwardslash.chevron.right"
            title="代码与文件"
            trailing={branch || repo?.defaultBranch || ""}
            fgColor={COLOR_ACCENT}
            bgColor={BADGE_BG.blue}
          />
        </NavigationLink>

        <NavigationLink
          destination={<RemoteCommitsPage fullName={fullName} branch={branch || repo?.defaultBranch || ""} />}
        >
          <NavItemRow
            icon="clock.arrow.circlepath"
            title="提交历史"
            fgColor={COLOR_GREEN}
            bgColor={BADGE_BG.green}
          />
        </NavigationLink>

        <NavigationLink
          destination={
            <RemoteBranchesPage
              fullName={fullName}
              defaultBranch={repo?.defaultBranch || branch || "main"}
              onChanged={() => void loadAll(branch)}
            />
          }
        >
          <NavItemRow
            icon="arrow.triangle.branch"
            title="分支与对比"
            trailing={branches.length > 0 ? `${branches.length} 个分支` : undefined}
            fgColor={COLOR_PURPLE}
            bgColor={BADGE_BG.purple}
          />
        </NavigationLink>

        <NavigationLink destination={<GitHubWorkPage fullName={fullName} initialKind={0} />}>
          <NavItemRow
            icon="smallcircle.filled.circle"
            title="Issues"
            trailing={repo?.openIssuesCount != null && repo.openIssuesCount > 0 ? String(repo.openIssuesCount) : undefined}
            fgColor={COLOR_GREEN}
            bgColor={BADGE_BG.green}
          />
        </NavigationLink>

        <NavigationLink destination={<GitHubWorkPage fullName={fullName} initialKind={1} />}>
          <NavItemRow
            icon="arrow.triangle.merge"
            title="Pull Requests"
            fgColor={COLOR_ACCENT}
            bgColor={BADGE_BG.blue}
          />
        </NavigationLink>

        <NavigationLink destination={<ActionsPage fullName={fullName} />}>
          <NavItemRow
            icon="hammer.fill"
            title="Actions"
            fgColor={COLOR_ORANGE}
            bgColor={BADGE_BG.orange}
          />
        </NavigationLink>

        <NavigationLink destination={<ReleasesPage fullName={fullName} />}>
          <NavItemRow
            icon="tag.fill"
            title="Releases"
            fgColor={COLOR_RED}
            bgColor={BADGE_BG.red}
          />
        </NavigationLink>
      </Section>

      <Section header={<Text>{readme?.path || "README.md"}</Text>}>
        {readmeLoading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>读取 README…</Text>
          </HStack>
        ) : readme ? (
          <GitHubMarkdown
            markdown={readme.content}
            fullName={fullName}
            onImageTap={(url) => setPreviewImageUrl(url)}
          />
        ) : (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该分支暂无 README 文件</Text>
        )}
      </Section>
    </List>
  )
}
