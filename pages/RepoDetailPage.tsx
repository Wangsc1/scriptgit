/**
 * pages/RepoDetailPage.tsx - 类 GitHub 官方 App 仓库首页（v2.3 纯远端版）
 *
 * - 进入或从子页返回时自动静默刷新仓库元信息、分支列表、星标状态、模块统计与 README
 * - 参考 GitHub 官方 App 展示 Issues/PR 开放数、Actions 最新运行状态、Releases 总数与最新版卡片、
 *   当前分支切换、代码入口、提交总数与最新提交，以及底部 README.md 实时渲染
 */

import {
  Button,
  Capsule,
  Circle,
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
  TextField,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
  type VirtualNode,
} from "scripting"
import { ListBackdrop } from "../components/ListBackdrop"
import type { GitHubRepo } from "../types/git"
import {
  compareForkWithUpstream,
  createIssue,
  deleteRepo,
  forkRepo,
  getBranchCommitStats,
  getRepo,
  getRepoContributorsCount,
  getRepoHomeSummary,
  getRepoLanguages,
  getRepoSubscription,
  isRepoStarred,
  listRepoBranchDetails,
  loadRepoImageDataUrl,
  loadRepoIssueTemplate,
  loadRepoTextFile,
  replaceRepoTopics,
  setRepoSubscription,
  starRepo,
  syncForkBranch,
  unstarRepo,
  updateRepoSettings,
  type RepoHomeSummary,
} from "../api/githubApi"
import type {
  ActionRun,
  GitHubBranch,
  GitHubForkStatus,
  GitHubLanguageStat,
  GitHubSubscriptionLevel,
} from "../types/github"
import { getVerifiedUser, hasToken } from "../services/authStore"
import {
  isRepoPinned,
  readCachedRepos,
  renamePinnedAndBookmarkedRepo,
  togglePinnedRepo,
  writeCachedRepos,
} from "../services/remoteStore"
import {
  deleteRepoSnapshot,
  getOrFetchRepoReadmeHtml,
  getRepoSnapshot,
  saveRepoSnapshot,
} from "../services/detailCache"
import { canAdminRepo, canWriteRepo, confirmVisibilityChange } from "../utils/github"
import { formatCompactCount, packTopicRows } from "../utils/format"
import { parseGitHubShareInput, type GitHubRouteTarget } from "../utils/githubUrlRouter"
import {
  downloadAndPresentFile,
  extractDownloadFilename,
  isDirectDownloadUrl,
} from "../services/fileDownloader"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay, useFileBusy } from "../components/BusyOverlay"
import { CreateIssueSheet } from "../components/CreateIssueSheet"
import { ForkIcon } from "../components/ForkIcon"
import { FormSheet } from "../components/FormSheet"
import {
  GitHubReadmeWebView,
  extractReadmeHeadings,
  parseGitHubBlobOrTreeUrl,
  parseRawGitHubRepoUrl,
} from "../components/GitHubReadmeWebView"
import type { RemoteTextFile } from "../services/githubFileSession"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { RepoMarkdownDocPage } from "./RepoMarkdownDocPage"
import { ImageViewer } from "../components/ImageViewer"
import { LanguageDot } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useObservableField } from "../hooks/useObservableField"
import { useToast } from "../hooks/useToast"
import { GitHubFilesPage } from "./GitHubFilesPage"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { BranchesTagsPage } from "./BranchesTagsPage"
import { RepoTrafficPage } from "./RepoTrafficPage"
import { DiscussionsPage } from "./DiscussionsPage"
import { GitHubWorkPage } from "./GitHubWorkPage"
import { GitHubItemDetailPage } from "./GitHubItemDetailPage"
import { CommitDetailPage } from "./CommitDetailPage"
import { GistDetailPage } from "./GistDetailPage"
import { ActionsPage } from "./ActionsPage"
import { ReleasesPage } from "./ReleasesPage"
import { RepoForksPage } from "./RepoForksPage"
import { RepoAdvancedSettingsPage } from "./RepoAdvancedSettingsPage"
import {
  MemberProfilePage,
  RepoContributorsPage,
  RepoLicensePage,
  RepoStargazersPage,
  RepoWatchersPage,
  TopicSearchReposPage,
} from "./RepoMorePages"
import { relativeTime } from "../utils/format"
import { StackArt } from "../components/BranchOverview"
import { BRANCH, CARD_BORDER, SOFT_BG, languageColor, paperNavigation } from "../constants/theme"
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
  ...SOFT_BG,
  pillBorderIdle: CARD_BORDER.pillIdle,
  pillBorderStar: CARD_BORDER.pillStar,
} as const

function actionRunBrief(run: ActionRun): { icon: string; color: any; label: string } {
  if (run.status === "in_progress") return { icon: "arrow.triangle.2.circlepath", color: COLOR_ORANGE, label: "进行中" }
  if (run.status === "queued") return { icon: "clock", color: COLOR_ORANGE, label: "排队中" }
  switch (run.conclusion) {
    case "success": return { icon: "checkmark.circle.fill", color: COLOR_GREEN, label: "成功" }
    case "failure": return { icon: "xmark.circle.fill", color: COLOR_RED, label: "失败" }
    case "cancelled": return { icon: "minus.circle.fill", color: COLOR_SECONDARY_LABEL, label: "已取消" }
    default: return { icon: "circle.fill", color: COLOR_SECONDARY_LABEL, label: run.conclusion || run.status }
  }
}

function NavItemRow({
  icon,
  iconNode,
  title,
  subtitle,
  trailing,
  trailingNode,
  fgColor,
  bgColor,
}: {
  icon: string
  iconNode?: VirtualNode
  title: string
  subtitle?: string
  trailing?: string
  trailingNode?: VirtualNode
  fgColor: string | { light: string; dark: string }
  bgColor: { light: string; dark: string }
}) {
  return (
    <HStack alignment="center" spacing={11} padding={{ vertical: 2 }}>
      <ZStack
        alignment="center"
        frame={{ width: 32, height: 32 }}
        background={<RoundedRectangle cornerRadius={8.5} fill={bgColor} />}
        fixedSize
      >
        {iconNode ?? (
          <Image systemName={icon} font={14} fontWeight="semibold" foregroundStyle={fgColor as any} />
        )}
      </ZStack>
      <VStack alignment="leading" spacing={2}>
        <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {subtitle}
          </Text>
        ) : null}
      </VStack>
      <Spacer minLength={6} />
      {trailingNode ?? (
        trailing !== undefined ? (
          <Text font={14} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
            {trailing}
          </Text>
        ) : null
      )}
    </HStack>
  )
}

function MetaPill({
  text,
  icon,
  fgColor,
  bgColor,
}: {
  text: string
  icon?: string
  fgColor: string
  bgColor: { light: string; dark: string }
}) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      {icon ? (
        <HStack alignment="center" spacing={3} padding={{ horizontal: 8, vertical: 3 }}>
          <Image systemName={icon} font={10} fontWeight="semibold" foregroundStyle={fgColor as any} />
          <Text font={11} fontWeight="semibold" foregroundStyle={fgColor as any} lineLimit={1}>
            {text}
          </Text>
        </HStack>
      ) : (
        <Text
          font={11}
          fontWeight="semibold"
          foregroundStyle={fgColor as any}
          lineLimit={1}
          padding={{ horizontal: 8, vertical: 3 }}
        >
          {text}
        </Text>
      )}
    </ZStack>
  )
}

function EditRepoDescriptionSheet({
  repoTitle,
  initialDescription,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  repoTitle: string
  initialDescription: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (nextDescription: string) => void
}) {
  const descField = useObservableField(initialDescription)
  return (
    <FormSheet
      navigationTitle="修改仓库简介"
      confirmTitle={busy ? "保存中…" : "保存"}
      confirmDisabled={busy}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onConfirm(descField.getValue().trim())}
    >
      <Section
        header={<Text textCase={null}>{repoTitle}</Text>}
        footer={<Text>留空保存可清空仓库简介。</Text>}
      >
        <TextField
          title="输入仓库简介"
          value={descField.obs}
          axis="vertical"
          lineLimit={{ min: 4, max: 14 }}
        />
      </Section>
    </FormSheet>
  )
}

