/**
 * pages/GitHubItemDetailPage.tsx - Issue / Pull Request 完整详情与交互页（v2.0）
 *
 * 支持查看正文与评论、发表新评论、关闭/重新打开；
 * 对 Pull Request 额外支持原生液态玻璃分段切换「讨论 / 文件改动（DiffViewer）」与一键合并 PR（Merge / Squash / Rebase）。
 */

import {
  Button,
  Capsule,
  Circle,
  HStack,
  Image,
  List,
  Menu,
  NavigationLink,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { CHANGE } from "../constants/diffColors"
import type {
  GitHubActor,
  GitHubComment,
  GitHubCommitFile,
  GitHubCommitSummary,
  GitHubIssueItem,
  GitHubLabel,
  GitHubMilestone,
  GitHubPullCheckItem,
  GitHubPullReview,
  GitHubPullReviewComment,
  GitHubPullReviewEvent,
  GitHubReaction,
  GitHubReactionContent,
} from "../types/github"
import {
  addCommentReaction,
  addIssueComment,
  addIssueReaction,
  createRepoLabel,
  deleteCommentReaction,
  deleteIssueComment,
  deleteIssueReaction,
  deleteRepoBranch,
  deleteRepoLabel,
  getIssueOrPull,
  verifyMergedBranch,
  getRepo,
  listCommentReactions,
  listCommitCheckRuns,
  listIssueComments,
  listIssueReactions,
  listPullCommits,
  listPullFiles,
  listPullReviewComments,
  listPullReviews,
  listRepoAssignees,
  listRepoLabels,
  listRepoMilestones,
  lockIssue,
  markPullReadyForReview,
  mergePullRequest,
  requestPullReviewers,
  submitPullReview,
  unlockIssue,
  updateIssueAssignees,
  updateIssueComment,
  updateIssueItem,
  updateIssueMilestone,
  updateIssueState,
  updatePullRequestBranch,
} from "../api/githubApi"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { DiffViewer } from "../components/DiffViewer"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { useObservableField } from "../hooks/useObservableField"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { GitHubLabelPills } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { getVerifiedUser, guardAccount, hasToken } from "../services/authStore"
import { deleteRepoSnapshot, getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { CommitDetailPage } from "./CommitDetailPage"
import { parseUnifiedPatchToFileDiff } from "../utils/patchDiff"
import { commitTitle, relativeTime, shortOid } from "../utils/format"
import { CARD_BORDER, SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const REACTION_OPTIONS: Array<{ content: GitHubReactionContent; emoji: string; label: string }> = [
  { content: "+1", emoji: "👍", label: "赞同" },
  { content: "heart", emoji: "❤️", label: "喜欢" },
  { content: "hooray", emoji: "🎉", label: "庆祝" },
  { content: "rocket", emoji: "🚀", label: "起飞" },
  { content: "laugh", emoji: "😄", label: "大笑" },
  { content: "eyes", emoji: "👀", label: "关注" },
  { content: "-1", emoji: "👎", label: "反对" },
  { content: "confused", emoji: "😕", label: "困惑" },
]

function emojiForReaction(content: GitHubReactionContent): string {
  return REACTION_OPTIONS.find((o) => o.content === content)?.emoji || "👍"
}

function ReactionBar({
  reactions,
  currentLogin,
  canReact,
  onToggle,
}: {
  reactions: GitHubReaction[]
  currentLogin: string
  canReact: boolean
  onToggle: (content: GitHubReactionContent) => void
}) {
  const me = currentLogin.toLowerCase()
  const grouped = new Map<GitHubReactionContent, { count: number; mine: boolean }>()
  for (const r of reactions) {
    const prev = grouped.get(r.content) || { count: 0, mine: false }
    prev.count++
    if (me && r.userLogin.toLowerCase() === me) prev.mine = true
    grouped.set(r.content, prev)
  }
  const entries = Array.from(grouped.entries())
  if (entries.length === 0 && !canReact) return null

  return (
    <HStack alignment="center" spacing={6} padding={{ top: 2 }}>
      {entries.map(([content, info]) => (
        <Button
          key={content}
          buttonStyle="plain"
          disabled={!canReact}
          action={() => onToggle(content)}
        >
          <HStack
            alignment="center"
            spacing={3}
            padding={{ horizontal: 8, vertical: 3 }}
            background={<Capsule fill={info.mine ? SOFT_BG.blue : SOFT_BG.pillIdle} />}
            overlay={
              <Capsule
                stroke={{
                  shapeStyle: info.mine
                    ? CARD_BORDER.pillStar
                    : CARD_BORDER.subtle,
                  strokeStyle: { lineWidth: 0.9 },
                }}
              />
            }
            fixedSize
          >
            <Text font={12}>{emojiForReaction(content)}</Text>
            <Text
              font={11}
              fontWeight="semibold"
              foregroundStyle={info.mine ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
            >
              {String(info.count)}
            </Text>
          </HStack>
        </Button>
      ))}
      {canReact ? (
        <Menu
          label={
            <ZStack
              alignment="center"
              background={<Capsule fill={SOFT_BG.pillIdle} />}
              overlay={<Capsule stroke={{ shapeStyle: CARD_BORDER.subtle, strokeStyle: { lineWidth: 0.8 } }} />}
              fixedSize
            >
              <Image
                systemName="face.smiling"
                font={12}
                foregroundStyle={COLOR_SECONDARY_LABEL}
                padding={{ horizontal: 8, vertical: 4 }}
              />
            </ZStack>
          }
        >
          {REACTION_OPTIONS.map((opt) => (
            <Button
              key={opt.content}
              title={`${opt.emoji} ${opt.label}`}
              action={() => onToggle(opt.content)}
            />
          ))}
        </Menu>
      ) : null}
    </HStack>
  )
}

function EditItemSheet({
  kind,
  initialTitle,
  initialBody,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  kind: string
  initialTitle: string
  initialBody: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (title: string, body: string) => void
}) {
  const titleField = useObservableField(initialTitle)
  const bodyField = useObservableField(initialBody)
  return (
    <FormSheet
      navigationTitle={`编辑 ${kind}`}
      confirmTitle={busy ? "保存中…" : "保存"}
      confirmDisabled={busy || !titleField.hasValidText}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onConfirm(titleField.getValue().trim(), bodyField.getValue())}
    >
      <Section>
        <FormRow label="标题" observable={titleField.obs} prompt="输入标题" />
        <FormRow label="正文" observable={bodyField.obs} prompt="支持 Markdown" multiline />
      </Section>
    </FormSheet>
  )
}

function CreateRepoLabelSection({
  busy,
  inlineHint,
  onCreate,
}: {
  busy: boolean
  inlineHint: string | null
  onCreate: (name: string, color: string, resetName: () => void) => void
}) {
  const nameField = useObservableField("")
  const colorField = useObservableField("0969da")
  return (
    <Section
      header={<Text>新建仓库标签</Text>}
      footer={
        inlineHint ? (
          <Text foregroundStyle={inlineHint.startsWith("✓") ? COLOR_GREEN : COLOR_RED}>
            {inlineHint}
          </Text>
        ) : undefined
      }
    >
      <FormRow label="名称" observable={nameField.obs} prompt="如 enhancement" />
      <FormRow label="颜色" observable={colorField.obs} prompt="6 位 HEX，如 0969da" />
      <Button
        title="添加到仓库标签"
        action={() =>
          onCreate(nameField.getValue().trim(), colorField.getValue().trim() || "0969da", () =>
            nameField.setValue("")
          )
        }
        disabled={busy || !nameField.hasValidText}
      />
    </Section>
  )
}

function SubmitReviewSheet({
  isSelfPr,
  initialEvent,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  isSelfPr: boolean
  initialEvent: GitHubPullReviewEvent
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (event: GitHubPullReviewEvent, body: string) => void
}) {
  const [event, setEvent] = useState<GitHubPullReviewEvent>(initialEvent)
  const bodyField = useObservableField("")
  const needsBody = event === "REQUEST_CHANGES" || event === "COMMENT"
  return (
    <FormSheet
      navigationTitle="提交代码审查"
      confirmTitle={busy ? "提交中…" : "提交审查"}
      confirmDisabled={busy || (needsBody && !bodyField.hasValidText)}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onConfirm(event, bodyField.getValue())}
    >
      <Section header={<Text>审查决定</Text>}>
        {isSelfPr ? (
          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
            GitHub 不支持批准或请求修改本人发起的 PR，可发表审查评论（Comment）。
          </Text>
        ) : (
          <Picker title="操作" value={event} onChanged={(v: string) => setEvent(v as GitHubPullReviewEvent)}>
            <Text tag="APPROVE">批准（Approve）</Text>
            <Text tag="REQUEST_CHANGES">请求修改（Request changes）</Text>
            <Text tag="COMMENT">仅发表审查评论（Comment）</Text>
          </Picker>
        )}
        <FormRow
          label="意见"
          observable={bodyField.obs}
          prompt={event === "APPROVE" ? "可选：补充审查评语" : "必填：说明具体意见或修改建议"}
          multiline
        />
      </Section>
    </FormSheet>
  )
}

function sameRevision(a?: GitHubIssueItem | null, b?: GitHubIssueItem | null) {
  return !!a?.headSha && a.headSha === b?.headSha && a.number === b.number &&
    a.headRepoFullName === b.headRepoFullName && a.headRef === b.headRef &&
    a.baseRepoFullName === b.baseRepoFullName && a.baseRef === b.baseRef && a.baseSha === b.baseSha
}

export function GitHubItemDetailPage({
  fullName,
  number,
  canWrite,
  onItemChanged,
  onClose,
}: {
  fullName: string
  number: number
  canWrite?: boolean
  onItemChanged?: (updated: GitHubIssueItem) => void
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [item, setItem] = useState<GitHubIssueItem | null>(null)
  const [comments, setComments] = useState<GitHubComment[]>([])
  const [prFiles, setPrFiles] = useState<GitHubCommitFile[]>([])
  const [prFilesLoaded, setPrFilesLoaded] = useState(false)
  const [prReviewComments, setPrReviewComments] = useState<GitHubPullReviewComment[]>([])
  const [prCommits, setPrCommits] = useState<GitHubCommitSummary[]>([])
  const [prCommitsLoaded, setPrCommitsLoaded] = useState(false)
  const [prTab, setPrTab] = useState<"discussion" | "commits" | "files">("discussion")
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [issueReactions, setIssueReactions] = useState<GitHubReaction[]>([])
  const [commentReactions, setCommentReactions] = useState<Record<number, GitHubReaction[]>>({})
  const [prReviews, setPrReviews] = useState<GitHubPullReview[]>([])
  const [prChecks, setPrChecks] = useState<GitHubPullCheckItem[]>([])

  // 多功能弹窗：编辑标题正文 / 管理标签（含新建与删标签）/ 管理指派人 / 设置里程碑 / 提交 PR 代码审查
  const [sheetMode, setSheetMode] = useState<"edit" | "labels" | "assignees" | "milestone" | "review" | null>(null)
  const [editTitle, setEditTitle] = useState("")
  const [editBody, setEditBody] = useState("")
  const [repoLabels, setRepoLabels] = useState<GitHubLabel[]>([])
  const [selectedLabels, setSelectedLabels] = useState<string[]>([])
  const [repoAssignees, setRepoAssignees] = useState<GitHubActor[]>([])
  const [selectedAssignees, setSelectedAssignees] = useState<string[]>([])
  const [repoMilestones, setRepoMilestones] = useState<GitHubMilestone[]>([])
  const [selectedMilestone, setSelectedMilestone] = useState<number | null>(null)
  const [reviewEvent, setReviewEvent] = useState<GitHubPullReviewEvent>("APPROVE")
  const [sheetLoading, setSheetLoading] = useState(false)
  const [sheetSaving, setSheetSaving] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)
  const [labelInlineHint, setLabelInlineHint] = useState<string | null>(null)
  const [sheetSeq, setSheetSeq] = useState(0)

  const [resolvedCanWrite, setResolvedCanWrite] = useState<boolean | undefined>(() => {
    if (canWrite !== undefined) return canWrite
    const snap = getRepoSnapshot(fullName)
    if (snap) return canWriteRepo(snap.repo, fullName, getVerifiedUser()?.login || "")
    return undefined
  })
  const [isRepoArchived, setIsRepoArchived] = useState<boolean>(
    () => Boolean(getRepoSnapshot(fullName)?.repo?.archived)
  )
  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)
  const tabRef = useRef(prTab)
  const checkAccount = useMemo(() => guardAccount(), [])
  const reviewRevision = useRef<GitHubIssueItem | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [filesError, setFilesError] = useState<string | null>(null)
  const [commitsError, setCommitsError] = useState<string | null>(null)
  const tabRequest = useRef({ files: 0, commits: 0 })
  const pendingReactionsRef = useRef<Set<string>>(new Set())

  async function load(): Promise<GitHubIssueItem | null> {
    const seq = ++loadSeqRef.current
    setError(null)
    try {
      const [nextItem, nextComments, nextIssueReactions] = await Promise.all([
        getIssueOrPull(fullName, number),
        listIssueComments(fullName, number),
        listIssueReactions(fullName, number).catch(() => [] as GitHubReaction[]),
      ])
      if (!aliveRef.current || seq !== loadSeqRef.current) return null
      if (nextItem.isPullRequest && !sameRevision(nextItem, item)) {
        setPrFiles([])
        setPrCommits([])
        setPrFilesLoaded(false)
        setPrCommitsLoaded(false)
        setPrReviewComments([])
        setPrChecks([])
        setCheckError(null)
        setFilesError(null)
        setCommitsError(null)
      }
      setItem(nextItem)
      setComments(nextComments)
      setIssueReactions(nextIssueReactions)

      const targets = nextComments.slice(0, 8)
      if (targets.length > 0) {
        void Promise.allSettled(
          targets.map(async (c) => [c.id, await listCommentReactions(fullName, c.id)] as const)
        ).then((settled) => {
          if (!aliveRef.current || seq !== loadSeqRef.current) return
          const map: Record<number, GitHubReaction[]> = {}
          for (const res of settled) {
            if (res.status === "fulfilled") map[res.value[0]] = res.value[1]
          }
          setCommentReactions(map)
        })
      }

      if (hasToken() && (resolvedCanWrite === undefined || !getRepoSnapshot(fullName))) {
        void getRepo(fullName)
          .then((repo) => {
            if (aliveRef.current && seq === loadSeqRef.current) {
              setIsRepoArchived(Boolean(repo.archived))
              if (canWrite === undefined) {
                setResolvedCanWrite(canWriteRepo(repo, fullName, getVerifiedUser()?.login || ""))
              }
            }
          })
          .catch(() => {})
      }
      if (nextItem.isPullRequest) {
        void Promise.allSettled([
          listPullReviews(fullName, number),
          nextItem.headSha
            ? listCommitCheckRuns(fullName, nextItem.headSha)
            : Promise.reject(new Error("缺少 PR 源提交")),
        ]).then(([reviews, checks]) => {
          if (!aliveRef.current || seq !== loadSeqRef.current) return
          setPrReviews(reviews.status === "fulfilled" ? reviews.value : [])
          setCheckError(checks.status === "rejected" ? String(checks.reason?.message || checks.reason) : null)
          const rank = (c: GitHubPullCheckItem) => c.status !== "completed" ? 1
            : ["success", "skipped", "neutral"].includes(c.conclusion || "") ? 2 : 0
          setPrChecks(checks.status === "fulfilled" ? [...checks.value].sort((a, b) => rank(a) - rank(b)) : [])
        })
      }

      if (nextItem.isPullRequest && tabRef.current !== "discussion") {
        await fetchPrTab(tabRef.current, seq, nextItem)
      }
      return nextItem
    } catch (e: any) {
      if (aliveRef.current && seq === loadSeqRef.current) setError(String(e?.message || e))
      return null
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => {
      aliveRef.current = false
      loadSeqRef.current++
    }
  }, [fullName, number])

  async function fetchPrTab(tab: "commits" | "files", seq: number, revision?: GitHubIssueItem | null) {
    const request = ++tabRequest.current[tab]
    const current = () => aliveRef.current && seq === loadSeqRef.current && request === tabRequest.current[tab]
    const setFailure = tab === "files" ? setFilesError : setCommitsError
    setFailure(null)
    try {
      const [files, comments, commits] = await Promise.all([
        tab === "files" ? listPullFiles(fullName, number) : [],
        tab === "files" ? listPullReviewComments(fullName, number) : [],
        tab === "commits" ? listPullCommits(fullName, number) : [],
      ])
      if (!current()) return
      if (!sameRevision(revision, await getIssueOrPull(fullName, number))) {
        throw new Error("PR 已更新，请下拉刷新后重新核对")
      }
      if (!current()) return
      if (tab === "files") {
        setPrFiles(files)
        setPrReviewComments(comments)
        setPrFilesLoaded(true)
      } else {
        setPrCommits(commits)
        setPrCommitsLoaded(true)
      }
    } catch (e: any) {
      if (!current()) return
      if (tab === "files") setPrFilesLoaded(false)
      else setPrCommitsLoaded(false)
      setFailure(String(e?.message || e))
    }
  }

  function handlePrTabChange(next: typeof prTab) {
    tabRef.current = next
    setPrTab(next)
    if (next !== "discussion" && !(next === "files" ? prFilesLoaded : prCommitsLoaded)) {
      void fetchPrTab(next, loadSeqRef.current, item)
    }
  }

  async function verifyRevision(expected: GitHubIssueItem | null): Promise<string> {
    if (!expected?.headSha || !expected.baseRef || !expected.baseSha || !sameRevision(expected, item) ||
        !sameRevision(expected, await getIssueOrPull(fullName, number))) {
      throw new Error("PR 版本已变化或无法核对，请刷新并重新审阅")
    }
    if (!aliveRef.current) throw new Error("页面已关闭")
    return expected.headSha
  }

  async function handleComment(initialDraft = "") {
    const body = await Dialog.prompt({
      title: `评论 #${number}`,
      defaultValue: initialDraft,
      placeholder: "输入 Markdown 评论内容",
      confirmLabel: "发送",
      cancelLabel: "取消",
    })
    if (!body?.trim()) return
    setBusyMessage("正在发送评论…")
    try {
      const created = await addIssueComment(fullName, number, body)
      if (!aliveRef.current) return
      setComments((prev) => [...prev, created])
      showToast("评论已发送", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("评论失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleEditComment(comment: GitHubComment) {
    const nextBody = await Dialog.prompt({
      title: "编辑评论",
      defaultValue: comment.body,
      placeholder: "输入新的评论内容",
      confirmLabel: "保存",
      cancelLabel: "取消",
    })
    if (!nextBody?.trim() || nextBody.trim() === comment.body.trim()) return
    setBusyMessage("正在保存评论…")
    try {
      const updated = await updateIssueComment(fullName, comment.id, nextBody)
      if (!aliveRef.current) return
      setComments((prev) => prev.map((c) => (c.id === comment.id ? updated : c)))
      showToast("评论已更新", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("编辑失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteComment(comment: GitHubComment) {
    const ok = await Dialog.confirm({
      title: "删除这条评论？",
      message: "删除后将无法恢复。",
      confirmLabel: "删除",
    })
    if (ok !== true) return
    setBusyMessage("正在删除评论…")
    try {
      await deleteIssueComment(fullName, comment.id)
      if (!aliveRef.current) return
      setComments((prev) => prev.filter((c) => c.id !== comment.id))
      showToast("评论已删除", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleRequestReviewers() {
    if (!item || !item.isPullRequest) return
    const input = await Dialog.prompt({
      title: "指定审查人（Reviewers）",
      message: "输入 GitHub 用户名（多人用英文逗号分隔）",
      defaultValue: (item.requestedReviewers || []).map((r) => r.login).join(", "),
      placeholder: "例如 alice, bob",
      confirmLabel: "提交",
      cancelLabel: "取消",
    })
    if (!input?.trim()) return
    const logins = input.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
    if (logins.length === 0) return
    setBusyMessage("正在指定审查人…")
    try {
      const updated = await requestPullReviewers(fullName, number, logins)
      if (!aliveRef.current) return
      setItem((prev) => (prev ? { ...prev, requestedReviewers: updated.requestedReviewers ?? prev.requestedReviewers } : prev))
      showToast("已发送审查请求", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("指定失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleUpdatePrBranch() {
    if (!item || !item.isPullRequest) return
    setBusyMessage("正在更新 PR 分支…")
    try {
      const msg = await updatePullRequestBranch(fullName, number, item.headSha)
      if (!aliveRef.current) return
      showToast(msg || "已合并最新基线提交到 PR 分支", "success")
      await load()
    } catch (e: any) {
      if (aliveRef.current) showToast("更新分支失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteMergedHeadBranch(branchToDelete?: string) {
    if (
      !item?.headRepoFullName ||
      item.headRepoFullName.toLowerCase() !== fullName.toLowerCase()
    ) {
      showToast("跨仓库（Fork）PR 无法从主仓库直接删除源分支", "warning")
      return
    }
    const targetBranch = (branchToDelete || item?.headRef || "").trim()
    if (!targetBranch || !item.merged || item.headRef !== targetBranch || targetBranch === item.baseRef) return
    const sha = item.headSha
    if (!sha) return showToast("缺少已合并提交版本，不能删除", "warning")
    setBusyMessage("正在核对源分支…")
    try {
      await verifyMergedBranch(fullName, targetBranch, sha)
      if (!aliveRef.current || !await Dialog.confirm({
        title: `删除源分支「${targetBranch}」？`,
        message: `${fullName} · ${sha}\n删除会移除远端分支。若有他人同时推送，请取消。`,
        confirmLabel: "删除分支",
      })) return
      // GitHub 删除 ref 不提供条件写入，确认后再核对一次。
      await verifyMergedBranch(fullName, targetBranch, sha)
      if (!aliveRef.current) return
      checkAccount()
      await deleteRepoBranch(fullName, targetBranch)
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      showToast(`已删除分支 ${targetBranch}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除分支失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleToggleState() {
    if (!item) return
    const target: "open" | "closed" = item.state === "open" ? "closed" : "open"
    setBusyMessage(target === "closed" ? "正在关闭…" : "正在重新打开…")
    try {
      const updated = await updateIssueState(fullName, number, target)
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      const mergedItem: GitHubIssueItem = {
        ...item,
        ...updated,
        isPullRequest: item.isPullRequest,
        merged: item.merged,
        draft: item.draft,
        headRef: item.headRef,
        headSha: item.headSha,
        headRepoFullName: item.headRepoFullName,
        baseRef: item.baseRef,
        baseSha: item.baseSha,
        baseRepoFullName: item.baseRepoFullName,
        requestedReviewers: item.requestedReviewers,
      }
      setItem(mergedItem)
      onItemChanged?.(mergedItem)
      showToast(target === "closed" ? "已关闭" : "已重新打开", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleMergePr(method: "merge" | "squash" | "rebase") {
    if (!item || !item.isPullRequest) return
    const label = method === "squash" ? "Squash and merge" : method === "rebase" ? "Rebase and merge" : "Create a merge commit"
    const ok = await Dialog.confirm({
      title: `合并 Pull Request #${number}？`,
      message: `${item.headRepoFullName || fullName}:${item.headRef} → ${fullName}:${item.baseRef}\n方式：${label}\n标题：${item.title}`,
      confirmLabel: "确认合并",
    })
    if (ok !== true) return
    setBusyMessage("正在合并 Pull Request…")
    try {
      const expected = await verifyRevision(item)
      checkAccount()
      const result = await mergePullRequest(fullName, number, method, expected)
      if (!result.merged) throw new Error(result.message || "GitHub 未确认合并")
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      showToast("PR 已合并", "success")
      const refreshed = await load()
      if (refreshed) {
        onItemChanged?.(refreshed)
      } else {
        onItemChanged?.({ ...item, state: "closed", merged: true })
      }
    } catch (e: any) {
      if (aliveRef.current) showToast("合并失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleToggleIssueReaction(content: GitHubReactionContent) {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    const lockKey = `issue:${number}:${content}`
    if (pendingReactionsRef.current.has(lockKey)) return
    pendingReactionsRef.current.add(lockKey)
    const me = (getVerifiedUser()?.login || "").toLowerCase()
    const existing = issueReactions.find(
      (r) => r.content === content && me && r.userLogin.toLowerCase() === me
    )
    try {
      if (existing) {
        await deleteIssueReaction(fullName, number, existing.id)
        if (!aliveRef.current) return
        setIssueReactions((prev) => prev.filter((r) => r.id !== existing.id))
      } else {
        const created = await addIssueReaction(fullName, number, content)
        if (!aliveRef.current) return
        setIssueReactions((prev) =>
          prev.some((r) => r.id === created.id) ? prev : [...prev, created]
        )
      }
    } catch (e: any) {
      if (aliveRef.current) showToast("回应失败：" + String(e?.message || e), "error")
    } finally {
      pendingReactionsRef.current.delete(lockKey)
    }
  }

  async function handleToggleCommentReaction(commentId: number, content: GitHubReactionContent) {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    const lockKey = `comment:${commentId}:${content}`
    if (pendingReactionsRef.current.has(lockKey)) return
    pendingReactionsRef.current.add(lockKey)
    const me = (getVerifiedUser()?.login || "").toLowerCase()
    const list = commentReactions[commentId] || []
    const existing = list.find(
      (r) => r.content === content && me && r.userLogin.toLowerCase() === me
    )
    try {
      if (existing) {
        await deleteCommentReaction(fullName, commentId, existing.id)
        if (!aliveRef.current) return
        setCommentReactions((prev) => ({
          ...prev,
          [commentId]: (prev[commentId] || []).filter((r) => r.id !== existing.id),
        }))
      } else {
        const created = await addCommentReaction(fullName, commentId, content)
        if (!aliveRef.current) return
        setCommentReactions((prev) => {
          const cur = prev[commentId] || []
          return {
            ...prev,
            [commentId]: cur.some((r) => r.id === created.id) ? cur : [...cur, created],
          }
        })
      }
    } catch (e: any) {
      if (aliveRef.current) showToast("回应失败：" + String(e?.message || e), "error")
    } finally {
      pendingReactionsRef.current.delete(lockKey)
    }
  }

  function openEditSheet() {
    if (!item) return
    setEditTitle(item.title)
    setEditBody(item.body)
    setSheetError(null)
    setSheetSeq((s) => s + 1)
    setSheetMode("edit")
  }

  async function openLabelsSheet() {
    if (!item) return
    setSelectedLabels(item.labels.map((l) => l.name))
    setLabelInlineHint(null)
    setSheetError(null)
    setSheetSeq((s) => s + 1)
    setSheetMode("labels")
    setSheetLoading(true)
    try {
      const list = await listRepoLabels(fullName)
      if (!aliveRef.current) return
      const seen = new Set(list.map((l) => l.name))
      const merged = [
        ...list,
        ...item.labels.filter((l) => !seen.has(l.name)),
      ]
      setRepoLabels(merged)
    } catch (e: any) {
      if (aliveRef.current) setSheetError("读取仓库标签失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetLoading(false)
    }
  }

  async function openAssigneesSheet() {
    if (!item) return
    setSelectedAssignees((item.assignees || []).map((a) => a.login))
    setSheetError(null)
    setSheetMode("assignees")
    setSheetLoading(true)
    try {
      const list = await listRepoAssignees(fullName)
      if (!aliveRef.current) return
      const seen = new Set(list.map((a) => a.login.toLowerCase()))
      const extras = (item.assignees || []).filter((a) => !seen.has(a.login.toLowerCase()))
      setRepoAssignees([...list, ...extras])
    } catch (e: any) {
      if (aliveRef.current) setSheetError("读取可指派成员失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetLoading(false)
    }
  }

  async function openMilestoneSheet() {
    if (!item) return
    setSelectedMilestone(item.milestone?.number ?? null)
    setSheetError(null)
    setSheetMode("milestone")
    setSheetLoading(true)
    try {
      const list = await listRepoMilestones(fullName, "open")
      if (!aliveRef.current) return
      const currentMs = item.milestone
      const merged =
        currentMs && !list.some((m) => m.number === currentMs.number)
          ? [currentMs, ...list]
          : list
      setRepoMilestones(merged)
    } catch (e: any) {
      if (aliveRef.current) setSheetError("读取里程碑失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetLoading(false)
    }
  }

  function openReviewSheet() {
    const me = (getVerifiedUser()?.login || "").toLowerCase()
    const isSelfPr = Boolean(me && item && item.author.login.toLowerCase() === me)
    reviewRevision.current = item
    setReviewEvent(isSelfPr ? "COMMENT" : "APPROVE")
    setSheetError(null)
    setSheetSeq((s) => s + 1)
    setSheetMode("review")
  }

  async function handleCreateRepoLabel(cleanName: string, colorHex: string, resetName: () => void) {
    if (!cleanName || sheetSaving) return
    setSheetSaving(true)
    setSheetError(null)
    setLabelInlineHint(null)
    try {
      const created = await createRepoLabel(fullName, { name: cleanName, color: colorHex })
      if (!aliveRef.current) return
      setRepoLabels((prev) => [created, ...prev.filter((l) => l.name !== created.name)])
      setSelectedLabels((prev) => (prev.includes(created.name) ? prev : [...prev, created.name]))
      resetName()
      setLabelInlineHint(`✓ 已创建并选中标签「${created.name}」`)
    } catch (e: any) {
      if (aliveRef.current) setSheetError("新建标签失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetSaving(false)
    }
  }

  async function handleDeleteRepoLabel(labelName: string) {
    const ok = await Dialog.confirm({
      title: `删除仓库标签「${labelName}」？`,
      message: "将从整个仓库移除此标签，所有已挂载该标签的 Issue/PR 都会取消它。",
      confirmLabel: "确认删除",
    })
    if (ok !== true) return
    try {
      await deleteRepoLabel(fullName, labelName)
      if (!aliveRef.current) return
      setRepoLabels((prev) => prev.filter((l) => l.name !== labelName))
      setSelectedLabels((prev) => prev.filter((n) => n !== labelName))
      setLabelInlineHint(`✓ 已删除标签「${labelName}」`)
    } catch (e: any) {
      if (aliveRef.current) setSheetError("删除标签失败：" + String(e?.message || e))
    }
  }

  async function handleToggleLock() {
    if (!item) return
    const nextLocked = !item.locked
    setBusyMessage(nextLocked ? "正在锁定讨论…" : "正在解锁讨论…")
    try {
      if (nextLocked) await lockIssue(fullName, number)
      else await unlockIssue(fullName, number)
      if (!aliveRef.current) return
      const nextItem = { ...item, locked: nextLocked }
      setItem(nextItem)
      onItemChanged?.(nextItem)
      showToast(nextLocked ? "已锁定讨论" : "已解锁讨论", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleMarkReadyForReview() {
    if (!item || !item.isPullRequest || !item.draft) return
    if (!item.nodeId) {
      showToast("缺少 PR 节点 ID，请下拉刷新后重试", "warning")
      return
    }
    setBusyMessage("正在转为正式 PR…")
    try {
      await markPullReadyForReview(item.nodeId)
      if (!aliveRef.current) return
      const nextItem = { ...item, draft: false }
      setItem(nextItem)
      onItemChanged?.(nextItem)
      showToast("已标记为正式 PR（Ready for review）", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("转换失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleSaveSheet(overridePayload?: {
    editTitle?: string
    editBody?: string
    reviewEvent?: GitHubPullReviewEvent
    reviewBody?: string
  }) {
    if (!item || sheetSaving) return
    setSheetSaving(true)
    setSheetError(null)
    try {
      if (sheetMode === "review") {
        const expected = await verifyRevision(reviewRevision.current)
        checkAccount()
        const created = await submitPullReview(fullName, number, {
          commitId: expected,
          event: overridePayload?.reviewEvent ?? reviewEvent,
          body: overridePayload?.reviewBody ?? "",
        })
        if (!aliveRef.current) return
        setPrReviews((prev) => [...prev, created])
        setSheetMode(null)
        showToast("代码审查意见已提交", "success")
        return
      }
      const updated =
        sheetMode === "edit"
          ? await updateIssueItem(fullName, number, {
              title: overridePayload?.editTitle ?? editTitle,
              body: overridePayload?.editBody ?? editBody,
            })
          : sheetMode === "labels"
            ? await updateIssueItem(fullName, number, { labels: selectedLabels })
            : sheetMode === "assignees"
              ? await updateIssueAssignees(fullName, number, selectedAssignees)
              : await updateIssueMilestone(fullName, number, selectedMilestone)
      if (!aliveRef.current) return
      const mergedItem: GitHubIssueItem = {
        ...item,
        ...updated,
        isPullRequest: item.isPullRequest,
        merged: item.merged,
        draft: item.draft,
        headRef: item.headRef,
        headSha: item.headSha,
        headRepoFullName: item.headRepoFullName,
        baseRef: item.baseRef,
        baseSha: item.baseSha,
        baseRepoFullName: item.baseRepoFullName,
        requestedReviewers: item.requestedReviewers,
      }
      setItem(mergedItem)
      onItemChanged?.(mergedItem)
      setSheetMode(null)
      const msgMap = {
        edit: "已更新内容",
        labels: "标签已更新",
        assignees: "指派人已更新",
        milestone: "里程碑已更新",
      } as const
      showToast(sheetMode ? msgMap[sheetMode] : "已保存", "success")
    } catch (e: any) {
      if (aliveRef.current) setSheetError("保存失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetSaving(false)
    }
  }

  const parsedPrFiles = useMemo(
    () => prFiles.map((f) => ({ file: f, diff: parseUnifiedPatchToFileDiff(f) })),
    [prFiles]
  )

  const kind = item?.isPullRequest ? "Pull Request" : "Issue"
  const status = item?.merged
    ? "已合并"
    : item?.state === "closed"
      ? "已关闭"
      : item?.draft
        ? "草稿"
        : "开放"
  const statusColor = item?.merged
    ? COLOR_PURPLE
    : item?.state === "open"
      ? COLOR_GREEN
      : item?.isPullRequest
        ? COLOR_RED
        : COLOR_PURPLE
  const statusBg = item?.merged
    ? SOFT_BG.purple
    : item?.state === "open"
      ? SOFT_BG.green
      : item?.isPullRequest
        ? SOFT_BG.red
        : SOFT_BG.purple
  const statusIcon = item?.merged
    ? "arrow.triangle.merge"
    : item?.state === "open"
      ? item?.isPullRequest
        ? "arrow.triangle.merge"
        : "smallcircle.filled.circle"
      : item?.isPullRequest
        ? "xmark.circle"
        : "checkmark.circle.fill"

  return (
    <List
      navigationTitle={item ? `#${item.number} ${kind}` : "加载中…"}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={load}
      overlay={busyMessage ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> } : undefined}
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
      fullScreenCover={{
        isPresented: previewUrl !== null,
        onChanged: (isPresented: boolean) => { if (!isPresented) setPreviewUrl(null) },
        content: previewUrl ? (
          <ImageViewer key={previewUrl} url={previewUrl} onClose={() => setPreviewUrl(null)} />
        ) : <></>,
      }}
      sheet={{
        isPresented: sheetMode !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !sheetSaving) {
            setSheetMode(null)
            setSheetError(null)
          }
        },
        content: sheetMode === "edit" ? (
          <EditItemSheet
            key={`edit-sheet-${sheetSeq}-${item?.number ?? 0}`}
            kind={kind}
            initialTitle={editTitle}
            initialBody={editBody}
            busy={sheetSaving}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null) }}
            onConfirm={(title, body) => void handleSaveSheet({ editTitle: title, editBody: body })}
          />
        ) : sheetMode === "labels" ? (
          <FormSheet
            navigationTitle="管理标签"
            confirmTitle={sheetSaving ? "保存中…" : "保存"}
            confirmDisabled={sheetSaving || sheetLoading}
            interactiveDismissDisabled={sheetSaving}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null); setLabelInlineHint(null) }}
            onConfirm={() => void handleSaveSheet()}
          >
            <Section header={<Text>点击选择或取消标签（已选 {selectedLabels.length} 个）</Text>}>
              {sheetLoading ? (
                <HStack spacing={8}>
                  <ProgressView />
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载仓库标签…</Text>
                </HStack>
              ) : repoLabels.length === 0 ? (
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该仓库暂无可用标签</Text>
              ) : (
                repoLabels.map((lbl) => {
                  const active = selectedLabels.includes(lbl.name)
                  const hex = /^[0-9a-fA-F]{6}$/.test(lbl.color) ? `#${lbl.color}` : "#6e7781"
                  return (
                    <HStack key={lbl.name} alignment="center" spacing={10} padding={{ vertical: 2 }}>
                      <Button
                        buttonStyle="plain"
                        frame={{ maxWidth: "infinity", alignment: "leading" }}
                        action={() => {
                          setSelectedLabels((prev) =>
                            prev.includes(lbl.name)
                              ? prev.filter((n) => n !== lbl.name)
                              : [...prev, lbl.name]
                          )
                        }}
                      >
                        <HStack alignment="center" spacing={10}>
                          <Circle fill={hex as any} frame={{ width: 12, height: 12 }} />
                          <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={1}>{lbl.name}</Text>
                          <Spacer />
                          {active ? (
                            <Image systemName="checkmark.circle.fill" font={17} foregroundStyle={COLOR_ACCENT} />
                          ) : (
                            <Image systemName="circle" font={17} foregroundStyle={COLOR_SECONDARY_LABEL} />
                          )}
                        </HStack>
                      </Button>
                      <Button
                        buttonStyle="plain"
                        action={() => void handleDeleteRepoLabel(lbl.name)}
                      >
                        <Image systemName="trash" font={13} foregroundStyle={COLOR_RED} />
                      </Button>
                    </HStack>
                  )
                })
              )}
            </Section>
            <CreateRepoLabelSection
              busy={sheetSaving}
              inlineHint={labelInlineHint}
              onCreate={(name, color, resetName) => void handleCreateRepoLabel(name, color, resetName)}
            />
          </FormSheet>
        ) : sheetMode === "assignees" ? (
          <FormSheet
            navigationTitle="管理指派人"
            confirmTitle={sheetSaving ? "保存中…" : "保存"}
            confirmDisabled={sheetSaving || sheetLoading}
            interactiveDismissDisabled={sheetSaving}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null) }}
            onConfirm={() => void handleSaveSheet()}
          >
            <Section header={<Text>选择负责人（已选 {selectedAssignees.length} 人）</Text>}>
              {sheetLoading ? (
                <HStack spacing={8}>
                  <ProgressView />
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载协作者…</Text>
                </HStack>
              ) : repoAssignees.length === 0 ? (
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无可指派成员</Text>
              ) : (
                repoAssignees.map((member) => {
                  const active = selectedAssignees.includes(member.login)
                  return (
                    <Button
                      key={member.login}
                      buttonStyle="plain"
                      action={() => {
                        setSelectedAssignees((prev) =>
                          prev.includes(member.login)
                            ? prev.filter((n) => n !== member.login)
                            : [...prev, member.login]
                        )
                      }}
                    >
                      <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                        <AvatarView url={member.avatarUrl} size={22} />
                        <Text font={15} foregroundStyle={COLOR_LABEL}>{member.login}</Text>
                        <Spacer />
                        <Image
                          systemName={active ? "checkmark.circle.fill" : "circle"}
                          font={17}
                          foregroundStyle={active ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                        />
                      </HStack>
                    </Button>
                  )
                })
              )}
            </Section>
          </FormSheet>
        ) : sheetMode === "milestone" ? (
          <FormSheet
            navigationTitle="设置里程碑"
            confirmTitle={sheetSaving ? "保存中…" : "保存"}
            confirmDisabled={sheetSaving || sheetLoading}
            interactiveDismissDisabled={sheetSaving}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null) }}
            onConfirm={() => void handleSaveSheet()}
          >
            <Section header={<Text>选择所属里程碑</Text>}>
              <Button buttonStyle="plain" action={() => setSelectedMilestone(null)}>
                <HStack alignment="center" spacing={10}>
                  <Text font={15} foregroundStyle={COLOR_SECONDARY_LABEL}>无里程碑</Text>
                  <Spacer />
                  <Image
                    systemName={selectedMilestone === null ? "checkmark.circle.fill" : "circle"}
                    font={17}
                    foregroundStyle={selectedMilestone === null ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                  />
                </HStack>
              </Button>
              {sheetLoading ? (
                <HStack spacing={8}>
                  <ProgressView />
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载里程碑…</Text>
                </HStack>
              ) : (
                repoMilestones.map((ms) => {
                  const active = selectedMilestone === ms.number
                  return (
                    <Button key={ms.number} buttonStyle="plain" action={() => setSelectedMilestone(ms.number)}>
                      <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                        <VStack alignment="leading" spacing={2}>
                          <Text font={15} foregroundStyle={COLOR_LABEL}>
                            {ms.state === "closed" ? `${ms.title}（已关闭）` : ms.title}
                          </Text>
                          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                            开放 {ms.openIssues} · 已关闭 {ms.closedIssues}
                          </Text>
                        </VStack>
                        <Spacer />
                        <Image
                          systemName={active ? "checkmark.circle.fill" : "circle"}
                          font={17}
                          foregroundStyle={active ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                        />
                      </HStack>
                    </Button>
                  )
                })
              )}
            </Section>
          </FormSheet>
        ) : sheetMode === "review" ? (
          <SubmitReviewSheet
            key={`rev-sheet-${sheetSeq}-${item?.number ?? 0}`}
            isSelfPr={Boolean(
              getVerifiedUser()?.login &&
              item &&
              item.author.login.toLowerCase() === getVerifiedUser()!.login.toLowerCase()
            )}
            initialEvent={reviewEvent}
            busy={sheetSaving}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null) }}
            onConfirm={(ev, body) => void handleSaveSheet({ reviewEvent: ev, reviewBody: body })}
          />
        ) : <Text />,
      }}
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: item ? (
          <Menu title="操作" systemImage="ellipsis">
            {(() => {
              if (!hasToken() || isRepoArchived) return null
              const me = (getVerifiedUser()?.login || "").toLowerCase()
              const owner = (fullName.split("/")[0] || "").toLowerCase()
              const allowRepoWrite =
                canWrite !== undefined
                  ? canWrite
                  : resolvedCanWrite !== undefined
                    ? resolvedCanWrite
                    : Boolean(me && me === owner)
              const isAuthor = Boolean(me && item.author.login.toLowerCase() === me)
              const canComment = !item.locked || allowRepoWrite
              const isSameRepoHead = Boolean(
                item.headRepoFullName &&
                  item.headRepoFullName.toLowerCase() === fullName.toLowerCase()
              )
              return (
                <>
                  {canComment ? (
                    <Button title="发表评论" systemImage="bubble.left" action={() => void handleComment()} />
                  ) : null}
                  {item.isPullRequest && item.state === "open" && !item.merged && canComment ? (
                    <>
                      <Button title="提交代码审查（Review）" systemImage="checkmark.shield" action={openReviewSheet} />
                      {allowRepoWrite ? (
                        <>
                          <Button title="指定审查人（Reviewers）" systemImage="person.2" action={() => void handleRequestReviewers()} />
                          <Button title="更新 PR 分支（Update branch）" systemImage="arrow.triangle.2.circlepath" action={() => void handleUpdatePrBranch()} />
                        </>
                      ) : null}
                    </>
                  ) : null}
                  {allowRepoWrite && item.isPullRequest && item.merged && isSameRepoHead && item.headRef && item.headRef !== item.baseRef ? (
                    <Button
                      title={`删除已合并分支（${item.headRef}）`}
                      systemImage="trash"
                      role="destructive"
                      action={() => void handleDeleteMergedHeadBranch(item.headRef)}
                    />
                  ) : null}
                  {item.isPullRequest && item.draft && item.state === "open" && (allowRepoWrite || (isAuthor && !item.locked)) ? (
                    <Button
                      title="标记为正式 PR"
                      systemImage="paperplane"
                      action={() => void handleMarkReadyForReview()}
                    />
                  ) : null}
                  {allowRepoWrite ? (
                    <>
                      <Button title="管理标签" systemImage="tag" action={() => void openLabelsSheet()} />
                      <Button title="管理指派人" systemImage="person.badge.plus" action={() => void openAssigneesSheet()} />
                      <Button title="设置里程碑" systemImage="flag" action={() => void openMilestoneSheet()} />
                      <Button
                        title={item.locked ? "解锁讨论" : "锁定讨论"}
                        systemImage={item.locked ? "lock.open" : "lock"}
                        action={() => void handleToggleLock()}
                      />
                    </>
                  ) : null}
                  {allowRepoWrite || (isAuthor && !item.locked) ? (
                    <Button title="编辑标题与正文" systemImage="pencil" action={openEditSheet} />
                  ) : null}
                  {allowRepoWrite && item.isPullRequest && item.state === "open" && !item.merged && !item.draft ? (
                    <>
                      <Button title="合并 PR（Merge）" systemImage="arrow.triangle.merge" action={() => void handleMergePr("merge")} />
                      <Button title="压缩合并（Squash）" systemImage="arrow.triangle.merge" action={() => void handleMergePr("squash")} />
                      <Button title="变基合并（Rebase）" systemImage="arrow.triangle.merge" action={() => void handleMergePr("rebase")} />
                    </>
                  ) : null}
                  {!item.merged && (allowRepoWrite || (isAuthor && !item.locked)) ? (
                    <Button
                      title={item.state === "open" ? `关闭 ${kind}` : `重新打开 ${kind}`}
                      systemImage={item.state === "open" ? "xmark.circle" : "arrow.uturn.left.circle"}
                      role={item.state === "open" ? "destructive" : undefined}
                      action={() => void handleToggleState()}
                    />
                  ) : null}
                </>
              )
            })()}
            {item.htmlUrl ? (
              <Button
                title="在浏览器打开"
                systemImage="safari"
                action={() => {
                  if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                    void Safari.openURL(item.htmlUrl)
                  }
                }}
              />
            ) : null}
          </Menu>
        ) : undefined,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : !item ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载…</Text>
          </HStack>
        </Section>
      ) : (
        <>
          <Section header={<Text>{kind}</Text>}>
            <VStack alignment="leading" spacing={9} padding={{ vertical: 4 }}>
              <Text font="headline" foregroundStyle={COLOR_LABEL}>
                {item.title}
              </Text>
              <HStack alignment="center" spacing={7}>
                <ZStack alignment="center" background={<Capsule fill={statusBg} />} fixedSize>
                  <HStack alignment="center" spacing={4} padding={{ horizontal: 8, vertical: 3 }}>
                    <Image systemName={statusIcon} font={10} fontWeight="semibold" foregroundStyle={statusColor} />
                    <Text font={11} fontWeight="semibold" foregroundStyle={statusColor} lineLimit={1}>
                      {status}
                    </Text>
                  </HStack>
                </ZStack>
                <AvatarView url={item.author.avatarUrl} size={17} />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                  {item.author.login} · {relativeTime(item.createdAt)}
                </Text>
              </HStack>
              {item.isPullRequest && item.baseRef && item.headRef ? (
                <HStack alignment="center" spacing={5}>
                  <Image systemName="arrow.triangle.branch" font={11} foregroundStyle={COLOR_ACCENT} />
                  <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                    {item.baseRef} ← {item.headRef}
                  </Text>
                </HStack>
              ) : null}
              {item.locked || (item.assignees && item.assignees.length > 0) || item.milestone ? (
                <HStack alignment="center" spacing={8}>
                  {item.locked ? (
                    <HStack alignment="center" spacing={3}>
                      <Image systemName="lock.fill" font={11} foregroundStyle={COLOR_ORANGE} />
                      <Text font={12} foregroundStyle={COLOR_ORANGE}>已锁定</Text>
                    </HStack>
                  ) : null}
                  {item.assignees && item.assignees.length > 0 ? (
                    <HStack alignment="center" spacing={4}>
                      <Image systemName="person.fill" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                      <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        {item.assignees.map((a) => a.login).join("、")}
                      </Text>
                    </HStack>
                  ) : null}
                  {item.milestone ? (
                    <HStack alignment="center" spacing={3}>
                      <Image systemName="flag.fill" font={11} foregroundStyle={COLOR_ACCENT} />
                      <Text font={12} foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                        {item.milestone.title}
                      </Text>
                    </HStack>
                  ) : null}
                </HStack>
              ) : null}
              {item.labels.length > 0 ? (
                <GitHubLabelPills labels={item.labels} />
              ) : null}
            </VStack>
          </Section>

          {item.isPullRequest && checkError ? (
            <Section><Text foregroundStyle={COLOR_RED}>CI 检查读取失败：{checkError}，请下拉刷新</Text></Section>
          ) : null}
          {item.isPullRequest && prChecks.length > 0 ? (
            <Section header={<Text>CI 检查（{prChecks.length}）</Text>}>
              {prChecks.map((chk) => {
                const ok = chk.status === "completed" && (chk.conclusion === "success" || chk.conclusion === "skipped" || chk.conclusion === "neutral")
                const fail = chk.status === "completed" && !ok
                return (
                  <Button
                    key={chk.id}
                    buttonStyle="plain"
                    action={() => {
                      if (chk.htmlUrl && typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                        void Safari.openURL(chk.htmlUrl)
                      }
                    }}
                  >
                    <HStack alignment="center" spacing={8} padding={{ vertical: 1 }}>
                      <Image
                        systemName={ok ? "checkmark.circle.fill" : fail ? "xmark.circle.fill" : "clock.fill"}
                        font={13}
                        foregroundStyle={ok ? COLOR_GREEN : fail ? COLOR_RED : COLOR_ORANGE}
                      />
                      <Text font={13} foregroundStyle={COLOR_LABEL} lineLimit={1}>{chk.name}</Text>
                      <Spacer />
                      <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {chk.conclusion || chk.status}
                      </Text>
                    </HStack>
                  </Button>
                )
              })}
            </Section>
          ) : null}

          {item.isPullRequest && prReviews.length > 0 ? (
            <Section header={<Text>代码审查记录（{prReviews.length}）</Text>}>
              {prReviews.map((rev) => {
                const approved = rev.state === "APPROVED"
                const changes = rev.state === "CHANGES_REQUESTED"
                const stateLabel = approved ? "已批准" : changes ? "请求修改" : rev.state === "DISMISSED" ? "已驳回" : "审查评论"
                return (
                  <VStack key={rev.id} alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                    <HStack alignment="center" spacing={6}>
                      <AvatarView url={rev.author.avatarUrl} size={18} />
                      <Text font={13} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>{rev.author.login}</Text>
                      <Text
                        font={11}
                        fontWeight="semibold"
                        foregroundStyle={approved ? COLOR_GREEN : changes ? COLOR_RED : COLOR_SECONDARY_LABEL}
                      >
                        {stateLabel}
                      </Text>
                      <Spacer />
                      {rev.submittedAt ? (
                        <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                          {relativeTime(rev.submittedAt)}
                        </Text>
                      ) : null}
                    </HStack>
                    {rev.body.trim() ? (
                      <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>{rev.body.trim()}</Text>
                    ) : null}
                  </VStack>
                )
              })}
            </Section>
          ) : null}

          {item.isPullRequest ? (
            <Section>
              <FilledSegmentedControl
                value={prTab}
                options={[
                  { value: "discussion" as const, title: `讨论（${comments.length}）` },
                  { value: "commits" as const, title: prCommitsLoaded ? `提交（${prCommits.length}）` : "提交" },
                  { value: "files" as const, title: prFilesLoaded ? `改动（${prFiles.length}）` : "改动" },
                ]}
                onChanged={(v) => void handlePrTabChange(v)}
              />
            </Section>
          ) : null}

          {item.isPullRequest && ((prTab === "commits" && prCommits.length >= 250) ||
            (prTab === "files" && prFiles.length >= 3000)) ? (
            <Section>
              <Button title={`已达 API 上限（${prTab === "commits" ? "250 个提交" : "3000 个文件"}），在 GitHub 核对`}
                action={() => void Safari.openURL(`https://github.com/${fullName}/pull/${number}/${prTab}`)} />
            </Section>
          ) : null}
          {item.isPullRequest && prTab === "commits" ? (
            commitsError ? (
              <Section>
                <Text foregroundStyle={COLOR_RED}>{commitsError}</Text>
                <Button title="重新加载" action={() => void load()} />
              </Section>
            ) : !prCommitsLoaded ? (
              <Section>
                <HStack spacing={8}>
                  <ProgressView />
                  <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 PR 提交…</Text>
                </HStack>
              </Section>
            ) : prCommits.length === 0 ? (
              <Section>
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无提交记录</Text>
              </Section>
            ) : (
              <Section header={<Text>PR 提交（{prCommits.length}）</Text>}>
                {prCommits.map((c) => (
                  <NavigationLink
                    key={c.sha}
                    destination={<CommitDetailPage fullName={fullName} sha={c.sha} />}
                  >
                    <VStack alignment="leading" spacing={3} padding={{ vertical: 3 }}>
                      <Text font={14} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={2}>
                        {commitTitle(c.message)}
                      </Text>
                      <HStack alignment="center" spacing={6}>
                        <AvatarView url={c.authorAvatarUrl} size={15} />
                        <Text font={11.5} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                          {c.authorLogin || c.authorName} · {relativeTime(c.date)}
                        </Text>
                        <Spacer />
                        <Text font={{ name: "Menlo", size: 10.5 }} foregroundStyle={COLOR_ACCENT}>
                          {shortOid(c.sha)}
                        </Text>
                      </HStack>
                    </VStack>
                  </NavigationLink>
                ))}
              </Section>
            )
          ) : item.isPullRequest && prTab === "files" ? (
            filesError ? (
              <Section>
                <Text foregroundStyle={COLOR_RED}>{filesError}</Text>
                <Button title="重新加载" action={() => void load()} />
              </Section>
            ) : !prFilesLoaded ? (
              <Section>
                <HStack spacing={8}>
                  <ProgressView />
                  <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 PR 文件改动…</Text>
                </HStack>
              </Section>
            ) : parsedPrFiles.length === 0 ? (
              <Section>
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>没有文件改动</Text>
              </Section>
            ) : (
              parsedPrFiles.map(({ file, diff }) => {
                const fileRevComments = prReviewComments.filter((rc) => rc.path === file.filename)
                return (
                  <Section
                    key={file.filename}
                    header={
                      <HStack alignment="center" spacing={6}>
                        <Text font="caption" foregroundStyle={COLOR_LABEL} lineLimit={1}>{file.filename}</Text>
                        <Spacer />
                        {file.additions > 0 ? <Text font="caption" foregroundStyle={CHANGE.added}>+{file.additions}</Text> : null}
                        {file.deletions > 0 ? <Text font="caption" foregroundStyle={CHANGE.removed}>-{file.deletions}</Text> : null}
                      </HStack>
                    }
                  >
                    {diff.binary ? (
                      <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>二进制文件变更</Text>
                    ) : diff.lines.length === 0 ? (
                      <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>改动过大或无文本行差异</Text>
                    ) : (
                      <DiffViewer diff={diff} compact />
                    )}
                    {fileRevComments.map((rc) => (
                      <VStack key={rc.id} alignment="leading" spacing={4} padding={{ vertical: 4 }}>
                        <HStack alignment="center" spacing={6}>
                          <AvatarView url={rc.author.avatarUrl} size={16} />
                          <Text font={12} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                            {rc.author.login}
                          </Text>
                          {rc.line != null ? (
                            <Text font={{ name: "Menlo", size: 10 }} foregroundStyle={COLOR_ACCENT}>
                              L{rc.line}
                            </Text>
                          ) : null}
                          <Spacer />
                          <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                            {relativeTime(rc.createdAt)}
                          </Text>
                        </HStack>
                        <GitHubMarkdown content={rc.body} fullName={fullName} onImageTap={setPreviewUrl} />
                      </VStack>
                    ))}
                  </Section>
                )
              })
            )
          ) : (
            <>
              <Section header={<Text>正文</Text>}>
                <VStack alignment="leading" spacing={8}>
                  {item.body.trim() ? (
                    <GitHubMarkdown content={item.body} fullName={fullName} onImageTap={setPreviewUrl} />
                  ) : (
                    <Text foregroundStyle={COLOR_SECONDARY_LABEL}>无正文说明</Text>
                  )}
                  <ReactionBar
                    reactions={issueReactions}
                    currentLogin={getVerifiedUser()?.login || ""}
                    canReact={hasToken() && !isRepoArchived && (!item.locked || Boolean(canWrite ?? resolvedCanWrite))}
                    onToggle={(c) => void handleToggleIssueReaction(c)}
                  />
                </VStack>
              </Section>

              <Section
                header={
                  <HStack alignment="center">
                    <Text>评论（{comments.length}）</Text>
                    <Spacer />
                    {hasToken() && !isRepoArchived && (!item.locked || Boolean(canWrite ?? resolvedCanWrite)) ? (
                      <Button title="回复" action={() => void handleComment()} />
                    ) : null}
                  </HStack>
                }
              >
                {comments.length === 0 ? (
                  <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无评论</Text>
                ) : (
                  comments.map((comment) => {
                    const me = (getVerifiedUser()?.login || "").toLowerCase()
                    const isMine = Boolean(me && comment.author.login.toLowerCase() === me)
                    const allowWriteHere = Boolean(canWrite ?? resolvedCanWrite) && !isRepoArchived
                    const canPostReply = hasToken() && !isRepoArchived && (!item.locked || allowWriteHere)
                    const canManageComment = !isRepoArchived && (allowWriteHere || (isMine && !item.locked))
                    return (
                      <VStack key={comment.id} alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                        <HStack alignment="center" spacing={6}>
                          <AvatarView url={comment.author.avatarUrl} size={18} />
                          <Text font="caption" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                            {comment.author.login}
                          </Text>
                          <Spacer />
                          <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                            {relativeTime(comment.createdAt)}
                          </Text>
                          {hasToken() ? (
                            <Menu label={<Image systemName="ellipsis" font={13} foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 4 }} />}>
                              {canPostReply ? (
                                <Button
                                  title="引用回复"
                                  systemImage="text.quote"
                                  action={() => {
                                    const quoted = comment.body
                                      .split("\n")
                                      .slice(0, 6)
                                      .map((line) => `> ${line}`)
                                      .join("\n")
                                    void handleComment(`${quoted}\n\n`)
                                  }}
                                />
                              ) : null}
                              <Button
                                title="复制评论"
                                systemImage="doc.on.doc"
                                action={async () => {
                                  await Pasteboard.setString(comment.body)
                                  showToast("已复制评论", "success")
                                }}
                              />
                              {canManageComment ? (
                                <>
                                  <Button
                                    title="编辑评论"
                                    systemImage="pencil"
                                    action={() => void handleEditComment(comment)}
                                  />
                                  <Button
                                    title="删除评论"
                                    systemImage="trash"
                                    role="destructive"
                                    action={() => void handleDeleteComment(comment)}
                                  />
                                </>
                              ) : null}
                            </Menu>
                          ) : null}
                        </HStack>
                        <GitHubMarkdown content={comment.body} fullName={fullName} onImageTap={setPreviewUrl} />
                        <ReactionBar
                          reactions={commentReactions[comment.id] || []}
                          currentLogin={getVerifiedUser()?.login || ""}
                          canReact={canPostReply}
                          onToggle={(c) => void handleToggleCommentReaction(comment.id, c)}
                        />
                      </VStack>
                    )
                  })
                )}
              </Section>
            </>
          )}
        </>
      )}
    </List>
  )
}
