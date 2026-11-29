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
import type {
  GitHubComment,
  GitHubCommitFile,
  GitHubIssueItem,
  GitHubLabel,
  GitHubReaction,
  GitHubReactionContent,
} from "../types/github"
import {
  addCommentReaction,
  addIssueComment,
  addIssueReaction,
  deleteCommentReaction,
  deleteIssueReaction,
  getIssueOrPull,
  getRepo,
  listCommentReactions,
  listIssueComments,
  listIssueReactions,
  listPullFiles,
  listRepoLabels,
  mergePullRequest,
  updateIssueItem,
  updateIssueState,
} from "../api/githubApi"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { DiffViewer } from "../components/DiffViewer"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { GitHubLabelPills } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { parseUnifiedPatchToFileDiff } from "../utils/patchDiff"
import { relativeTime } from "../utils/format"
import { CARD_BORDER, SOFT_BG } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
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
                    ? { light: "rgba(0, 122, 255, 0.45)", dark: "rgba(10, 132, 255, 0.58)" }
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

export function GitHubItemDetailPage({
  fullName,
  number,
  canWrite,
  onClose,
}: {
  fullName: string
  number: number
  canWrite?: boolean
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [item, setItem] = useState<GitHubIssueItem | null>(null)
  const [comments, setComments] = useState<GitHubComment[]>([])
  const [prFiles, setPrFiles] = useState<GitHubCommitFile[]>([])
  const [prFilesLoaded, setPrFilesLoaded] = useState(false)
  const [prTab, setPrTab] = useState<"discussion" | "files">("discussion")
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [issueReactions, setIssueReactions] = useState<GitHubReaction[]>([])
  const [commentReactions, setCommentReactions] = useState<Record<number, GitHubReaction[]>>({})

  // 编辑标题与正文 / 管理标签 Sheet
  const [sheetMode, setSheetMode] = useState<"edit" | "labels" | null>(null)
  const [editTitle, setEditTitle] = useState("")
  const [editBody, setEditBody] = useState("")
  const [repoLabels, setRepoLabels] = useState<GitHubLabel[]>([])
  const [selectedLabels, setSelectedLabels] = useState<string[]>([])
  const [labelsLoading, setLabelsLoading] = useState(false)
  const [sheetSaving, setSheetSaving] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)

  const [resolvedCanWrite, setResolvedCanWrite] = useState<boolean | undefined>(() => {
    if (canWrite !== undefined) return canWrite
    const snap = getRepoSnapshot(fullName)
    if (snap) return canWriteRepo(snap.repo, fullName, getVerifiedUser()?.login || "")
    return undefined
  })
  const aliveRef = useRef(true)
  const pendingReactionsRef = useRef<Set<string>>(new Set())

  async function load() {
    setError(null)
    try {
      const [nextItem, nextComments, nextIssueReactions] = await Promise.all([
        getIssueOrPull(fullName, number),
        listIssueComments(fullName, number),
        listIssueReactions(fullName, number).catch(() => [] as GitHubReaction[]),
      ])
      if (!aliveRef.current) return
      setItem(nextItem)
      setComments(nextComments)
      setIssueReactions(nextIssueReactions)

      const targets = nextComments.slice(0, 8)
      if (targets.length > 0) {
        void Promise.allSettled(
          targets.map(async (c) => [c.id, await listCommentReactions(fullName, c.id)] as const)
        ).then((settled) => {
          if (!aliveRef.current) return
          const map: Record<number, GitHubReaction[]> = {}
          for (const res of settled) {
            if (res.status === "fulfilled") map[res.value[0]] = res.value[1]
          }
          setCommentReactions(map)
        })
      }

      if (canWrite === undefined && resolvedCanWrite === undefined && hasToken()) {
        void getRepo(fullName)
          .then((repo) => {
            if (aliveRef.current) {
              setResolvedCanWrite(canWriteRepo(repo, fullName, getVerifiedUser()?.login || ""))
            }
          })
          .catch(() => {})
      }
      if (nextItem.isPullRequest && prTab === "files") {
        const files = await listPullFiles(fullName, number)
        if (aliveRef.current) {
          setPrFiles(files)
          setPrFilesLoaded(true)
        }
      }
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => { aliveRef.current = false }
  }, [fullName, number])

  async function handlePrTabChange(next: "discussion" | "files") {
    setPrTab(next)
    if (next === "files" && !prFilesLoaded) {
      try {
        const files = await listPullFiles(fullName, number)
        if (aliveRef.current) {
          setPrFiles(files)
          setPrFilesLoaded(true)
        }
      } catch (e: any) {
        if (aliveRef.current) showToast("加载 PR 文件改动失败：" + String(e?.message || e), "error")
      }
    }
  }

  async function handleComment() {
    const body = await Dialog.prompt({
      title: `评论 #${number}`,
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

  async function handleToggleState() {
    if (!item) return
    const target: "open" | "closed" = item.state === "open" ? "closed" : "open"
    setBusyMessage(target === "closed" ? "正在关闭…" : "正在重新打开…")
    try {
      const updated = await updateIssueState(fullName, number, target)
      if (!aliveRef.current) return
      setItem(updated)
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
      message: `方式：${label}\n标题：${item.title}`,
      confirmLabel: "确认合并",
    })
    if (ok !== true) return
    setBusyMessage("正在合并 Pull Request…")
    try {
      await mergePullRequest(fullName, number, method)
      if (!aliveRef.current) return
      showToast("PR 已合并", "success")
      await load()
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
    setSheetMode("edit")
  }

  async function openLabelsSheet() {
    if (!item) return
    setSelectedLabels(item.labels.map((l) => l.name))
    setSheetError(null)
    setSheetMode("labels")
    setLabelsLoading(true)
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
      if (aliveRef.current) setLabelsLoading(false)
    }
  }

  async function handleSaveSheet() {
    if (!item || sheetSaving) return
    setSheetSaving(true)
    setSheetError(null)
    try {
      const updated =
        sheetMode === "edit"
          ? await updateIssueItem(fullName, number, { title: editTitle, body: editBody })
          : await updateIssueItem(fullName, number, { labels: selectedLabels })
      if (!aliveRef.current) return
      setItem((prev) => (prev ? { ...prev, ...updated, isPullRequest: prev.isPullRequest, merged: prev.merged } : updated))
      setSheetMode(null)
      showToast(sheetMode === "edit" ? "已更新内容" : "标签已更新", "success")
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
          <FormSheet
            navigationTitle={`编辑 ${kind}`}
            confirmTitle={sheetSaving ? "保存中…" : "保存"}
            confirmDisabled={sheetSaving || !editTitle.trim()}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null) }}
            onConfirm={() => void handleSaveSheet()}
          >
            <Section>
              <FormRow label="标题" value={editTitle} onChanged={setEditTitle} prompt="输入标题" />
              <FormRow label="正文" value={editBody} onChanged={setEditBody} prompt="支持 Markdown" multiline />
            </Section>
          </FormSheet>
        ) : sheetMode === "labels" ? (
          <FormSheet
            navigationTitle="管理标签"
            confirmTitle={sheetSaving ? "保存中…" : "保存"}
            confirmDisabled={sheetSaving || labelsLoading}
            error={sheetError}
            onCancel={() => { setSheetMode(null); setSheetError(null) }}
            onConfirm={() => void handleSaveSheet()}
          >
            <Section header={<Text>点击选择或取消标签（已选 {selectedLabels.length} 个）</Text>}>
              {labelsLoading ? (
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
                    <Button
                      key={lbl.name}
                      buttonStyle="plain"
                      action={() => {
                        setSelectedLabels((prev) =>
                          prev.includes(lbl.name)
                            ? prev.filter((n) => n !== lbl.name)
                            : [...prev, lbl.name]
                        )
                      }}
                    >
                      <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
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
                  )
                })
              )}
            </Section>
          </FormSheet>
        ) : <Text />,
      }}
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: item ? (
          <Menu title="操作" systemImage="ellipsis.circle">
            {hasToken() ? (
              <Button title="发表评论" systemImage="bubble.left" action={() => void handleComment()} />
            ) : null}
            {(() => {
              if (!hasToken()) return null
              const me = (getVerifiedUser()?.login || "").toLowerCase()
              const owner = (fullName.split("/")[0] || "").toLowerCase()
              const allowRepoWrite =
                canWrite !== undefined
                  ? canWrite
                  : resolvedCanWrite !== undefined
                    ? resolvedCanWrite
                    : Boolean(me && me === owner)
              const isAuthor = Boolean(me && item.author.login.toLowerCase() === me)
              return (
                <>
                  {allowRepoWrite ? (
                    <Button title="管理标签" systemImage="tag" action={() => void openLabelsSheet()} />
                  ) : null}
                  {allowRepoWrite || isAuthor ? (
                    <Button title="编辑标题与正文" systemImage="pencil" action={openEditSheet} />
                  ) : null}
                  {allowRepoWrite && item.isPullRequest && item.state === "open" && !item.merged ? (
                    <>
                      <Button title="合并 PR（Merge）" systemImage="arrow.triangle.merge" action={() => void handleMergePr("merge")} />
                      <Button title="压缩合并（Squash）" systemImage="arrow.triangle.merge" action={() => void handleMergePr("squash")} />
                      <Button title="变基合并（Rebase）" systemImage="arrow.triangle.merge" action={() => void handleMergePr("rebase")} />
                    </>
                  ) : null}
                  {!item.merged && (allowRepoWrite || isAuthor) ? (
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
              {item.labels.length > 0 ? (
                <GitHubLabelPills labels={item.labels} />
              ) : null}
            </VStack>
          </Section>

          {item.isPullRequest ? (
            <Section>
              <FilledSegmentedControl
                value={prTab}
                options={[
                  { value: "discussion" as const, title: `讨论（${comments.length}）` },
                  { value: "files" as const, title: "文件改动" },
                ]}
                onChanged={(v) => void handlePrTabChange(v)}
              />
            </Section>
          ) : null}

          {item.isPullRequest && prTab === "files" ? (
            !prFilesLoaded ? (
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
              parsedPrFiles.map(({ file, diff }) => (
                <Section
                  key={file.filename}
                  header={
                    <HStack alignment="center" spacing={6}>
                      <Text font="caption" foregroundStyle={COLOR_LABEL} lineLimit={1}>{file.filename}</Text>
                      <Spacer />
                      {file.additions > 0 ? <Text font="caption" foregroundStyle={COLOR_GREEN}>+{file.additions}</Text> : null}
                      {file.deletions > 0 ? <Text font="caption" foregroundStyle={COLOR_RED}>-{file.deletions}</Text> : null}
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
                </Section>
              ))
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
                    canReact={hasToken()}
                    onToggle={(c) => void handleToggleIssueReaction(c)}
                  />
                </VStack>
              </Section>

              <Section
                header={
                  <HStack alignment="center">
                    <Text>评论（{comments.length}）</Text>
                    <Spacer />
                    {hasToken() ? <Button title="回复" action={() => void handleComment()} /> : null}
                  </HStack>
                }
              >
                {comments.length === 0 ? (
                  <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无评论</Text>
                ) : (
                  comments.map((comment) => (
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
                      </HStack>
                      <GitHubMarkdown content={comment.body} fullName={fullName} onImageTap={setPreviewUrl} />
                      <ReactionBar
                        reactions={commentReactions[comment.id] || []}
                        currentLogin={getVerifiedUser()?.login || ""}
                        canReact={hasToken()}
                        onToggle={(c) => void handleToggleCommentReaction(comment.id, c)}
                      />
                    </VStack>
                  ))
                )}
              </Section>
            </>
          )}
        </>
      )}
    </List>
  )
}