export function RepoDetailPage({
  fullName: initialFullName,
  initialRepo,
  initialStarred,
  onRepoUpdated,
  onRepoDeleted,
  onStarChanged,
  onClose,
}: {
  fullName: string
  initialRepo?: GitHubRepo
  initialStarred?: boolean
  onRepoUpdated?: (repo: GitHubRepo, previousFullName?: string) => void
  onRepoDeleted?: (fullName: string) => void
  onStarChanged?: (fullName: string, starred: boolean, repo?: GitHubRepo) => void
  onClose?: () => void
}) {
  const [fullName, setFullName] = useState(initialFullName)
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const cachedSnap = getRepoSnapshot(fullName)
  const seedRepo =
    initialRepo && cachedSnap?.repo
      ? {
          ...cachedSnap.repo,
          ...initialRepo,
          parent: initialRepo.parent ?? cachedSnap.repo.parent,
          topics: initialRepo.topics ?? cachedSnap.repo.topics,
          subscribersCount: initialRepo.subscribersCount ?? cachedSnap.repo.subscribersCount,
          license: initialRepo.license !== undefined ? initialRepo.license : cachedSnap.repo.license,
        }
      : initialRepo ?? cachedSnap?.repo ?? null
  const seedBranch = cachedSnap?.branch || seedRepo?.defaultBranch || ""
  const seedBranches: GitHubBranch[] =
    cachedSnap && cachedSnap.branches.length > 0
      ? cachedSnap.branches
      : seedBranch
        ? [{ name: seedBranch, sha: "", protected: false }]
        : []

  const [view, setView] = useState<{
    repo: GitHubRepo | null
    branches: GitHubBranch[]
    branch: string
    summary: RepoHomeSummary | null
    readmeHtml: { path: string; html: string } | null
    readmeLoaded: boolean
    readmeLoading: boolean
    readmeError: string | null
    starred: boolean
    subscription: GitHubSubscriptionLevel
    forkStatus: GitHubForkStatus | null
    loading: boolean
    refreshing: boolean
    error: string | null
  }>({
    repo: seedRepo,
    branches: seedBranches,
    branch: seedBranch,
    summary: cachedSnap?.summary ?? null,
    readmeHtml: cachedSnap?.readmeHtml ?? null,
    readmeLoaded: Boolean(cachedSnap?.readmeLoaded && cachedSnap.readmeHtml !== undefined),
    readmeLoading: !(cachedSnap?.readmeLoaded && cachedSnap.readmeHtml !== undefined),
    readmeError: null,
    starred: initialStarred !== undefined ? Boolean(initialStarred) : Boolean(cachedSnap?.starred),
    subscription: cachedSnap?.subscription ?? "participating",
    forkStatus: cachedSnap?.forkStatus ?? null,
    loading: !seedRepo,
    refreshing: false,
    error: null,
  })
  const patchView = (patch: Partial<typeof view>) =>
    setView((prev) => ({ ...prev, ...patch }))
  const {
    repo,
    branches,
    branch,
    summary,
    readmeHtml,
    readmeLoaded,
    readmeLoading,
    readmeError,
    starred,
    subscription,
    forkStatus,
    loading,
    refreshing,
    error,
  } = view

  const [pinned, setPinned] = useState(() => isRepoPinned(fullName))
  const { busyMessage, setBusyMessage, showFileOpening, openingFile } = useFileBusy()
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const previewSeqRef = useRef(0)
  const issuePushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)
  const [showEditDesc, setShowEditDesc] = useState(false)
  const [descSheetSession, setDescSheetSession] = useState<{ id: number; initial: string }>({ id: 0, initial: "" })
  const [descSaving, setDescSaving] = useState(false)
  const [descError, setDescError] = useState<string | null>(null)
  const [issueDraft, setIssueDraft] = useState<{
    fullName: string
    navTitle: string
    title: string
    body: string
    guideText?: string
  } | null>(null)
  const [issueSaving, setIssueSaving] = useState(false)
  const [issueError, setIssueError] = useState<string | null>(null)
  const [navTarget, setNavTarget] = useState<
    | { kind: "repo"; fullName: string }
    | { kind: "owner"; login: string; avatarUrl?: string }
    | { kind: "topic"; topic: string }
    | { kind: "issue_or_pr"; fullName: string; number: number }
    | { kind: "commit"; fullName: string; sha: string }
    | { kind: "releases"; fullName: string }
    | { kind: "actions"; fullName: string }
    | { kind: "discussions"; fullName: string; number?: number }
    | { kind: "branches_tags"; fullName: string; tab?: "branches" | "tags" }
    | { kind: "gist"; gistId: string }
    | { kind: "markdown_doc"; navId: number; fullName: string; branch: string; path: string; preloadedHtml?: string; anchor?: string; isPrivate: boolean; canWrite: boolean }
    | { kind: "editor"; navId: number; fullName: string; branch: string; file: RemoteTextFile; readOnly: boolean; isReadme: boolean }
    | { kind: "tree_dir"; fullName: string; branch: string; dirPath: string; canWrite: boolean }
    | { kind: "work_list"; fullName: string; initialKind: 0 | 1 }
    | { kind: "advanced_settings"; fullName: string; canAdmin: boolean }
    | null
  >(null)
  const navSeqRef = useRef(0)
  const [moreExpanded, setMoreExpanded] = useState(false)
  const [contributorsCount, setContributorsCount] = useState<number | null>(null)
  const contributorsLoadedRef = useRef(false)
  const [languages, setLanguages] = useState<GitHubLanguageStat[]>([])
  const languagesLoadedRef = useRef(false)
  const [syncingFork, setSyncingFork] = useState(false)
  const [subBusy, setSubBusy] = useState(false)
  // 若首次推入且尚无快照，等待 iOS ~240ms 推入动画结束后再把 README 挂载进 List，避免动画中途抢占主线程
  const [readmeRenderReady, setReadmeRenderReady] = useState(() => Boolean(cachedSnap?.readmeHtml))

  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)
  const branchSeqRef = useRef(0)
  const inFlightRef = useRef(false)
  const branchRef = useRef(branch)
  branchRef.current = branch
  const readmeLoadedRef = useRef(readmeLoaded)
  readmeLoadedRef.current = readmeLoaded
  const readmeHtmlRef = useRef(readmeHtml)
  readmeHtmlRef.current = readmeHtml

  useEffect(() => {
    if (readmeRenderReady) return
    const timer = setTimeout(() => {
      if (aliveRef.current) setReadmeRenderReady(true)
    }, 260)
    return () => clearTimeout(timer)
  }, [fullName, readmeRenderReady])

  const currentLogin = getVerifiedUser()?.login || ""
  const canAdmin = canAdminRepo(repo, fullName, currentLogin)
  const canWrite = canWriteRepo(repo, fullName, currentLogin)
  const isOwnRepo = Boolean(
    currentLogin &&
      (repo?.ownerLogin || fullName.split("/")[0] || "").toLowerCase() === currentLogin.toLowerCase()
  )

  useEffect(() => {
    setFullName(initialFullName)
  }, [initialFullName])

  useEffect(() => {
    aliveRef.current = true
    const snap = getRepoSnapshot(fullName)
    const missingForkParent = Boolean(snap?.repo?.fork && !snap.repo.parent?.fullName)
    const freshSnap = Boolean(
      snap &&
        snap.readmeLoaded &&
        snap.readmeHtml !== undefined &&
        Date.now() - snap.updatedAt < 15_000 &&
        !missingForkParent
    )
    if (!freshSnap) {
      void loadAll(branchRef.current, Boolean(snap))
    }
    return () => {
      aliveRef.current = false
      loadSeqRef.current++
      branchSeqRef.current++
      if (issuePushTimerRef.current) clearTimeout(issuePushTimerRef.current)
    }
  }, [fullName])

  async function loadAll(preferredBranch?: string, silent = false, forceReadme = false) {
    if (inFlightRef.current && silent) return
    const seq = ++loadSeqRef.current
    branchSeqRef.current++
    inFlightRef.current = true
    const initialRef = (preferredBranch || branchRef.current || repo?.defaultBranch || "").trim() || undefined
    if (!silent) {
      patchView({
        loading: !repo,
        readmeLoading: !readmeLoadedRef.current || forceReadme,
        readmeError: null,
        refreshing: true,
        error: null,
      })
    } else if (!readmeLoadedRef.current) {
      patchView({ readmeLoading: true, readmeError: null, error: null })
    }
    try {
      // 第一波（5 个核心并发，避免瞬时 9+ 请求在移动网络下引发连接重置）：
      // GitHub 官方渲染 README HTML 与基础仓库信息第一时间同时发出，返回即刻渲染
      const readmePromise = getOrFetchRepoReadmeHtml(fullName, initialRef, forceReadme)
      void readmePromise
        .then((rm) => {
          if (!aliveRef.current || seq !== loadSeqRef.current) return
          const prev = readmeHtmlRef.current
          const nextVal = rm
            ? prev && prev.path === rm.path && prev.html === rm.html
              ? prev
              : { path: rm.path, html: rm.html }
            : null
          patchView({
            readmeHtml: nextVal,
            readmeLoaded: true,
            readmeLoading: false,
            readmeError: null,
          })
        })
        .catch((err: any) => {
          if (!aliveRef.current || seq !== loadSeqRef.current) return
          if (!readmeLoadedRef.current) {
            patchView({
              readmeLoading: false,
              readmeError: String(err?.message || err || "README 读取失败"),
            })
          }
        })

      const [detailRes, branchesRes, starRes, subRes, readmeRes] = await Promise.allSettled([
        getRepo(fullName),
        listRepoBranchDetails(fullName),
        isRepoStarred(fullName),
        hasToken() ? getRepoSubscription(fullName) : Promise.resolve("participating" as GitHubSubscriptionLevel),
        readmePromise,
      ])
      if (!aliveRef.current || seq !== loadSeqRef.current) return

      let activeRepo = repo
      if (detailRes.status === "fulfilled") {
        activeRepo = detailRes.value
        onRepoUpdated?.(detailRes.value)
      } else if (!activeRepo) {
        throw detailRes.reason
      }

      const nextStarred = starRes.status === "fulfilled" ? starRes.value : starred
      const nextSub = subRes.status === "fulfilled" ? subRes.value : subscription
      const branchList = branchesRes.status === "fulfilled" ? branchesRes.value : branches
      const defaultName = activeRepo?.defaultBranch || branchList[0]?.name || ""
      const nextBranch =
        preferredBranch && branchList.some((b) => b.name === preferredBranch)
          ? preferredBranch
          : branchRef.current && branchList.some((b) => b.name === branchRef.current)
            ? branchRef.current
            : defaultName

      // 若一开始未知分支（传 undefined），GitHub /readme 默认即返回 defaultName，无需重拉
      const branchMatched =
        !nextBranch ||
        nextBranch === initialRef ||
        (!initialRef && nextBranch === defaultName)

      let nextReadmeHtml = readmeHtmlRef.current
      let nextReadmeLoaded = readmeLoadedRef.current
      let nextReadmeError: string | null = null
      if (readmeRes.status === "fulfilled") {
        const rm = readmeRes.value
        if (rm) {
          nextReadmeHtml =
            nextReadmeHtml && nextReadmeHtml.path === rm.path && nextReadmeHtml.html === rm.html
              ? nextReadmeHtml
              : { path: rm.path, html: rm.html }
        } else {
          nextReadmeHtml = null
        }
        nextReadmeLoaded = true
        nextReadmeError = null
      } else if (!readmeLoadedRef.current) {
        nextReadmeHtml = null
        nextReadmeError = String(readmeRes.reason?.message || readmeRes.reason || "README 读取失败")
      }

      const needBranchReadme = !branchMatched && Boolean(nextBranch)
      // 第一波结果落地（核心信息 + README 已就绪）
      patchView({
        repo: activeRepo,
        starred: nextStarred,
        subscription: nextSub,
        branches: branchList,
        branch: nextBranch,
        readmeHtml: nextReadmeHtml,
        readmeLoaded: nextReadmeLoaded,
        readmeLoading: needBranchReadme,
        readmeError: needBranchReadme ? null : nextReadmeError,
        loading: false,
      })

      // 第二波（错峰发统计摘要与 Fork 对比，避免与第一波及 README 争抢带宽）
      const shouldCompareFork = Boolean(activeRepo?.fork && activeRepo.parent?.fullName && nextBranch)
      const [summaryRes, fixReadmeRes, forkRes] = await Promise.allSettled([
        getRepoHomeSummary(fullName, nextBranch || undefined, activeRepo?.openIssuesCount),
        needBranchReadme ? getOrFetchRepoReadmeHtml(fullName, nextBranch, true) : Promise.resolve(undefined),
        shouldCompareFork
          ? compareForkWithUpstream(
              fullName,
              nextBranch,
              activeRepo!.parent!.fullName,
              activeRepo!.parent!.defaultBranch || "main"
            )
          : Promise.resolve(null),
      ])
      if (!aliveRef.current || seq !== loadSeqRef.current) return

      const nextSummary = summaryRes.status === "fulfilled" ? summaryRes.value : summary
      if (needBranchReadme) {
        if (fixReadmeRes.status === "fulfilled" && fixReadmeRes.value !== undefined) {
          const rm = fixReadmeRes.value
          nextReadmeHtml = rm ? { path: rm.path, html: rm.html } : null
          nextReadmeLoaded = true
          nextReadmeError = null
        } else if (fixReadmeRes.status === "rejected" && !nextReadmeLoaded) {
          nextReadmeError = String(fixReadmeRes.reason?.message || fixReadmeRes.reason || "README 读取失败")
        }
      }
      const nextForkStatus =
        shouldCompareFork && forkRes.status === "fulfilled" ? forkRes.value : null

      patchView({
        summary: nextSummary,
        readmeHtml: nextReadmeHtml,
        readmeLoaded: nextReadmeLoaded,
        readmeError: nextReadmeError,
        forkStatus: nextForkStatus,
        readmeLoading: false,
        refreshing: false,
        loading: false,
      })

      if (activeRepo) {
        saveRepoSnapshot(fullName, {
          repo: activeRepo,
          branches: branchList.length > 0 ? branchList : nextBranch ? [{ name: nextBranch, sha: "", protected: false }] : [],
          branch: nextBranch,
          summary: nextSummary,
          readmeHtml: nextReadmeHtml,
          readmeLoaded: nextReadmeLoaded,
          starred: nextStarred,
          subscription: nextSub,
          forkStatus: nextForkStatus,
        })
      }
    } catch (e: any) {
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      patchView({
        error: String(e?.message || e),
        loading: false,
        readmeLoading: false,
        refreshing: false,
      })
    } finally {
      if (seq === loadSeqRef.current) inFlightRef.current = false
    }
  }

  async function handleRetryReadme() {
    const reqLoadSeq = loadSeqRef.current
    const reqBranchSeq = branchSeqRef.current
    const targetBranch = (branchRef.current || repo?.defaultBranch || "").trim() || undefined
    patchView({ readmeLoading: true, readmeError: null })
    try {
      const rm = await getOrFetchRepoReadmeHtml(fullName, targetBranch, true)
      if (
        !aliveRef.current ||
        reqLoadSeq !== loadSeqRef.current ||
        reqBranchSeq !== branchSeqRef.current
      ) {
        return
      }
      const nextReadmeHtml = rm ? { path: rm.path, html: rm.html } : null
      patchView({
        readmeHtml: nextReadmeHtml,
        readmeLoaded: true,
        readmeLoading: false,
        readmeError: null,
      })
      persistSnapshot({ readmeHtml: nextReadmeHtml, readmeLoaded: true })
    } catch (e: any) {
      if (
        !aliveRef.current ||
        reqLoadSeq !== loadSeqRef.current ||
        reqBranchSeq !== branchSeqRef.current
      ) {
        return
      }
      patchView({
        readmeLoading: false,
        readmeError: String(e?.message || e || "README 读取失败"),
      })
    }
  }

  function persistSnapshot(overrides?: Partial<{
    repo: GitHubRepo
    branch: string
    summary: RepoHomeSummary | null
    readmeHtml: { path: string; html: string } | null
    readmeLoaded: boolean
    starred: boolean
    subscription: GitHubSubscriptionLevel
    forkStatus: GitHubForkStatus | null
  }>) {
    const activeRepo = overrides?.repo ?? repo
    if (!activeRepo) return
    const activeBranch = overrides?.branch ?? branchRef.current
    const targetName = activeRepo.fullName || fullName
    saveRepoSnapshot(targetName, {
      repo: activeRepo,
      branches: branches.length > 0 ? branches : activeBranch ? [{ name: activeBranch, sha: "", protected: false }] : [],
      branch: activeBranch,
      summary: overrides && "summary" in overrides ? (overrides.summary ?? null) : summary,
      readmeHtml: overrides && "readmeHtml" in overrides ? (overrides.readmeHtml ?? null) : readmeHtml,
      readmeLoaded: overrides?.readmeLoaded ?? readmeLoadedRef.current,
      starred: overrides?.starred ?? starred,
      subscription: overrides?.subscription ?? subscription,
      forkStatus: overrides && "forkStatus" in overrides ? (overrides.forkStatus ?? null) : forkStatus,
    })
  }

  async function handleBranchChange(nextBranch: string) {
    if (!nextBranch || nextBranch === branch) return
    loadSeqRef.current++
    inFlightRef.current = false
    const seq = ++branchSeqRef.current
    branchRef.current = nextBranch
    patchView({ branch: nextBranch, refreshing: false, loading: false, readmeHtml: null,
      readmeLoaded: false, readmeLoading: true, readmeError: null, forkStatus: null,
      summary: summary ? { ...summary, commitsCount: null, latestCommit: null } : null })
    const shouldCompareFork = Boolean(repo?.fork && repo.parent?.fullName)
    const [commitRes, readmeRes, forkRes] = await Promise.allSettled([
      getBranchCommitStats(fullName, nextBranch),
      getOrFetchRepoReadmeHtml(fullName, nextBranch, true),
      shouldCompareFork
        ? compareForkWithUpstream(
            fullName,
            nextBranch,
            repo!.parent!.fullName,
            repo!.parent!.defaultBranch || "main"
          )
        : Promise.resolve(null),
    ])
    if (!aliveRef.current || seq !== branchSeqRef.current) return
    let nextSummary = summary ? { ...summary, commitsCount: null, latestCommit: null } as RepoHomeSummary : null
    if (commitRes.status === "fulfilled" && summary) {
      nextSummary = {
        ...summary,
        commitsCount: commitRes.value.commitsCount,
        latestCommit: commitRes.value.latestCommit,
      }
    }
    let nextReadmeHtml: { path: string; html: string } | null = null
    let nextReadmeLoaded = false
    let nextReadmeError: string | null = null
    if (readmeRes.status === "fulfilled") {
      const rm = readmeRes.value
      nextReadmeHtml = rm ? { path: rm.path, html: rm.html } : null
      nextReadmeLoaded = true
    } else {
      nextReadmeError = String(readmeRes.reason?.message || readmeRes.reason || "README 读取失败")
    }
    const nextForkStatus =
      shouldCompareFork && forkRes.status === "fulfilled" ? forkRes.value : null
    patchView({
      summary: nextSummary,
      readmeHtml: nextReadmeHtml,
      readmeLoaded: nextReadmeLoaded,
      readmeError: nextReadmeError,
      forkStatus: nextForkStatus,
      readmeLoading: false,
    })
    persistSnapshot({
      branch: nextBranch,
      summary: nextSummary,
      readmeHtml: nextReadmeHtml,
      readmeLoaded: nextReadmeLoaded,
      forkStatus: nextForkStatus,
    })
    if (!summary) {
      const fresh = await getRepoHomeSummary(fullName, nextBranch, repo?.openIssuesCount).catch(() => null)
      if (!fresh || !aliveRef.current || seq !== branchSeqRef.current) return
      patchView({ summary: fresh })
      const snap = getRepoSnapshot(fullName)
      if (snap?.branch === nextBranch) saveRepoSnapshot(fullName, { ...snap, summary: fresh })
    }
  }

  function handleAppear() {
    setPinned(isRepoPinned(fullName))
    const snap = getRepoSnapshot(fullName)
    const missingForkParent = Boolean(snap?.repo?.fork && !snap.repo.parent?.fullName)
    if (snap && snap.readmeLoaded && snap.readmeHtml !== undefined && Date.now() - snap.updatedAt < 15_000 && !missingForkParent) return
    void loadAll(branchRef.current, true)
  }

  async function handleToggleStar() {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    const target = !starred
    setBusyMessage(target ? "正在添加星标…" : "正在取消星标…")
    try {
      if (target) await starRepo(fullName)
      else await unstarRepo(fullName)
      if (!aliveRef.current) return
      const nextRepo = repo
        ? {
            ...repo,
            stargazersCount: Math.max(0, (repo.stargazersCount || 0) + (target ? 1 : -1)),
          }
        : undefined
      if (nextRepo) {
        patchView({ repo: nextRepo, starred: target })
        persistSnapshot({ repo: nextRepo, starred: target })
        onRepoUpdated?.(nextRepo)
      } else {
        patchView({ starred: target })
        persistSnapshot({ starred: target })
      }
      onStarChanged?.(fullName, target, nextRepo)
      showToast(target ? "已添加星标" : "已取消星标", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("星标操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleForkRepo() {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    if (isOwnRepo) {
      showToast("这是你自己的仓库，无需 Fork", "warning")
      return
    }
    const ok = await Dialog.confirm({
      title: "Fork 仓库到你的账号？",
      message: `将「${fullName}」复刻到 @${currentLogin || "你的账号"} 下的仓库列表。`,
      confirmLabel: "确认 Fork",
    })
    if (ok !== true) return
    setBusyMessage(`正在 Fork ${fullName}…`)
    try {
      const forked = await forkRepo(fullName)
      if (!aliveRef.current) return
      try {
        const cached = readCachedRepos().repos
        const nextCached = [forked, ...cached.filter((r) => r.fullName.toLowerCase() !== forked.fullName.toLowerCase())]
        writeCachedRepos(nextCached)
      } catch {
        // 忽略缓存写入异常
      }
      if (repo) {
        const nextRepo = { ...repo, forksCount: (repo.forksCount || 0) + 1 }
        patchView({ repo: nextRepo })
        persistSnapshot({ repo: nextRepo })
        onRepoUpdated?.(nextRepo)
      }
      showToast(`已 Fork 为 ${forked.fullName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("Fork 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  function handleEditDescription() {
    if (!repo) return
    setDescSheetSession((prev) => ({ id: prev.id + 1, initial: repo.description || "" }))
    setDescError(null)
    setShowEditDesc(true)
  }

  async function handleSaveDescription(nextDescription: string) {
    if (!repo || descSaving) return
    setDescSaving(true)
    setDescError(null)
    try {
      const updated = await updateRepoSettings(repo.fullName, { description: nextDescription.trim() })
      if (!aliveRef.current) return
      patchView({ repo: updated })
      persistSnapshot({ repo: updated })
      onRepoUpdated?.(updated)
      setShowEditDesc(false)
      showToast("简介已更新", "success")
    } catch (e: any) {
      if (aliveRef.current) setDescError("更新失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setDescSaving(false)
    }
  }

  async function handleToggleVisibility() {
    if (!repo) return
    const targetPrivate = !repo.private
    if (!await confirmVisibilityChange(repo.fullName, targetPrivate) || !aliveRef.current) return
    setBusyMessage("正在修改可见性…")
    try {
      const updated = await updateRepoSettings(repo.fullName, { private: targetPrivate })
      if (!aliveRef.current) return
      patchView({ repo: updated })
      persistSnapshot({ repo: updated })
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
      deleteRepoSnapshot(fullName)
      onRepoDeleted?.(fullName)
      dismiss()
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleSyncFork() {
    if (!repo?.fork || syncingFork) return
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    const targetBranch = branch || repo.defaultBranch || "main"
    setSyncingFork(true)
    setBusyMessage(`正在将 ${targetBranch} 与上游同步…`)
    try {
      const res = await syncForkBranch(fullName, targetBranch)
      if (!aliveRef.current) return
      const nextFork = forkStatus ? { ...forkStatus, behindBy: 0, status: "identical" } : null
      patchView({ forkStatus: nextFork })
      persistSnapshot({ forkStatus: nextFork })
      showToast(res.message || "已与上游同步", "success")
      await loadAll(targetBranch, false, true)
    } catch (e: any) {
      if (aliveRef.current) showToast("同步上游失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) {
        setSyncingFork(false)
        setBusyMessage(null)
      }
    }
  }

  async function handleChangeSubscription(level: GitHubSubscriptionLevel) {
    if (subBusy || level === subscription) return
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    setSubBusy(true)
    try {
      await setRepoSubscription(fullName, level)
      if (!aliveRef.current) return
      patchView({ subscription: level })
      persistSnapshot({ subscription: level })
      const label =
        level === "all"
          ? "已订阅全部动态"
          : level === "ignored"
            ? "已忽略此仓库通知"
            : "已切换为仅接收参与与提及"
      showToast(label, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("订阅设置失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setSubBusy(false)
    }
  }

  async function handleEditHomepage() {
    if (!repo) return
    const nextUrl = await Dialog.prompt({
      title: "编辑官网链接（Homepage）",
      message: "留空确认可清空官网链接",
      defaultValue: repo.homepage || "",
      placeholder: "https://example.com",
      confirmLabel: "保存",
      cancelLabel: "取消",
    })
    if (nextUrl === null || nextUrl === undefined) return
    const clean = nextUrl.trim()
    if (clean && !/^https?:\/\//i.test(clean)) {
      showToast("官网链接需以 http:// 或 https:// 开头", "warning")
      return
    }
    setBusyMessage("正在保存官网链接…")
    try {
      const updated = await updateRepoSettings(repo.fullName, { homepage: clean })
      if (!aliveRef.current) return
      patchView({ repo: updated })
      persistSnapshot({ repo: updated })
      onRepoUpdated?.(updated)
      showToast(clean ? "官网链接已更新" : "官网链接已清空", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("保存失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleEditTopics() {
    if (!repo) return
    const raw = await Dialog.prompt({
      title: "编辑仓库 Topics 标签",
      message: "多个主题用逗号或空格分隔（仅支持小写字母、数字和连字符）",
      defaultValue: (repo.topics || []).join(", "),
      placeholder: "swift, ios, github",
      confirmLabel: "保存",
      cancelLabel: "取消",
    })
    if (raw === null || raw === undefined) return
    const list = raw
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    setBusyMessage("正在保存 Topics…")
    try {
      const saved = await replaceRepoTopics(repo.fullName, list)
      if (!aliveRef.current) return
      const nextRepo = { ...repo, topics: saved }
      patchView({ repo: nextRepo })
      persistSnapshot({ repo: nextRepo })
      onRepoUpdated?.(nextRepo)
      showToast(`Topics 已更新（${saved.length} 个）`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("更新 Topics 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleRenameRepo() {
    if (!repo) return
    const prevFullName = repo.fullName || fullName
    const nextName = await Dialog.prompt({
      title: "重命名仓库",
      message: `当前名称：${repo.name}（旧地址将由 GitHub 自动重定向）`,
      defaultValue: repo.name,
      confirmLabel: "确认重命名",
      cancelLabel: "取消",
    })
    const clean = (nextName || "").trim()
    if (!clean || clean === repo.name) return
    setBusyMessage(`正在重命名为 ${clean}…`)
    try {
      const updated = await updateRepoSettings(prevFullName, { name: clean })
      if (!aliveRef.current) return
      deleteRepoSnapshot(prevFullName)
      let localFailed = false
      try { renamePinnedAndBookmarkedRepo(prevFullName, updated) } catch { localFailed = true }
      setFullName(updated.fullName)
      setPinned(isRepoPinned(updated.fullName))
      patchView({ repo: updated })
      persistSnapshot({ repo: updated })
      onRepoUpdated?.(updated, prevFullName)
      if (localFailed) showToast("仓库已改名，本地收藏未同步", "warning")
      else showToast(`已重命名为 ${updated.name}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("重命名失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleToggleArchive() {
    if (!repo) return
    const targetArchived = !repo.archived
    const ok = await Dialog.confirm({
      title: targetArchived ? "归档此仓库？" : "取消归档此仓库？",
      message: targetArchived
        ? `归档后「${repo.fullName}」将变为只读，不再允许推送提交或新建 Issue/PR。`
        : `取消归档后「${repo.fullName}」将恢复正常可写状态。`,
      confirmLabel: targetArchived ? "确认归档" : "取消归档",
    })
    if (ok !== true) return
    setBusyMessage(targetArchived ? "正在归档仓库…" : "正在取消归档…")
    try {
      const updated = await updateRepoSettings(repo.fullName, { archived: targetArchived })
      if (!aliveRef.current) return
      patchView({ repo: updated })
      persistSnapshot({ repo: updated })
      onRepoUpdated?.(updated)
      showToast(updated.archived ? "仓库已归档为只读" : "已恢复仓库可写状态", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  function handleExpandMore() {
    setMoreExpanded(true)
    if (!contributorsLoadedRef.current) {
      contributorsLoadedRef.current = true
      void getRepoContributorsCount(fullName)
        .then((count) => {
          if (aliveRef.current) setContributorsCount(count)
        })
        .catch(() => {
          contributorsLoadedRef.current = false
        })
    }
    if (!languagesLoadedRef.current) {
      languagesLoadedRef.current = true
      void getRepoLanguages(fullName)
        .then((list) => {
          if (aliveRef.current) setLanguages(list)
        })
        .catch(() => {
          languagesLoadedRef.current = false
        })
    }
    if (repo?.subscribersCount === undefined) {
      void getRepo(fullName)
        .then((next) => {
          if (!aliveRef.current) return
          patchView({ repo: next })
          persistSnapshot({ repo: next })
        })
        .catch(() => {})
    }
  }

  async function handleTapReadmeImage(url: string) {
    const clean = String(url || "").trim()
    if (!clean) return
    // 私有仓库中的 raw.githubusercontent.com 仓内图片在 WebView 无鉴权会 404，自动改走 API 读取 data URL（兼容含斜杠分支名）
    if (repo?.private) {
      const parsedRaw = parseRawGitHubRepoUrl(clean, fullName, readmeBranch)
      if (parsedRaw) {
        if (!showFileOpening("正在加载图片…")) return
        try {
          const dataUrl = await loadRepoImageDataUrl(fullName, parsedRaw.ref || readmeBranch, parsedRaw.path)
          if (aliveRef.current) {
            setBusyMessage(null)
            setPreviewImage({ id: ++previewSeqRef.current, url: dataUrl })
          }
          return
        } catch {
          if (aliveRef.current) setBusyMessage(null)
        }
      }
    }
    setPreviewImage({ id: ++previewSeqRef.current, url: clean })
  }
  function handleTogglePin() {
    try {
      togglePinnedRepo(fullName)
      const nowPinned = isRepoPinned(fullName)
      setPinned(nowPinned)
      if (typeof Widget !== "undefined" && typeof Widget.reloadAll === "function") {
        try { Widget.reloadAll() } catch { /* 忽略小组件刷新异常 */ }
      }
      showToast(nowPinned ? "已置顶到首页" : "已取消置顶", "success")
    } catch { showToast("置顶状态保存失败，请重试", "error") }
  }

  const displayTitle = repo?.name || fullName.split("/")[1] || fullName
  const webUrl = repo?.htmlUrl || `https://github.com/${fullName}`

  const issuesTrailing = summary?.openIssuesCount != null ? String(summary.openIssuesCount) : undefined
  const pullsTrailing =
    summary?.openPullsCount != null ? String(summary.openPullsCount) : undefined
  const commitsTrailing =
    summary?.commitsCount != null ? String(summary.commitsCount) : undefined

  const latestRun = summary?.latestActionRun ?? null
  const runBrief = latestRun ? actionRunBrief(latestRun) : null
  const actionsSubtitle = latestRun && runBrief
    ? [
        latestRun.workflowName || latestRun.name,
        runBrief.label,
        latestRun.updatedAt ? relativeTime(latestRun.updatedAt) : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined

  const latestRelease = summary?.latestRelease ?? null
  const releasesTrailing =
    summary?.releasesCount != null ? String(summary.releasesCount) : undefined
  const latestReleaseSubtitle = latestRelease
    ? [
        latestRelease.tagName || latestRelease.name,
        latestRelease.publishedAt ? relativeTime(latestRelease.publishedAt) : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined

  const hasLicense = Boolean(repo?.license && (repo.license.spdxId || repo.license.name))
  const licenseLabel = !hasLicense
    ? "无"
    : repo!.license!.spdxId && repo!.license!.spdxId !== "NOASSERTION"
      ? repo!.license!.spdxId
      : repo!.license!.name
  const renderMemberRepoDestination = (target: GitHubRepo) => (
    <RepoDetailPage key={target.fullName} fullName={target.fullName} initialRepo={target} />
  )
  async function handleOpenReadmeSource(readOnlyOverride?: boolean) {
    const targetPath = readmeHtml?.path || "README.md"
    const targetBranch = readmeBranch === "HEAD" ? (repo?.defaultBranch || "main") : readmeBranch
    if (!showFileOpening(`正在读取 ${targetPath}…`)) return
    try {
      const loaded = await loadRepoTextFile(fullName, targetBranch, targetPath)
      if (!aliveRef.current) return
      setNavTarget({
        kind: "editor",
        navId: ++navSeqRef.current,
        fullName,
        branch: targetBranch,
        file: loaded,
        readOnly: readOnlyOverride ?? !(canWrite && hasToken()),
        isReadme: true,
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取 README 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleOpenIssueTemplate(target: {
    fullName: string
    template?: string
    title?: string
    body?: string
  }) {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token 后新建 Issue", "warning")
      return
    }
    let navTitle = "新建 Issue"
    let title = target.title || ""
    let body = target.body || ""
    let guideText: string | undefined
    if (target.template) {
      setBusyMessage("正在加载 Issue 模板…")
      try {
        const ref = target.fullName.toLowerCase() === fullName.toLowerCase() ? (branch || repo?.defaultBranch || undefined) : undefined
        const parsedTpl = await loadRepoIssueTemplate(target.fullName, target.template, ref)
        if (!aliveRef.current) return
        if (parsedTpl) {
          navTitle = parsedTpl.name || navTitle
          if (!title && parsedTpl.title) title = parsedTpl.title
          if (!body && parsedTpl.body) body = parsedTpl.body
          guideText = parsedTpl.guideText
        }
      } catch {
        // 模板不存在或读取失败时照常打开普通新建 Issue 表单
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
    }
    if (!aliveRef.current) return
    setIssueError(null)
    setIssueDraft({ fullName: target.fullName, navTitle, title, body, guideText })
  }

  async function handleCreateIssueFromLink(title: string, body: string) {
    if (!issueDraft || issueSaving) return
    setIssueSaving(true)
    setIssueError(null)
    try {
      const created = await createIssue(issueDraft.fullName, { title, body })
      if (!aliveRef.current) return
      const repoName = issueDraft.fullName
      setIssueDraft(null)
      showToast(`已创建 Issue #${created.number}`, "success")
      if (issuePushTimerRef.current) clearTimeout(issuePushTimerRef.current)
      issuePushTimerRef.current = setTimeout(() => {
        if (aliveRef.current) {
          setNavTarget({ kind: "issue_or_pr", fullName: repoName, number: created.number })
        }
      }, 320)
    } catch (e: any) {
      if (aliveRef.current) setIssueError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setIssueSaving(false)
    }
  }

  function handleJumpToReadmeAnchor(anchor: string) {
    if (!readmeHtml) return
    const resolvedBranch = readmeBranch === "HEAD" ? (repo?.defaultBranch || "") : readmeBranch
    setNavTarget({
      kind: "markdown_doc",
      navId: ++navSeqRef.current,
      fullName,
      branch: resolvedBranch || "HEAD",
      path: readmeHtml.path || "README.md",
      preloadedHtml: readmeHtml.html,
      anchor,
      isPrivate: Boolean(repo?.private),
      canWrite: Boolean(canWrite && resolvedBranch),
    })
  }

  async function handleTapReadmeLink(url: string) {
    const clean = String(url || "").trim()
    if (!clean || clean === "#") return
    // mailto: 等非网页协议不交给 SafariViewController，避免异常
    if (/^mailto:/i.test(clean)) {
      const addr = clean.replace(/^mailto:/i, "").split("?")[0]
      void Pasteboard.setString(addr)
      showToast(`已复制邮箱 ${addr}`, "success")
      return
    }
    if (!/^https?:\/\//i.test(clean)) return

    // 直链文件下载（如 .apk / .zip / .ipa / .pdf / Releases 资产）：在 App 内带进度下载并调起系统保存面板，不跳转 Safari
    if (isDirectDownloadUrl(clean)) {
      const fileName = extractDownloadFilename(clean)
      setBusyMessage(`正在下载 ${fileName}…`)
      try {
        await downloadAndPresentFile(clean, {
          filename: fileName,
          onProgress: (p) => {
            if (!aliveRef.current) return
            const pct = Math.round(p * 100)
            setBusyMessage(pct > 0 && pct < 100 ? `正在下载 ${fileName} (${pct}%)…` : `正在下载 ${fileName}…`)
          },
        })
      } catch (e: any) {
        if (aliveRef.current) showToast("下载失败：" + String(e?.message || e), "error")
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
      return
    }

    // 优先识别 GitHub 仓内 /blob/ 文件与 /tree/ 目录链接（Markdown 文档原生阅读，代码文件原生打开）
    const blobOrTree = parseGitHubBlobOrTreeUrl(clean, fullName, readmeBranch)
    if (blobOrTree) {
      const sameRepo = blobOrTree.fullName.toLowerCase() === fullName.toLowerCase()
      if (blobOrTree.kind === "tree") {
        setNavTarget({
          kind: "tree_dir",
          fullName: blobOrTree.fullName,
          branch: blobOrTree.ref,
          dirPath: blobOrTree.path,
          canWrite: sameRepo ? canWrite : false,
        })
        return
      }
      if (/\.(md|markdown|mdown|mkd)$/i.test(blobOrTree.path)) {
        setNavTarget({
          kind: "markdown_doc",
          navId: ++navSeqRef.current,
          fullName: blobOrTree.fullName,
          branch: blobOrTree.ref,
          path: blobOrTree.path,
          anchor: blobOrTree.anchor,
          isPrivate: sameRepo ? Boolean(repo?.private) : false,
          canWrite: sameRepo ? canWrite : false,
        })
        return
      }
      if (/\.(png|jpe?g|gif|webp|bmp|ico|svg|hei[cf]|tiff?|avif)$/i.test(blobOrTree.path)) {
        if (!showFileOpening(`正在加载图片 ${blobOrTree.path.split("/").pop() || ""}…`)) return
        try {
          const dataUrl = await loadRepoImageDataUrl(blobOrTree.fullName, blobOrTree.ref, blobOrTree.path)
          if (aliveRef.current) {
            setBusyMessage(null)
            setPreviewImage({ id: ++previewSeqRef.current, url: dataUrl })
          }
          return
        } catch {
          if (aliveRef.current) setBusyMessage(null)
        }
      }
      if (!showFileOpening(`正在读取 ${blobOrTree.path.split("/").pop() || blobOrTree.path}…`)) return
      try {
        const loaded = await loadRepoTextFile(blobOrTree.fullName, blobOrTree.ref, blobOrTree.path)
        if (!aliveRef.current) return
        setNavTarget({
          kind: "editor",
          navId: ++navSeqRef.current,
          fullName: blobOrTree.fullName,
          branch: blobOrTree.ref,
          file: loaded,
          readOnly: !(sameRepo && canWrite && hasToken()),
          isReadme: false,
        })
        return
      } catch (e: any) {
        if (aliveRef.current) showToast("读取文件失败：" + String(e?.message || e), "error")
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
    }

    // GitHub 各类页面链接优先在应用内原生推入
    const parsed = parseGitHubShareInput(clean)
    if (parsed) {
      switch (parsed.kind) {
        case "issues_new":
          await handleOpenIssueTemplate(parsed)
          return
        case "issues_list":
          setNavTarget({ kind: "work_list", fullName: parsed.fullName, initialKind: 0 })
          return
        case "pulls_list":
          setNavTarget({ kind: "work_list", fullName: parsed.fullName, initialKind: 1 })
          return
        case "issue_or_pr":
          setNavTarget({ kind: "issue_or_pr", fullName: parsed.fullName, number: parsed.number })
          return
        case "commit":
          setNavTarget({ kind: "commit", fullName: parsed.fullName, sha: parsed.sha })
          return
        case "releases":
          setNavTarget({ kind: "releases", fullName: parsed.fullName })
          return
        case "actions":
          setNavTarget({ kind: "actions", fullName: parsed.fullName })
          return
        case "discussions":
          setNavTarget({ kind: "discussions", fullName: parsed.fullName, number: parsed.number })
          return
        case "branches_tags":
          setNavTarget({ kind: "branches_tags", fullName: parsed.fullName, tab: parsed.tab })
          return
        case "gist":
          setNavTarget({ kind: "gist", gistId: parsed.gistId })
          return
        case "profile":
          setNavTarget({ kind: "owner", login: parsed.login })
          return
        case "topic":
          setNavTarget({ kind: "topic", topic: parsed.topic })
          return
        case "repo":
          if (
            !/\/(?:blob|tree|raw|wiki|compare|pulls|issues)\b/i.test(clean) &&
            parsed.fullName.toLowerCase() !== fullName.toLowerCase()
          ) {
            setNavTarget({ kind: "repo", fullName: parsed.fullName })
            return
          }
          break
      }
    }
    if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
      void Safari.openURL(clean)
    }
  }

  const readmeBranch = branch || repo?.defaultBranch || "HEAD"
  const readmeHeadings = useMemo(
    () => (readmeHtml?.html ? extractReadmeHeadings(readmeHtml.html) : []),
    [readmeHtml?.html]
  )

  return (
    <List
      scrollContentBackground="hidden"
      background={<ListBackdrop />}
      tint={BRANCH.accent}
      navigationTitle={displayTitle}
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
      tabBarVisibility="hidden"
      onAppear={handleAppear}
      refreshable={() => loadAll(branch, false, true)}
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} dimBackground={!openingFile} /> }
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
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget?.kind === "repo" ? (
          <RepoDetailPage key={navTarget.fullName} fullName={navTarget.fullName} />
        ) : navTarget?.kind === "owner" ? (
          <MemberProfilePage
            key={navTarget.login}
            login={navTarget.login}
            initialAvatarUrl={navTarget.avatarUrl}
            renderRepoDestination={renderMemberRepoDestination}
          />
        ) : navTarget?.kind === "topic" ? (
          <TopicSearchReposPage
            key={navTarget.topic}
            topic={navTarget.topic}
            renderRepoDestination={renderMemberRepoDestination}
          />
        ) : navTarget?.kind === "issue_or_pr" ? (
          <GitHubItemDetailPage
            key={`${navTarget.fullName}-${navTarget.number}`}
            fullName={navTarget.fullName}
            number={navTarget.number}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : undefined}
          />
        ) : navTarget?.kind === "commit" ? (
          <CommitDetailPage
            key={`${navTarget.fullName}-${navTarget.sha}`}
            fullName={navTarget.fullName}
            sha={navTarget.sha}
          />
        ) : navTarget?.kind === "releases" ? (
          <ReleasesPage
            key={`${navTarget.fullName}-rel`}
            fullName={navTarget.fullName}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : undefined}
          />
        ) : navTarget?.kind === "actions" ? (
          <ActionsPage
            key={`${navTarget.fullName}-act`}
            fullName={navTarget.fullName}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : undefined}
          />
        ) : navTarget?.kind === "discussions" ? (
          <DiscussionsPage
            key={`${navTarget.fullName}-disc-${navTarget.number ?? 0}`}
            fullName={navTarget.fullName}
            initialNumber={navTarget.number}
          />
        ) : navTarget?.kind === "branches_tags" ? (
          <BranchesTagsPage
            key={`${navTarget.fullName}-bt-${navTarget.tab ?? "branches"}`}
            fullName={navTarget.fullName}
            defaultBranch={
              navTarget.fullName.toLowerCase() === fullName.toLowerCase()
                ? repo?.defaultBranch || branch || undefined
                : undefined
            }
            initialTab={navTarget.tab}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : undefined}
            canAdmin={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canAdmin : undefined}
            onDefaultBranchChanged={
              navTarget.fullName.toLowerCase() === fullName.toLowerCase()
                ? (nextDef) => {
                    deleteRepoSnapshot(fullName)
                    if (repo) {
                      const updated = { ...repo, defaultBranch: nextDef }
                      branchRef.current = nextDef
                      patchView({ repo: updated, branch: nextDef })
                      onRepoUpdated?.(updated)
                    }
                    void loadAll(nextDef, false, true)
                  }
                : undefined
            }
          />
        ) : navTarget?.kind === "gist" ? (
          <GistDetailPage key={navTarget.gistId} gistId={navTarget.gistId} />
        ) : navTarget?.kind === "markdown_doc" ? (
          <RepoMarkdownDocPage
            key={`md-${navTarget.navId}-${navTarget.fullName}-${navTarget.path}-${navTarget.anchor || ""}`}
            fullName={navTarget.fullName}
            branch={navTarget.branch}
            filePath={navTarget.path}
            preloadedHtml={navTarget.preloadedHtml}
            initialAnchor={navTarget.anchor}
            isPrivate={navTarget.isPrivate}
            canWrite={navTarget.canWrite}
            renderGitHubRoute={(target: GitHubRouteTarget) => {
              switch (target.kind) {
                case "repo":
                  return <RepoDetailPage key={target.fullName} fullName={target.fullName} />
                case "profile":
                  return (
                    <MemberProfilePage
                      key={target.login}
                      login={target.login}
                      renderRepoDestination={renderMemberRepoDestination}
                    />
                  )
                case "topic":
                  return (
                    <TopicSearchReposPage
                      key={target.topic}
                      topic={target.topic}
                      renderRepoDestination={renderMemberRepoDestination}
                    />
                  )
                case "commit":
                  return <CommitDetailPage key={`${target.fullName}-${target.sha}`} fullName={target.fullName} sha={target.sha} />
                case "releases":
                  return <ReleasesPage key={`${target.fullName}-rel`} fullName={target.fullName} />
                case "actions":
                  return <ActionsPage key={`${target.fullName}-act`} fullName={target.fullName} />
                case "discussions":
                  return <DiscussionsPage key={`${target.fullName}-disc-${target.number ?? 0}`} fullName={target.fullName} initialNumber={target.number} />
                case "branches_tags":
                  return <BranchesTagsPage key={`${target.fullName}-bt-${target.tab ?? "branches"}`} fullName={target.fullName} initialTab={target.tab} />
                case "gist":
                  return <GistDetailPage key={target.gistId} gistId={target.gistId} />
                default:
                  return null
              }
            }}
          />
        ) : navTarget?.kind === "editor" ? (
          <GitHubFileEditor
            key={`editor-${navTarget.navId}-${navTarget.fullName}-${navTarget.file.path}-${navTarget.file.sha}`}
            fullName={navTarget.fullName}
            branch={navTarget.branch}
            file={navTarget.file}
            readOnly={navTarget.readOnly}
            onClose={() => setNavTarget(null)}
            onSaved={() => {
              const shouldRefreshReadme = navTarget.isReadme
              if (shouldRefreshReadme) {
                void handleRetryReadme()
              }
              showToast("文件已更新", "success")
            }}
          />
        ) : navTarget?.kind === "tree_dir" ? (
          <GitHubFilesPage
            key={`${navTarget.fullName}-${navTarget.branch}-${navTarget.dirPath}`}
            fullName={navTarget.fullName}
            initialBranch={navTarget.branch}
            dirPath={navTarget.dirPath}
            canWrite={navTarget.canWrite}
          />
        ) : navTarget?.kind === "work_list" ? (
          <GitHubWorkPage
            key={`${navTarget.fullName}-work-${navTarget.initialKind}`}
            fullName={navTarget.fullName}
            initialKind={navTarget.initialKind}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : false}
          />
        ) : navTarget?.kind === "advanced_settings" ? (
          <RepoAdvancedSettingsPage
            key={`${navTarget.fullName}-adv-settings`}
            fullName={navTarget.fullName}
            canAdmin={navTarget.canAdmin}
            isArchived={Boolean(repo?.archived)}
          />
        ) : <Text />,
      }}
      fullScreenCover={{
        isPresented: previewImage !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            setPreviewImage(null)
          }
        },
        content: previewImage ? (
          <ImageViewer
            key={previewImage.id}
            sessionId={previewImage.id}
            url={previewImage.url}
            onClose={() => setPreviewImage(null)}
          />
        ) : <></>,
      }}
      sheet={{
        isPresented: showEditDesc || issueDraft !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            if (!descSaving) {
              setShowEditDesc(false)
              setDescError(null)
            }
            if (!issueSaving) {
              setIssueDraft(null)
              setIssueError(null)
            }
          }
        },
        content: issueDraft ? (
          <CreateIssueSheet
            key={`${issueDraft.fullName}-${issueDraft.navTitle}-${issueDraft.title}`}
            navigationTitle={issueDraft.navTitle}
            initialTitle={issueDraft.title}
            initialBody={issueDraft.body}
            guideText={issueDraft.guideText}
            busy={issueSaving}
            error={issueError}
            onCancel={() => { setIssueDraft(null); setIssueError(null) }}
            onConfirm={(t, b) => void handleCreateIssueFromLink(t, b)}
          />
        ) : showEditDesc ? (
          <EditRepoDescriptionSheet
            key={`edit-desc-${descSheetSession.id}`}
            repoTitle={repo?.fullName || fullName}
            initialDescription={descSheetSession.initial}
            busy={descSaving}
            error={descError}
            onCancel={() => { setShowEditDesc(false); setDescError(null) }}
            onConfirm={(nextDesc) => void handleSaveDescription(nextDesc)}
          />
        ) : <Text />,
      }}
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
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: (
          <Menu title="更多" systemImage="ellipsis">
            <Button
              title={starred ? "取消星标" : "点星标"}
              systemImage={starred ? "star.slash" : "star"}
              action={() => void handleToggleStar()}
            />
            {!isOwnRepo ? (
              <Button
                title="Fork 仓库"
                systemImage="arrow.triangle.branch"
                action={() => void handleForkRepo()}
              />
            ) : null}
            <Button
              title={pinned ? "取消置顶" : "置顶仓库"}
              systemImage={pinned ? "pin.slash" : "pin"}
              action={handleTogglePin}
            />
            {canAdmin ? (
              <>
                {!repo?.archived ? (
                  <>
                    <Button
                      title="修改仓库简介"
                      systemImage="pencil"
                      action={() => handleEditDescription()}
                      disabled={!repo}
                    />
                    <Button
                      title="编辑官网链接"
                      systemImage="safari"
                      action={() => void handleEditHomepage()}
                      disabled={!repo}
                    />
                    <Button
                      title="编辑 Topics 标签"
                      systemImage="number"
                      action={() => void handleEditTopics()}
                      disabled={!repo}
                    />
                    <Button
                      title="重命名仓库"
                      systemImage="character.cursor.ibeam"
                      action={() => void handleRenameRepo()}
                      disabled={!repo}
                    />
                    <Button
                      title={repo?.private ? "设为公开仓库" : "设为私有仓库"}
                      systemImage={repo?.private ? "globe" : "lock"}
                      action={() => void handleToggleVisibility()}
                      disabled={!repo}
                    />
                  </>
                ) : null}
                <Button
                  title={repo?.archived ? "取消归档仓库" : "归档仓库（只读）"}
                  systemImage={repo?.archived ? "archivebox.fill" : "archivebox"}
                  action={() => void handleToggleArchive()}
                  disabled={!repo}
                />
              </>
            ) : null}
            <Button
              title="复制 GitHub 链接"
              systemImage="link"
              action={async () => {
                await Pasteboard.setString(webUrl)
                showToast("已复制链接", "success")
              }}
            />
            {canAdmin && hasToken() ? (
              <Button
                title="高级设置与安全中心"
                systemImage="gearshape.2"
                action={() => setNavTarget({ kind: "advanced_settings", fullName, canAdmin })}
              />
            ) : null}
            <Button
              title="在浏览器中打开"
              systemImage="safari"
              action={() => {
                if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(webUrl)
                }
              }}
            />
            {canAdmin ? (
              <Button
                title="删除仓库"
                systemImage="trash"
                role="destructive"
                action={() => setShowDeleteAlert(true)}
              />
            ) : null}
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
        <VStack alignment="leading" spacing={9} padding={{ vertical: 6 }}
          listRowBackground={<RoundedRectangle cornerRadius={25} fill={BRANCH.hero} />}
        >
          <HStack alignment="top" spacing={11}>
            <Button
              buttonStyle="plain"
              action={() => {
                const owner = repo?.ownerLogin || fullName.split("/")[0] || ""
                if (owner) setNavTarget({ kind: "owner", login: owner, avatarUrl: repo?.ownerAvatarUrl })
              }}
            >
              <AvatarView url={repo?.ownerAvatarUrl} size={38} />
            </Button>
            <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Button
                buttonStyle="plain"
                action={() => {
                  const owner = repo?.ownerLogin || fullName.split("/")[0] || ""
                  if (owner) setNavTarget({ kind: "owner", login: owner, avatarUrl: repo?.ownerAvatarUrl })
                }}
              >
                <HStack alignment="center" spacing={3}>
                  <Text font={12} fontWeight="medium" foregroundStyle={BRANCH.heroMuted} lineLimit={1}>
                    {repo?.ownerLogin || fullName.split("/")[0]}
                  </Text>
                  <Image
                    systemName="chevron.right"
                    font={9}
                    fontWeight="semibold"
                    foregroundStyle={BRANCH.heroMuted}
                  />
                </HStack>
              </Button>
              <Text font={22} fontWeight="bold" foregroundStyle={BRANCH.heroInk} lineLimit={2} minimumScaleFactor={0.75}>
                {displayTitle}
              </Text>
            </VStack>
            <VStack padding={{ top: -6, trailing: -8 }}>
              <StackArt width={64} />
            </VStack>
          </HStack>

          {repo?.fork && repo.parent?.fullName ? (
            <HStack alignment="center" spacing={8}>
              <Button
                buttonStyle="plain"
                action={() => setNavTarget({ kind: "repo", fullName: repo.parent!.fullName })}
              >
                <HStack alignment="center" spacing={4}>
                  <ForkIcon size={11} />
                  <Text font={13} foregroundStyle={BRANCH.heroMuted} lineLimit={1}>
                    复刻自
                  </Text>
                  <Text font={13} fontWeight="medium" foregroundStyle={BRANCH.heroInk} lineLimit={1}>
                    {repo.parent.fullName}
                  </Text>
                </HStack>
              </Button>
              <Spacer minLength={4} />
              {canWrite && hasToken() && forkStatus && forkStatus.behindBy > 0 ? (
                <Button
                  buttonStyle="plain"
                  disabled={syncingFork}
                  action={() => void handleSyncFork()}
                >
                  <HStack
                    alignment="center"
                    spacing={4}
                    padding={{ horizontal: 9, vertical: 4 }}
                    background={<Capsule fill={BADGE_BG.blue} />}
                    fixedSize
                  >
                    <Image systemName="arrow.triangle.2.circlepath" font={10} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
                    <Text font={11} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                      {syncingFork ? "同步中…" : `同步上游 (${forkStatus.behindBy})`}
                    </Text>
                  </HStack>
                </Button>
              ) : null}
            </HStack>
          ) : null}

          {repo?.archived ? (
            <MetaPill
              text="已归档（只读）"
              icon="archivebox.fill"
              fgColor={COLOR_ORANGE}
              bgColor={BADGE_BG.orange}
            />
          ) : null}

          {repo?.description ? (
            <Text font={14} foregroundStyle={BRANCH.heroInk}>
              {repo.description}
            </Text>
          ) : null}

          {repo?.homepage && /^https?:\/\//i.test(repo.homepage.trim()) ? (
            <Button
              buttonStyle="plain"
              action={() => {
                if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(repo.homepage!.trim())
                }
              }}
            >
              <HStack alignment="center" spacing={5}>
                <Image systemName="link" font={12} foregroundStyle={COLOR_ACCENT} />
                <Text font={13} fontWeight="medium" foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                  {repo.homepage.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "")}
                </Text>
              </HStack>
            </Button>
          ) : null}

          {repo?.topics && repo.topics.length > 0 ? (() => {
            const screenWidth = typeof Device !== "undefined" ? (Device.screen?.width ?? 393) : 393
            const cardContentWidth = Math.max(220, screenWidth - 72)
            const rows = packTopicRows(repo.topics, cardContentWidth, 18, 6)
            return (
              <VStack alignment="leading" spacing={6}>
                {rows.map((row, rIdx) => (
                  <HStack key={`topic-row-${rIdx}`} alignment="center" spacing={6}>
                    {row.map((topic) => (
                      <Button
                        key={topic}
                        buttonStyle="plain"
                        action={() => setNavTarget({ kind: "topic", topic })}
                      >
                        <ZStack alignment="center" background={<Capsule fill={BADGE_BG.blue} />} fixedSize>
                          <Text
                            font={11}
                            fontWeight="medium"
                            foregroundStyle={COLOR_ACCENT}
                            lineLimit={1}
                            padding={{ horizontal: 9, vertical: 3.5 }}
                          >
                            {topic}
                          </Text>
                        </ZStack>
                      </Button>
                    ))}
                  </HStack>
                ))}
              </VStack>
            )
          })() : null}

          <HStack alignment="center" spacing={8} padding={{ top: 2 }} frame={{ maxWidth: "infinity" }}>
            <Button
              buttonStyle="plain"
              frame={{ maxWidth: "infinity" }}
              action={() => void handleToggleStar()}
            >
              <HStack
                alignment="center"
                spacing={0}
                padding={{ horizontal: 6 }}
                frame={{ maxWidth: "infinity", height: 36, alignment: "center" }}
                background={
                  <RoundedRectangle
                    cornerRadius={18}
                    fill={starred ? BADGE_BG.orange : BRANCH.glass}
                  />
                }
                overlay={
                  <RoundedRectangle
                    cornerRadius={18}
                    stroke={{
                      shapeStyle: starred ? BADGE_BG.pillBorderStar : BADGE_BG.pillBorderIdle,
                      strokeStyle: { lineWidth: 1 },
                    }}
                  />
                }
              >
                <Spacer minLength={0} />
                <HStack alignment="center" spacing={5}>
                  <Image
                    systemName={starred ? "star.fill" : "star"}
                    font={13}
                    fontWeight="semibold"
                    foregroundStyle={starred ? BRANCH.gold : BRANCH.heroInk}
                  />
                  <Text
                    font={13}
                    fontWeight="semibold"
                    foregroundStyle={starred ? BRANCH.gold : BRANCH.heroInk}
                    lineLimit={1}
                    minimumScaleFactor={0.78}
                  >
                    {`${starred ? "已星标" : "Star"} · ${formatCompactCount(repo?.stargazersCount)}`}
                  </Text>
                </HStack>
                <Spacer minLength={0} />
              </HStack>
            </Button>

            <Button
              buttonStyle="plain"
              frame={{ maxWidth: "infinity" }}
              action={() => void handleForkRepo()}
            >
              <HStack
                alignment="center"
                spacing={0}
                padding={{ horizontal: 6 }}
                frame={{ maxWidth: "infinity", height: 36, alignment: "center" }}
                background={<RoundedRectangle cornerRadius={18} fill={BRANCH.glass} />}
                overlay={
                  <RoundedRectangle
                    cornerRadius={18}
                    stroke={{
                      shapeStyle: BADGE_BG.pillBorderIdle,
                      strokeStyle: { lineWidth: 1 },
                    }}
                  />
                }
              >
                <Spacer minLength={0} />
                <HStack alignment="center" spacing={5}>
                  <ForkIcon size={13} lightColor={BRANCH.ink.light} darkColor={BRANCH.ink.dark} />
                  <Text
                    font={13}
                    fontWeight="semibold"
                    foregroundStyle={BRANCH.heroInk}
                    lineLimit={1}
                    minimumScaleFactor={0.78}
                  >
                    {`Fork · ${formatCompactCount(repo?.forksCount)}`}
                  </Text>
                </HStack>
                <Spacer minLength={0} />
              </HStack>
            </Button>

            {hasToken() ? (
              <Menu
                label={
                  <ZStack
                    alignment="center"
                    frame={{ width: 36, height: 36 }}
                    background={
                      <RoundedRectangle
                        cornerRadius={18}
                        fill={subscription === "all" ? BADGE_BG.blue : BRANCH.glass}
                      />
                    }
                    overlay={
                      <RoundedRectangle
                        cornerRadius={18}
                        stroke={{
                          shapeStyle:
                            subscription === "all"
                              ? CARD_BORDER.pillStar
                              : BADGE_BG.pillBorderIdle,
                          strokeStyle: { lineWidth: 1 },
                        }}
                      />
                    }
                    fixedSize
                  >
                    <Image
                      systemName={
                        subscription === "all"
                          ? "bell.badge.fill"
                          : subscription === "ignored"
                            ? "bell.slash"
                            : "bell"
                      }
                      font={14}
                      fontWeight="semibold"
                      foregroundStyle={subscription === "all" ? COLOR_ACCENT : COLOR_LABEL}
                    />
                  </ZStack>
                }
              >
                <Button
                  title={subscription === "all" ? "✓ 接收全部动态" : "接收全部动态"}
                  systemImage="bell.badge"
                  disabled={subBusy}
                  action={() => void handleChangeSubscription("all")}
                />
                <Button
                  title={subscription === "participating" ? "✓ 仅参与和提及" : "仅参与和提及"}
                  systemImage="bell"
                  disabled={subBusy}
                  action={() => void handleChangeSubscription("participating")}
                />
                <Button
                  title={subscription === "ignored" ? "✓ 忽略此仓库" : "忽略此仓库"}
                  systemImage="bell.slash"
                  disabled={subBusy}
                  action={() => void handleChangeSubscription("ignored")}
                />
              </Menu>
            ) : null}
          </HStack>

          <HStack alignment="center" spacing={8}>
            {repo ? (
              <MetaPill
                text={repo.private ? "私有" : "公开"}
                icon={repo.private ? "lock.fill" : "globe"}
                fgColor={repo.private ? COLOR_PURPLE : COLOR_GREEN}
                bgColor={repo.private ? BADGE_BG.purple : BADGE_BG.green}
              />
            ) : null}
            {repo?.language ? (
              <LanguageDot language={repo.language} fontSize={12} dotSize={8} />
            ) : null}
            <Spacer />
            {refreshing ? (
              <Text font={11} foregroundStyle={BRANCH.heroMuted}>刷新中…</Text>
            ) : repo?.pushedAt || repo?.updatedAt ? (
              <Text font={11} foregroundStyle={BRANCH.heroMuted}>
                更新于 {relativeTime(repo.pushedAt || repo.updatedAt)}
              </Text>
            ) : null}
          </HStack>
        </VStack>
      </Section>

      <Section header={<Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>代码</Text>}>
        <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
          <ZStack
            alignment="center"
            frame={{ width: 32, height: 32 }}
            background={<RoundedRectangle cornerRadius={8} fill={BADGE_BG.blue} />}
            fixedSize
          >
            <Image systemName="arrow.triangle.branch" font={14} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
          </ZStack>
          {branches.length > 0 ? (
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
          ) : (
            <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
              <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL}>当前分支</Text>
              <Spacer />
              <Text font={14} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {branch || repo?.defaultBranch || (loading ? "加载中…" : "—")}
              </Text>
            </HStack>
          )}
        </HStack>

        <NavigationLink
          destination={
            <GitHubFilesPage
              fullName={fullName}
              initialBranch={branch || repo?.defaultBranch || ""}
              canWrite={canWrite}
            />
          }
        >
          <NavItemRow
            icon="folder"
            title="代码与文件"
            trailing={branch || repo?.defaultBranch || ""}
            fgColor={COLOR_ACCENT}
            bgColor={BADGE_BG.blue}
          />
        </NavigationLink>

        <NavigationLink
          destination={
            <BranchesTagsPage
              fullName={fullName}
              defaultBranch={repo?.defaultBranch || branch || "main"}
              canWrite={canWrite}
              canAdmin={canAdmin}
              onDefaultBranchChanged={(nextDef) => {
                deleteRepoSnapshot(fullName)
                if (repo) {
                  const updated = { ...repo, defaultBranch: nextDef }
                  branchRef.current = nextDef
                  patchView({ repo: updated, branch: nextDef })
                  onRepoUpdated?.(updated)
                }
                void loadAll(nextDef, false, true)
              }}
            />
          }
        >
          <NavItemRow
            icon="arrow.triangle.branch"
            title="分支与标签"
            trailing={branches.length > 0 ? `${branches.length} 个分支` : undefined}
            fgColor={COLOR_PURPLE}
            bgColor={BADGE_BG.purple}
          />
        </NavigationLink>

        <NavigationLink
          destination={<RemoteCommitsPage fullName={fullName} branch={branch || repo?.defaultBranch || ""} />}
        >
          <NavItemRow
            icon="clock.arrow.circlepath"
            title="提交历史"
            trailing={commitsTrailing}
            fgColor={BRANCH.accent}
            bgColor={BADGE_BG.green}
          />
        </NavigationLink>
      </Section>

      <Section header={<Text font={16} fontWeight="bold" foregroundStyle={BRANCH.ink}>项目动态</Text>}>
        <NavigationLink destination={<GitHubWorkPage fullName={fullName} initialKind={0} canWrite={canWrite} />}>
          <NavItemRow
            icon="smallcircle.filled.circle"
            title="Issues"
            trailing={issuesTrailing}
            fgColor={COLOR_GREEN}
            bgColor={BADGE_BG.green}
          />
        </NavigationLink>

        <NavigationLink destination={<GitHubWorkPage fullName={fullName} initialKind={1} canWrite={canWrite} />}>
          <NavItemRow
            icon="arrow.triangle.merge"
            title="Pull Requests"
            trailing={pullsTrailing}
            fgColor={BRANCH.purple}
            bgColor={BADGE_BG.purple}
          />
        </NavigationLink>

        <NavigationLink destination={<ActionsPage fullName={fullName} canWrite={canWrite} />}>
          <NavItemRow
            icon="play.circle.fill"
            title="Actions"
            subtitle={actionsSubtitle}
            trailingNode={
              runBrief || summary?.actionsTotalCount != null ? (
                <HStack alignment="center" spacing={5}>
                  {runBrief ? (
                    <Image systemName={runBrief.icon} font={13} foregroundStyle={runBrief.color} />
                  ) : null}
                  {summary?.actionsTotalCount != null ? (
                    <Text font={14} foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {String(summary.actionsTotalCount)}
                    </Text>
                  ) : null}
                </HStack>
              ) : undefined
            }
            fgColor={COLOR_ORANGE}
            bgColor={BADGE_BG.orange}
          />
        </NavigationLink>

        <NavigationLink
          destination={
            <ReleasesPage
              fullName={fullName}
              canWrite={canWrite}
              defaultBranch={branch || repo?.defaultBranch || "main"}
            />
          }
        >
          <NavItemRow
            icon="tag.fill"
            title="Releases"
            subtitle={latestReleaseSubtitle}
            trailing={releasesTrailing}
            fgColor={COLOR_RED}
            bgColor={BADGE_BG.red}
          />
        </NavigationLink>

        {!moreExpanded ? (
          <Button
            buttonStyle="plain"
            action={handleExpandMore}
            contentShape={{ kind: "interaction", shape: "rect" }}
          >
            <NavItemRow
              icon="ellipsis"
              title="更多"
              trailingNode={
                <Image
                  systemName="chevron.down"
                  font={12}
                  fontWeight="semibold"
                  foregroundStyle={COLOR_SECONDARY_LABEL}
                />
              }
              fgColor={COLOR_SECONDARY_LABEL}
              bgColor={BADGE_BG.gray}
            />
          </Button>
        ) : null}

        {moreExpanded ? (
          <NavigationLink
            destination={
              <RepoContributorsPage
                fullName={fullName}
                renderRepoDestination={renderMemberRepoDestination}
              />
            }
          >
            <NavItemRow
              icon="person.2.fill"
              title="贡献者"
              trailing={contributorsCount != null ? String(contributorsCount) : undefined}
              fgColor={COLOR_ORANGE}
              bgColor={BADGE_BG.orange}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded ? (
          <NavigationLink
            destination={
              <RepoStargazersPage
                fullName={fullName}
                renderRepoDestination={renderMemberRepoDestination}
              />
            }
          >
            <NavItemRow
              icon="star.fill"
              title="星标用户"
              trailing={repo?.stargazersCount != null ? String(repo.stargazersCount) : undefined}
              fgColor={COLOR_ORANGE}
              bgColor={BADGE_BG.orange}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded ? (
          <NavigationLink
            destination={
              <RepoWatchersPage
                fullName={fullName}
                renderRepoDestination={renderMemberRepoDestination}
              />
            }
          >
            <NavItemRow
              icon="eye.fill"
              title="关注者"
              trailing={repo?.subscribersCount != null ? String(repo.subscribersCount) : undefined}
              fgColor={BRANCH.gold}
              bgColor={BADGE_BG.amber}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded ? (
          <NavigationLink
            destination={
              <RepoForksPage
                fullName={fullName}
                renderRepoDestination={renderMemberRepoDestination}
              />
            }
          >
            <NavItemRow
              icon="arrow.triangle.branch"
              iconNode={<ForkIcon size={15} lightColor={BRANCH.accent.light} darkColor={BRANCH.accent.dark} />}
              title="Fork 列表"
              trailing={repo?.forksCount != null ? String(repo.forksCount) : undefined}
              fgColor={COLOR_GREEN}
              bgColor={BADGE_BG.green}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded && (canAdmin || canWrite) && hasToken() ? (
          <NavigationLink
            destination={
              <RepoAdvancedSettingsPage
                fullName={fullName}
                canAdmin={canAdmin}
                isArchived={Boolean(repo?.archived)}
              />
            }
          >
            <NavItemRow
              icon="shield.lefthalf.filled"
              title="高级设置与安全"
              fgColor={COLOR_PURPLE}
              bgColor={BADGE_BG.purple}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded && hasLicense ? (
          <NavigationLink
            destination={<RepoLicensePage fullName={fullName} initialTitle={licenseLabel} />}
          >
            <NavItemRow
              icon="scale.3d"
              title="许可"
              trailing={licenseLabel}
              fgColor={COLOR_RED}
              bgColor={BADGE_BG.red}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded && hasToken() ? (
          <NavigationLink destination={<DiscussionsPage fullName={fullName} />}>
            <NavItemRow
              icon="bubble.left.and.bubble.right.fill"
              title="Discussions"
              fgColor={COLOR_PURPLE}
              bgColor={BADGE_BG.purple}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded && canWrite && hasToken() ? (
          <NavigationLink destination={<RepoTrafficPage fullName={fullName} />}>
            <NavItemRow
              icon="chart.bar.fill"
              title="流量统计（近 14 天）"
              fgColor={COLOR_ACCENT}
              bgColor={BADGE_BG.blue}
            />
          </NavigationLink>
        ) : null}

        {moreExpanded && languages.length > 0 ? (
          <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
            <HStack alignment="center" spacing={2} frame={{ maxWidth: "infinity", height: 8 }}>
              {languages.slice(0, 6).map((lang) => (
                <RoundedRectangle
                  key={lang.name}
                  cornerRadius={3}
                  fill={languageColor(lang.name) as any}
                  frame={{ width: Math.max(8, Math.round(lang.percent * 2.8)), height: 8 }}
                />
              ))}
              <Spacer minLength={0} />
            </HStack>
            <VStack alignment="leading" spacing={4}>
              {[languages.slice(0, 2), languages.slice(2, 4)]
                .filter((row) => row.length > 0)
                .map((row, rowIdx) => (
                  <HStack key={`lrow-${rowIdx}`} alignment="center" spacing={14}>
                    {row.map((lang) => (
                      <HStack key={`lbl-${lang.name}`} alignment="center" spacing={4}>
                        <Circle fill={languageColor(lang.name) as any} frame={{ width: 7, height: 7 }} />
                        <Text font={11} foregroundStyle={COLOR_LABEL} lineLimit={1}>{lang.name}</Text>
                        <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>{lang.percent}%</Text>
                      </HStack>
                    ))}
                  </HStack>
                ))}
            </VStack>
          </VStack>
        ) : null}

        {moreExpanded && !hasLicense ? (
          <NavItemRow
            icon="scale.3d"
            title="许可"
            trailing="无"
            fgColor={COLOR_RED}
            bgColor={BADGE_BG.red}
          />
        ) : null}
      </Section>

      <Section
        header={
          <HStack alignment="center" spacing={6}>
            <Image systemName="doc.text" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
            <Text font={13} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} textCase={null}>
              {readmeHtml?.path || "README.md"}
            </Text>
            <Spacer />
            {readmeHtml && readmeHeadings.length > 0 ? (
              <Menu
                label={
                  <Image
                    systemName="list.bullet"
                    font={13}
                    fontWeight="medium"
                    foregroundStyle={COLOR_SECONDARY_LABEL}
                    padding={{ horizontal: 4, vertical: 2 }}
                  />
                }
              >
                {readmeHeadings.map((h, idx) => (
                  <Button
                    key={`${h.id}-${idx}`}
                    title={`${h.level === 2 ? "  " : h.level === 3 ? "    " : ""}${h.text}`}
                    action={() => handleJumpToReadmeAnchor(h.id)}
                  />
                ))}
              </Menu>
            ) : null}
            {readmeHtml ? (
              <Button
                buttonStyle="plain"
                action={() => void handleOpenReadmeSource(canWrite && hasToken() ? false : true)}
              >
                <Image
                  systemName={canWrite && hasToken() ? "pencil" : "doc.plaintext"}
                  font={13}
                  fontWeight="medium"
                  foregroundStyle={COLOR_SECONDARY_LABEL}
                  padding={{ horizontal: 4, vertical: 2 }}
                />
              </Button>
            ) : null}
          </HStack>
        }
      >
        {(readmeLoading && !readmeHtml) || (readmeHtml && !readmeRenderReady) ? (
          <HStack spacing={8} padding={{ vertical: 4 }}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>读取 README…</Text>
          </HStack>
        ) : readmeHtml ? (
          <GitHubReadmeWebView
            html={readmeHtml.html}
            fullName={fullName}
            branch={readmeBranch}
            readmePath={readmeHtml.path}
            isPrivate={Boolean(repo?.private)}
            onImageTap={(url) => void handleTapReadmeImage(url)}
            onLinkTap={(url) => void handleTapReadmeLink(url)}
            onCodeCopy={() => showToast("已复制代码", "success")}
            onAnchorCopy={() => showToast("已复制章节链接", "success")}
            onAnchorTap={handleJumpToReadmeAnchor}
          />
        ) : readmeError ? (
          <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
            <Text font={13} foregroundStyle={COLOR_RED}>
              README 读取失败：{readmeError}
            </Text>
            <Button
              buttonStyle="bordered"
              action={() => void handleRetryReadme()}
            >
              <HStack alignment="center" spacing={5}>
                <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" />
                <Text font={13} fontWeight="medium">重新加载 README</Text>
              </HStack>
            </Button>
          </VStack>
        ) : (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该分支暂无 README 文件</Text>
        )}
      </Section>
    </List>
  )
}
