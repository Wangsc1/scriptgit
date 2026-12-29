/**
 * pages/GistDetailPage.tsx - 单个 Gist 详情与文件在线编辑页（全面参照 RepoDetailPage + GitHubFilesPage 设计）
 *
 * - 顶部信息卡对齐仓库主页（作者头像、名称、公开/私密徽章、完整描述、可点击星标切换、文件/评论计数与更新时间）
 * - 进入或从编辑器返回自动静默刷新 + 内存快照缓存（零跳动）
 * - 修改 Gist 描述使用多行 FormSheet（完整显示不截断）
 * - 文件行全宽可点击（带原生按压高亮）、左滑复制 Raw/重命名/删除；在线编辑保留底部 +/- 改动项切换栏
 * - 若包含 Markdown 文件，底部按 GitHub 官方客户端主题实时渲染预览
 */

import {
  Button,
  Capsule,
  DragGesture,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  ProgressView,
  RoundedRectangle,
  ScrollView,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
} from "scripting"
import {
  createGistComment,
  deleteGist,
  deleteGistComment,
  fetchGistRawContent,
  forkGist,
  getGist,
  getGistEmbedCode,
  getGistZipDownloadUrl,
  isGistStarred,
  listGistComments,
  starGist,
  unstarGist,
  updateGist,
  updateGistComment,
} from "../api/githubApi"
import type { GitHubGist, GitHubGistComment, GitHubGistFile } from "../types/github"
import { getVerifiedUser, guardAccount, hasToken } from "../services/authStore"
import { isGistPinned, togglePinnedGist } from "../services/remoteStore"
import { deleteGistSnapshot, getGistSnapshot, saveGistSnapshot } from "../services/detailCache"
import { downloadAndPresentFile } from "../services/fileDownloader"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay, useFileBusy } from "../components/BusyOverlay"
import { DiffViewer } from "../components/DiffViewer"
import { FileChangeSwitcher } from "../components/FileChangeSwitcher"
import { FormSheet } from "../components/FormSheet"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { LocalCodeEditor } from "../components/LocalCodeEditor"
import { createLocalCodeEditorController } from "../services/localCodeEditor"
import { toastContent } from "../components/Toast"
import { useObservableField } from "../hooks/useObservableField"
import { useToast } from "../hooks/useToast"
import { GistForksPage } from "./GistForksPage"
import { GistRevisionsPage } from "./GistRevisionsPage"
import { MemberProfilePage } from "./RepoMorePages"
import { countDiffLines, diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { SOFT_BG as BADGE_BG, groupedNavigation } from "../constants/theme"
import { formatBytes, relativeTime } from "../utils/format"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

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

function editorExt(name: string): "tsx" | "ts" | "js" | "jsx" | "txt" | "md" | "css" | "html" | "json" {
  const ext = name.split(".").pop()?.toLowerCase() || "txt"
  return (["tsx", "ts", "js", "jsx", "md", "css", "html", "json"].includes(ext) ? ext : "txt") as ReturnType<typeof editorExt>
}

function GistFileEditorView({
  gistId,
  filename,
  initialContent,
  isNew = false,
  readOnly = false,
  onClose,
  onSaved,
}: {
  gistId: string
  filename: string
  initialContent: string
  isNew?: boolean
  readOnly?: boolean
  onClose: () => void
  onSaved: (updated: GitHubGist) => void
}) {
  const baselineRef = useRef(initialContent)
  const creatingFile = useRef(isNew)
  const checkAccount = useMemo(() => guardAccount(), [])
  const editor = useMemo(() => {
    try {
      return {
        controller: createLocalCodeEditorController({
          content: initialContent,
          ext: editorExt(filename),
          readOnly,
        }),
        error: "",
      }
    } catch (e: any) {
      return { controller: null, error: "编辑器初始化失败：" + String(e?.message || e) }
    }
  }, [])
  const controller = editor.controller
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const selection = useObservable(0)
  const [viewKind, setViewKind] = useState(0)
  const [modified, setModified] = useState(false)
  const [diffStats, setDiffStats] = useState<{ added: number; deleted: number } | null>(null)
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const [diffRevision, setDiffRevision] = useState(0)
  const [diffBusy, setDiffBusy] = useState(false)
  const aliveRef = useRef(true)
  const closingRef = useRef(false)
  const tabTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  async function computeDiff(background = false) {
    if (!controller) return
    if (!background && selection.value !== 1) return
    if (!background) setDiffBusy(true)
    try {
      const draft = background ? controller.content : await controller.getContent()
      if (!aliveRef.current) return
      if (!background && selection.value !== 1) return
      const nextDiff = diffTextsToFileDiff(filename, baselineRef.current, draft, false)
      const counts = countDiffLines(nextDiff)
      const nextStats = counts.added > 0 || counts.deleted > 0 ? counts : null
      setDiffStats((prev) =>
        prev?.added === nextStats?.added && prev?.deleted === nextStats?.deleted ? prev : nextStats
      )
      if (!background) {
        setDiff(nextDiff)
        setDiffRevision((n) => n + 1)
      }
    } finally {
      if (aliveRef.current && !background) setDiffBusy(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    const onSelection = (value: number) => {
      if (!aliveRef.current) return
      setViewKind(value)
      if (tabTimerRef.current) clearTimeout(tabTimerRef.current)
      if (value === 1) {
        if (statsTimerRef.current) clearTimeout(statsTimerRef.current)
        setDiffBusy(true)
        tabTimerRef.current = setTimeout(() => void computeDiff(false), 0)
      }
    }
    selection.subscribe(onSelection)

    if (controller) {
      controller.onContentChanged = () => {
        if (!aliveRef.current) return
        if (statsTimerRef.current) clearTimeout(statsTimerRef.current)
        const changed = controller.content !== baselineRef.current
        setModified(changed)
        if (changed) statsTimerRef.current = setTimeout(() => void computeDiff(true), 700)
        else setDiffStats(null)
      }
    }

    return () => {
      aliveRef.current = false
      selection.unsubscribe(onSelection)
      if (tabTimerRef.current) clearTimeout(tabTimerRef.current)
      if (statsTimerRef.current) clearTimeout(statsTimerRef.current)
      if (controller) controller.onContentChanged = undefined
      controller?.dispose()
    }
  }, [controller])

  async function handleClose() {
    if (busy || closingRef.current) return
    closingRef.current = true
    try {
      if (controller) {
        const live = await controller.getContent()
        if (live !== baselineRef.current) {
          const discard = await Dialog.confirm({
            title: "放弃未保存的修改？",
            message: "尚未保存到 Gist 的修改将丢失。",
            confirmLabel: "放弃修改",
          })
          if (discard !== true) return
        }
      }
      if (aliveRef.current) onClose()
    } finally {
      closingRef.current = false
    }
  }

  async function handleSave() {
    if (!controller || busy) return
    setBusy(true)
    setStatus("")
    try {
      const live = await controller.getContent()
      if (!live) throw new Error("GitHub Gist 不允许保存空文件")
      checkAccount()
      const latest = await getGist(gistId)
      if (!aliveRef.current) return
      const remote = latest.files.find(f => f.filename === filename)
      checkAccount()
      if (creatingFile.current) {
        if (latest.files.some(f => f.filename.toLowerCase() === filename.toLowerCase())) {
          throw new Error("远端已存在同名文件，未覆盖。请保留草稿并更换文件名。")
        }
      } else if (!remote || remote.truncated || remote.content !== baselineRef.current) {
        throw new Error("远端文件已变化或无法核对，未覆盖。草稿已保留，请复制后刷新比较。")
      }
      const updated = await updateGist(gistId, {
        files: { [filename]: { content: live } },
      })
      if (!aliveRef.current) return
      checkAccount()
      creatingFile.current = false
      baselineRef.current = live
      setModified(controller.content !== live)
      const cleanDiff = diffTextsToFileDiff(filename, live, live, false)
      setDiffStats(null)
      setDiff(cleanDiff)
      setDiffRevision((n) => n + 1)
      setStatus("已保存到 Gist")
      onSaved(updated)
    } catch (e: any) {
      if (aliveRef.current) setStatus("保存失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  const { added, deleted } = useMemo(() => countDiffLines(diff), [diff])

  return (
    <VStack
      navigationBarBackButtonHidden={true}
      tabBarVisibility="hidden"
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      background={{ light: "white", dark: "#242424" }}
      foregroundStyle="label"
      ignoresSafeArea={{ regions: "all", edges: "bottom" }}
      toolbarBackground={{ style: { light: "white", dark: "#242424" }, bars: ["navigationBar"] }}
      toolbarBackgroundVisibility={{ visibility: "visible", bars: ["navigationBar"] }}
      navigationTitle={filename}
      navigationBarTitleDisplayMode="inline"
      overlay={busy ? { alignment: "center", content: <BusyOverlay title="正在保存到 Gist…" /> } : undefined}
      toolbar={{
        topBarLeading: <Button title="返回" action={() => void handleClose()} disabled={busy} />,
        topBarTrailing: !readOnly && controller ? (
          <Button title="保存" action={() => void handleSave()} disabled={busy} />
        ) : undefined,
      }}
    >
      {editor.error ? <Text font="caption" foregroundStyle="label" padding={8}>{editor.error}</Text> : null}
      {status ? (
        <Text font="caption" foregroundStyle={status.startsWith("已") ? "secondaryLabel" : "label"} padding={{ horizontal: 12, vertical: 6 }}>
          {status}
        </Text>
      ) : null}
      {controller && !readOnly ? (
        <FileChangeSwitcher
          selection={selection}
          disabled={busy}
          modified={modified}
          stats={diffStats}
          content={<LocalCodeEditor controller={controller} onBack={handleClose} />}
          changes={
            viewKind === 1 ? (
              <ScrollView
                frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                background={{ light: "white", dark: "#242424" }}
                ignoresSafeArea={{ regions: "all", edges: "bottom" }}
                simultaneousGesture={DragGesture({
                  minDistance: 20,
                  coordinateSpace: "local",
                }).onEnded(
                  (details: {
                    startLocation: { x: number }
                    translation: { width: number; height: number }
                  }) => {
                    if (
                      details.startLocation.x <= 24 &&
                      details.translation.width >= 80 &&
                      details.translation.width > Math.abs(details.translation.height) * 1.5
                    ) {
                      void handleClose()
                    }
                  }
                )}
              >
                <VStack spacing={6} padding={{ horizontal: 5, top: 10, bottom: 110 }}>
                  {diffBusy || !diff ? (
                    <ProgressView />
                  ) : (
                    <>
                      <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 6 }}>
                        −{deleted} +{added}
                      </Text>
                      {added === 0 && deleted === 0 ? (
                        <Text foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 6 }}>
                          当前内容与已保存版本一致，暂无改动。
                        </Text>
                      ) : (
                        <DiffViewer key={diffRevision} diff={diff} compact nativeAppearance />
                      )}
                    </>
                  )}
                </VStack>
              </ScrollView>
            ) : (
              <Text />
            )
          }
        />
      ) : controller ? (
        <LocalCodeEditor controller={controller} onBack={handleClose} />
      ) : null}
    </VStack>
  )
}

function EditGistDescSheet({
  displayTitle,
  initialDescription,
  saving,
  error,
  onCancel,
  onSave,
}: {
  displayTitle: string
  initialDescription: string
  saving: boolean
  error: string | null
  onCancel: () => void
  onSave: (nextDesc: string) => void
}) {
  const desc = useObservableField(initialDescription)
  return (
    <FormSheet
      navigationTitle="修改 Gist 描述"
      confirmTitle={saving ? "保存中…" : "保存"}
      confirmDisabled={saving}
      interactiveDismissDisabled={saving}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onSave(desc.getValue())}
    >
      <Section
        header={<Text textCase={null}>{displayTitle}</Text>}
        footer={<Text>留空保存可清空 Gist 描述。</Text>}
      >
        <TextField
          title="输入 Gist 描述"
          value={desc.obs}
          axis="vertical"
          lineLimit={{ min: 4, max: 14 }}
        />
      </Section>
    </FormSheet>
  )
}

function GistCommentEditorSheet({
  editingComment,
  saving,
  error,
  onCancel,
  onSubmit,
}: {
  editingComment: GitHubGistComment | null
  saving: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (body: string) => void
}) {
  const body = useObservableField(editingComment?.body ?? "")
  return (
    <FormSheet
      navigationTitle={editingComment ? "编辑评论" : "发表评论"}
      confirmTitle={saving ? "提交中…" : editingComment ? "保存" : "发布"}
      confirmDisabled={saving || !body.hasValidText}
      interactiveDismissDisabled={saving}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onSubmit(body.getValue())}
    >
      <Section
        header={<Text>Markdown 评论内容</Text>}
        footer={<Text>支持完整 GitHub Flavored Markdown 语法。</Text>}
      >
        <TextField
          title="写下你的评论…"
          value={body.obs}
          axis="vertical"
          lineLimit={{ min: 6, max: 16 }}
        />
      </Section>
    </FormSheet>
  )
}

type GistNavTarget =
  | { kind: "editor"; filename: string; content: string; isNew?: boolean; readOnly?: boolean }
  | { kind: "revisions" }
  | { kind: "forks" }
  | { kind: "gist"; gistId: string }
  | { kind: "profile"; login: string }

type GistSheetMode =
  | { kind: "editDesc" }
  | { kind: "comment"; editing: GitHubGistComment | null }

export function GistDetailPage({
  gistId,
  initialGist,
  initialStarred,
  onUpdated,
  onDeleted,
  onStarChanged,
  onForkCreated,
  onClose,
}: {
  gistId: string
  initialGist?: GitHubGist
  initialStarred?: boolean
  onUpdated?: (gist: GitHubGist) => void
  onDeleted?: (id: string) => void
  onStarChanged?: (id: string, starred: boolean, gist?: GitHubGist) => void
  onForkCreated?: (forked: GitHubGist) => void
  onClose?: () => void
}) {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const cachedSnap = getGistSnapshot(gistId)
  const seedGist = cachedSnap?.gist ?? initialGist ?? null

  const [gist, setGist] = useState<GitHubGist | null>(seedGist)
  const [starred, setStarred] = useState<boolean>(
    initialStarred !== undefined ? Boolean(initialStarred) : Boolean(cachedSnap?.starred)
  )
  const [pinned, setPinned] = useState(() => isGistPinned(gistId))
  const [loading, setLoading] = useState(!seedGist || seedGist.files.every((f) => f.content === undefined))
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { busyMessage, setBusyMessage, showFileOpening, openingFile } = useFileBusy()
  const [navTarget, setNavTarget] = useState<GistNavTarget | null>(null)
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null)
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)
  const [sheetMode, setSheetMode] = useState<GistSheetMode | null>(null)
  const [sheetSaving, setSheetSaving] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)

  // 评论讨论区状态
  const [comments, setComments] = useState<GitHubGistComment[]>([])
  const [commentsPage, setCommentsPage] = useState(1)
  const [commentsHasMore, setCommentsHasMore] = useState(false)
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false)
  const [commentsError, setCommentsError] = useState<string | null>(null)
  const [pendingDeleteComment, setPendingDeleteComment] = useState<GitHubGistComment | null>(null)

  const aliveRef = useRef(true)
  const prevGistIdRef = useRef(gistId)
  const loadSeqRef = useRef(0)
  const commentsSeqRef = useRef(0)
  const inFlightRef = useRef(false)

  async function loadComments(targetPage = 1, reset = true) {
    const seq = ++commentsSeqRef.current
    if (reset) {
      setCommentsLoading(true)
      setCommentsError(null)
    } else {
      setCommentsLoadingMore(true)
    }
    try {
      const res = await listGistComments(gistId, targetPage, 30)
      if (!aliveRef.current || seq !== commentsSeqRef.current) return
      setCommentsPage(targetPage)
      setCommentsHasMore(res.hasMore)
      setComments((prev) => {
        if (reset) return res.comments
        const seen = new Set(prev.map((c) => c.id))
        return prev.concat(res.comments.filter((c) => !seen.has(c.id)))
      })
    } catch (e: any) {
      if (aliveRef.current && seq === commentsSeqRef.current) {
        setCommentsError(String(e?.message || e))
      }
    } finally {
      if (aliveRef.current && seq === commentsSeqRef.current) {
        setCommentsLoading(false)
        setCommentsLoadingMore(false)
      }
    }
  }

  async function loadAll(silent = false, fallbackSeed?: GitHubGist | null) {
    if (inFlightRef.current && silent) return
    const targetGistId = gistId
    const seq = ++loadSeqRef.current
    inFlightRef.current = true
    const currentFallback =
      fallbackSeed !== undefined
        ? fallbackSeed
        : gist && gist.id === targetGistId
          ? gist
          : getGistSnapshot(targetGistId)?.gist ?? (initialGist?.id === targetGistId ? initialGist : null)
    if (!silent && !currentFallback) setLoading(true)
    setRefreshing(true)
    setError(null)
    try {
      const [fullRes, starRes] = await Promise.allSettled([
        getGist(targetGistId),
        isGistStarred(targetGistId),
      ])
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      let nextGist = currentFallback
      if (fullRes.status === "fulfilled") {
        nextGist = fullRes.value
        setGist(fullRes.value)
        onUpdated?.(fullRes.value)
      } else if (!nextGist) {
        throw fullRes.reason
      }
      const fallbackStarred =
        gist?.id === targetGistId
          ? starred
          : initialStarred !== undefined
            ? Boolean(initialStarred)
            : Boolean(getGistSnapshot(targetGistId)?.starred)
      const nextStarred = starRes.status === "fulfilled" ? starRes.value : fallbackStarred
      if (starRes.status === "fulfilled") setStarred(starRes.value)
      if (nextGist && nextGist.id === targetGistId) {
        saveGistSnapshot(targetGistId, { gist: nextGist, starred: nextStarred })
      }
    } catch (e: any) {
      if (aliveRef.current && seq === loadSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (seq === loadSeqRef.current) inFlightRef.current = false
      if (aliveRef.current && seq === loadSeqRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    const snap = getGistSnapshot(gistId)
    const nextSeed = snap?.gist ?? (initialGist?.id === gistId ? initialGist : null)
    if (prevGistIdRef.current !== gistId) {
      prevGistIdRef.current = gistId
      inFlightRef.current = false
      setGist(nextSeed)
      setStarred(initialStarred !== undefined ? Boolean(initialStarred) : Boolean(snap?.starred))
      setPinned(isGistPinned(gistId))
      setLoading(!nextSeed || nextSeed.files.every((f) => f.content === undefined))
      setRefreshing(false)
      setError(null)
      setNavTarget(null)
      setSheetMode(null)
      setComments([])
      setCommentsPage(1)
      setCommentsHasMore(false)
      setCommentsError(null)
    }
    const freshSnap = snap && Date.now() - snap.updatedAt < 15_000
    if (!freshSnap) {
      void loadAll(Boolean(snap), nextSeed)
    }
    void loadComments(1, true)
    return () => {
      aliveRef.current = false
      loadSeqRef.current++
      commentsSeqRef.current++
    }
  }, [gistId])

  function handleAppear() {
    setPinned(isGistPinned(gistId))
    const snap = getGistSnapshot(gistId)
    if (snap && Date.now() - snap.updatedAt < 15_000) return
    void loadAll(true)
  }

  async function handleToggleStar() {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token 后点星标", "warning")
      return
    }
    const target = !starred
    setBusyMessage(target ? "正在添加星标…" : "正在取消星标…")
    try {
      if (target) await starGist(gistId)
      else await unstarGist(gistId)
      if (!aliveRef.current) return
      setStarred(target)
      if (gist) saveGistSnapshot(gistId, { gist, starred: target })
      onStarChanged?.(gistId, target, gist ?? undefined)
      showToast(target ? "已添加星标" : "已取消星标", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("星标操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleForkGist() {
    if (!hasToken()) {
      showToast("请先在设置页配置带 gist 权限的 Token 后 Fork", "warning")
      return
    }
    if (busyMessage) return
    setBusyMessage("正在 Fork 到你的 Gist…")
    try {
      const forked = await forkGist(gistId)
      if (!aliveRef.current) return
      onForkCreated?.(forked)
      showToast("已 Fork 到你的 Gist", "success")
      setGist((prev) =>
        prev ? { ...prev, forksCount: (prev.forksCount ?? 0) + 1 } : prev
      )
      setNavTarget({ kind: "gist", gistId: forked.id })
    } catch (e: any) {
      if (aliveRef.current) showToast("Fork 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDownloadZip() {
    if (!gist || busyMessage) return
    const url = getGistZipDownloadUrl(gist.id, gist.owner?.login, gist.latestVersion)
    const filename = `gist-${gist.id.slice(0, 8)}.zip`
    setBusyMessage(`正在下载 ${filename}…`)
    try {
      await downloadAndPresentFile(url, {
        filename,
        onProgress: (p) => {
          if (!aliveRef.current) return
          const pct = Math.round(p * 100)
          setBusyMessage(pct > 0 && pct < 100 ? `正在下载 ${filename} (${pct}%)…` : `正在下载 ${filename}…`)
        },
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("下载 ZIP 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleOpenFile(file: GitHubGistFile) {
    if (!file.truncated && file.content !== undefined) {
      setNavTarget({ kind: "editor", filename: file.filename, content: file.content, readOnly: !isOwnGist })
      return
    }
    if (busyMessage) return
    // 列表摘要（content === undefined）禁止直接以空字符串进入可编辑模式，避免误保存清空原文件
    if (!file.truncated && file.content === undefined) {
      if (!showFileOpening(`正在拉取 ${file.filename} 内容…`)) return
      try {
        const fresh = await getGist(gistId)
        if (!aliveRef.current) return
        setGist(fresh)
        saveGistSnapshot(gistId, { gist: fresh, starred })
        onUpdated?.(fresh)
        const matched = fresh.files.find((f) => f.filename === file.filename)
        if (matched && !matched.truncated && matched.content !== undefined) {
          setNavTarget({ kind: "editor", filename: matched.filename, content: matched.content, readOnly: !isOwnGist })
          return
        }
        const rawUrl = matched?.rawUrl || file.rawUrl
        if (rawUrl) {
          const fullText = await fetchGistRawContent(rawUrl)
          if (!aliveRef.current) return
          setNavTarget({ kind: "editor", filename: file.filename, content: fullText, readOnly: true })
          return
        }
        showToast("未能读取文件内容，请下拉刷新后重试", "warning")
      } catch (e: any) {
        if (aliveRef.current) {
          showToast("加载文件内容失败，请刷新后重试：" + String(e?.message || e), "warning")
        }
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
      return
    }
    if (!showFileOpening(`正在拉取 ${file.filename} 完整内容…`)) return
    try {
      const fullText = await fetchGistRawContent(file.rawUrl)
      if (!aliveRef.current) return
      setNavTarget({ kind: "editor", filename: file.filename, content: fullText, readOnly: true })
    } catch (e: any) {
      if (aliveRef.current) showToast(String(e?.message || e), "warning")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  function handleTogglePin() {
    try {
      togglePinnedGist(gistId)
      const nowPinned = isGistPinned(gistId)
      setPinned(nowPinned)
      showToast(nowPinned ? "已置顶到列表" : "已取消置顶", "success")
    } catch { showToast("置顶状态保存失败，请重试", "error") }
  }

  function handleEditDescription() {
    if (!gist) return
    setSheetError(null)
    setSheetMode({ kind: "editDesc" })
  }

  async function handleSaveDescription(nextDesc: string) {
    if (!gist || sheetSaving) return
    setSheetSaving(true)
    setSheetError(null)
    try {
      const updated = await updateGist(gist.id, { description: nextDesc.trim() })
      if (!aliveRef.current) return
      setGist(updated)
      saveGistSnapshot(gistId, { gist: updated, starred })
      onUpdated?.(updated)
      setSheetMode(null)
      showToast("描述已更新", "success")
    } catch (e: any) {
      if (aliveRef.current) setSheetError("更新失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetSaving(false)
    }
  }

  async function handleSubmitComment(body: string, editing: GitHubGistComment | null) {
    if (sheetSaving) return
    const trimmed = body.trim()
    if (!trimmed) {
      setSheetError("评论内容不能为空")
      return
    }
    setSheetSaving(true)
    setSheetError(null)
    try {
      if (editing) {
        const updated = await updateGistComment(gistId, editing.id, trimmed)
        if (!aliveRef.current) return
        setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
        setSheetMode(null)
        showToast("评论已更新", "success")
      } else {
        const created = await createGistComment(gistId, trimmed)
        if (!aliveRef.current) return
        if (!commentsHasMore) {
          setComments((prev) => (prev.some((c) => c.id === created.id) ? prev : prev.concat(created)))
        }
        setGist((prev) => {
          if (!prev) return prev
          const next = { ...prev, comments: prev.comments + 1 }
          saveGistSnapshot(gistId, { gist: next, starred })
          onUpdated?.(next)
          return next
        })
        setSheetMode(null)
        showToast(
          commentsHasMore ? "评论已发布（位于讨论末尾，加载更多即可查看）" : "评论已发布",
          "success"
        )
      }
    } catch (e: any) {
      if (aliveRef.current) setSheetError("提交失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSheetSaving(false)
    }
  }

  async function confirmDeleteComment() {
    const target = pendingDeleteComment
    setPendingDeleteComment(null)
    if (!target) return
    setBusyMessage("正在删除评论…")
    try {
      await deleteGistComment(gistId, target.id)
      if (!aliveRef.current) return
      setComments((prev) => prev.filter((c) => c.id !== target.id))
      setGist((prev) => {
        if (!prev) return prev
        const next = { ...prev, comments: Math.max(0, prev.comments - 1) }
        saveGistSnapshot(gistId, { gist: next, starred })
        onUpdated?.(next)
        return next
      })
      showToast("评论已删除", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除评论失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleAddFile() {
    if (!gist) return
    const name = await Dialog.prompt({
      title: "新增 Gist 文件",
      placeholder: "newfile.ts",
      confirmLabel: "下一步",
      cancelLabel: "取消",
    })
    const clean = (name || "").trim()
    if (!clean) return
    if (clean.includes("/")) {
      showToast("Gist 文件名不能包含斜杠 /", "warning")
      return
    }
    if (gist.files.some((f) => f.filename.toLowerCase() === clean.toLowerCase())) {
      showToast(`已存在同名文件「${clean}」`, "warning")
      return
    }
    setNavTarget({ kind: "editor", filename: clean, content: "", isNew: true, readOnly: false })
  }

  async function handleRenameFile(file: GitHubGistFile) {
    if (!gist) return
    const next = await Dialog.prompt({
      title: "重命名文件",
      defaultValue: file.filename,
      confirmLabel: "确认",
      cancelLabel: "取消",
    })
    const clean = (next || "").trim()
    if (!clean || clean === file.filename) return
    if (clean.includes("/")) {
      showToast("Gist 文件名不能包含斜杠 /", "warning")
      return
    }
    if (gist.files.some((f) => f.filename !== file.filename && f.filename.toLowerCase() === clean.toLowerCase())) {
      showToast(`已存在同名文件「${clean}」`, "warning")
      return
    }
    setBusyMessage("正在重命名…")
    try {
      // 仅传新 filename、不传 content，让 GitHub 原样保留远端完整内容（避免大文件 truncated 截断覆盖）
      const updated = await updateGist(gist.id, {
        files: { [file.filename]: { filename: clean } },
      })
      if (!aliveRef.current) return
      setGist(updated)
      saveGistSnapshot(gistId, { gist: updated, starred })
      onUpdated?.(updated)
      showToast("文件已重命名", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("重命名失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteFile(file: GitHubGistFile) {
    if (!gist || gist.files.length <= 1) return
    const ok = await Dialog.confirm({
      title: `删除文件「${file.filename}」？`,
      message: "将从该 Gist 中移除此文件。",
      confirmLabel: "删除",
    })
    if (ok !== true) return
    setBusyMessage("正在删除文件…")
    try {
      const updated = await updateGist(gist.id, {
        files: { [file.filename]: null },
      })
      if (!aliveRef.current) return
      setGist(updated)
      saveGistSnapshot(gistId, { gist: updated, starred })
      onUpdated?.(updated)
      showToast("已删除文件", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function confirmDeleteGist() {
    setShowDeleteAlert(false)
    setBusyMessage("正在删除 Gist…")
    try {
      await deleteGist(gistId)
      if (!aliveRef.current) return
      deleteGistSnapshot(gistId)
      onDeleted?.(gistId)
      ;(onClose ?? dismiss)()
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const displayTitle = gist?.files[0]?.filename || "Gist 详情"
  const webUrl = gist?.htmlUrl || `https://gist.github.com/${gistId}`
  const httpsCloneUrl = gist?.gitPullUrl || `https://gist.github.com/${gistId}.git`
  const sshCloneUrl = `git@gist.github.com:${gistId}.git`
  const embedCode = getGistEmbedCode(gistId, gist?.owner?.login)
  const currentLogin = getVerifiedUser()?.login || ""
  const isOwnGist = Boolean(
    currentLogin &&
      gist?.owner?.login &&
      gist.owner.login.toLowerCase() === currentLogin.toLowerCase()
  )
  const markdownPreviewFiles = useMemo(
    () =>
      (gist?.files ?? []).filter(
        (f) => /\.md$/i.test(f.filename) && typeof f.content === "string" && f.content.trim().length > 0
      ),
    [gist]
  )

  return (
    <List
      navigationTitle={displayTitle}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      onAppear={handleAppear}
      refreshable={async () => {
        await Promise.all([loadAll(false), loadComments(1, true)])
      }}
      overlay={busyMessage ? { alignment: "center", content: <BusyOverlay title={busyMessage} dimBackground={!openingFile} /> } : undefined}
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
        isPresented: previewImageUrl !== null,
        onChanged: (presented: boolean) => { if (!presented) setPreviewImageUrl(null) },
        content: previewImageUrl ? (
          <ImageViewer key={previewImageUrl} url={previewImageUrl} onClose={() => setPreviewImageUrl(null)} />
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
        content: sheetMode ? (
          sheetMode.kind === "editDesc" ? (
            <EditGistDescSheet
              key={`edit-desc:${gistId}`}
              displayTitle={displayTitle}
              initialDescription={gist?.description || ""}
              saving={sheetSaving}
              error={sheetError}
              onCancel={() => { setSheetMode(null); setSheetError(null) }}
              onSave={(nextDesc) => void handleSaveDescription(nextDesc)}
            />
          ) : (
            <GistCommentEditorSheet
              key={`comment:${sheetMode.editing?.id ?? "new"}`}
              editingComment={sheetMode.editing}
              saving={sheetSaving}
              error={sheetError}
              onCancel={() => { setSheetMode(null); setSheetError(null) }}
              onSubmit={(body) => void handleSubmitComment(body, sheetMode.editing)}
            />
          )
        ) : <></>,
      }}
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget ? (
          navTarget.kind === "editor" ? (
            <GistFileEditorView
              key={`${gistId}:${navTarget.filename}:${Boolean(navTarget.readOnly)}`}
              gistId={gistId}
              filename={navTarget.filename}
              initialContent={navTarget.content}
              isNew={navTarget.isNew}
              readOnly={navTarget.readOnly ?? !isOwnGist}
              onClose={() => setNavTarget(null)}
              onSaved={(updated) => {
                setGist(updated)
                saveGistSnapshot(gistId, { gist: updated, starred })
                onUpdated?.(updated)
              }}
            />
          ) : navTarget.kind === "revisions" ? (
            <GistRevisionsPage
              key={`revisions:${gistId}`}
              gistId={gistId}
              gistTitle={displayTitle}
              ownerLogin={gist?.owner?.login}
            />
          ) : navTarget.kind === "forks" ? (
            <GistForksPage
              key={`forks:${gistId}`}
              gistId={gistId}
              gistTitle={displayTitle}
              canFork={!isOwnGist}
              onOpenFork={(forkId) => setNavTarget({ kind: "gist", gistId: forkId })}
              renderForkDestination={(forkId) => (
                <GistDetailPage
                  key={`gist:${forkId}`}
                  gistId={forkId}
                  onUpdated={onUpdated}
                  onDeleted={onDeleted}
                  onStarChanged={onStarChanged}
                  onForkCreated={onForkCreated}
                />
              )}
              onForked={(created) => onForkCreated?.(created)}
            />
          ) : navTarget.kind === "gist" ? (
            <GistDetailPage
              key={`gist:${navTarget.gistId}`}
              gistId={navTarget.gistId}
              onUpdated={onUpdated}
              onDeleted={onDeleted}
              onStarChanged={onStarChanged}
              onForkCreated={onForkCreated}
            />
          ) : (
            <MemberProfilePage
              key={`profile:${navTarget.login}`}
              login={navTarget.login}
            />
          )
        ) : <Text />,
      }}
      alert={{
        title: pendingDeleteComment ? "删除这条评论？" : "永久删除此 Gist？",
        message: (
          <Text>
            {pendingDeleteComment
              ? "删除后无法恢复该评论内容。"
              : `将不可逆地删除「${displayTitle}」及其全部文件。`}
          </Text>
        ),
        isPresented: showDeleteAlert || pendingDeleteComment !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            setShowDeleteAlert(false)
            setPendingDeleteComment(null)
          }
        },
        actions: (
          <>
            <Button
              title="取消"
              role="cancel"
              action={() => {
                setShowDeleteAlert(false)
                setPendingDeleteComment(null)
              }}
            />
            <Button
              title="确认删除"
              role="destructive"
              action={() => {
                if (pendingDeleteComment) void confirmDeleteComment()
                else void confirmDeleteGist()
              }}
            />
          </>
        ),
      }}
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: gist ? (
          <Menu title="更多" systemImage="ellipsis">
            <Button
              title={starred ? "取消星标" : "点星标"}
              systemImage={starred ? "star.slash" : "star"}
              action={() => void handleToggleStar()}
            />
            {!isOwnGist && hasToken() ? (
              <Button
                title="Fork 此 Gist"
                systemImage="tuningfork"
                action={() => void handleForkGist()}
              />
            ) : null}
            <Button
              title={pinned ? "取消置顶" : "置顶 Gist"}
              systemImage={pinned ? "pin.slash" : "pin"}
              action={handleTogglePin}
            />
            {isOwnGist ? (
              <Button title="新增文件" systemImage="doc.badge.plus" action={() => void handleAddFile()} />
            ) : null}
            {isOwnGist ? (
              <Button title="修改描述" systemImage="pencil" action={handleEditDescription} />
            ) : null}
            {gist.owner?.login ? (
              <Button
                title={`查看 @${gist.owner.login} 主页`}
                systemImage="person.crop.circle"
                action={() => setNavTarget({ kind: "profile", login: gist.owner.login })}
              />
            ) : null}
            <Button
              title="复制 Gist 链接"
              systemImage="link"
              action={async () => {
                await Pasteboard.setString(webUrl)
                showToast("已复制链接", "success")
              }}
            />
            <Button
              title="复制 Embed 嵌入代码"
              systemImage="chevron.left.forwardslash.chevron.right"
              action={async () => {
                await Pasteboard.setString(embedCode)
                showToast("已复制 Embed 代码", "success")
              }}
            />
            <Button
              title="复制 HTTPS Clone 地址"
              systemImage="arrow.down.doc"
              action={async () => {
                await Pasteboard.setString(httpsCloneUrl)
                showToast("已复制 HTTPS Clone 地址", "success")
              }}
            />
            <Button
              title="复制 SSH Clone 地址"
              systemImage="terminal"
              action={async () => {
                await Pasteboard.setString(sshCloneUrl)
                showToast("已复制 SSH Clone 地址", "success")
              }}
            />
            <Button
              title="下载 ZIP 归档"
              systemImage="archivebox"
              action={() => void handleDownloadZip()}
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
            {isOwnGist ? (
              <Button
                title="删除 Gist"
                systemImage="trash"
                role="destructive"
                action={() => setShowDeleteAlert(true)}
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
      ) : null}

      <Section>
        <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
          <HStack alignment="center" spacing={10}>
            <Button
              buttonStyle="plain"
              disabled={!gist?.owner?.login}
              action={() => {
                if (gist?.owner?.login) setNavTarget({ kind: "profile", login: gist.owner.login })
              }}
            >
              <HStack alignment="center" spacing={10}>
                <AvatarView url={gist?.owner?.avatarUrl} size={32} />
                <VStack alignment="leading" spacing={2}>
                  <HStack alignment="center" spacing={4}>
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                      {gist?.owner?.login || "Gist"}
                    </Text>
                    {gist?.owner?.login ? (
                      <Image systemName="chevron.right" font={9} foregroundStyle={COLOR_TERTIARY_LABEL} />
                    ) : null}
                  </HStack>
                  <Text font={18} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {displayTitle}
                  </Text>
                </VStack>
              </HStack>
            </Button>
            <Spacer />
            {gist ? (
              <MetaPill
                text={gist.public ? "公开" : "私密"}
                fgColor={gist.public ? COLOR_GREEN : COLOR_PURPLE}
                bgColor={gist.public ? BADGE_BG.green : BADGE_BG.purple}
              />
            ) : null}
          </HStack>

          {gist?.forkOf ? (
            <Button
              buttonStyle="plain"
              action={() => setNavTarget({ kind: "gist", gistId: gist.forkOf!.id })}
            >
              <HStack alignment="center" spacing={5}>
                <Image systemName="arrow.triangle.branch" font={11} foregroundStyle={COLOR_ACCENT} />
                <Text font={12} foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                  Forked from {gist.forkOf.ownerLogin ? `${gist.forkOf.ownerLogin}/` : ""}{gist.forkOf.id.slice(0, 8)}
                </Text>
              </HStack>
            </Button>
          ) : null}

          {gist?.description ? (
            <Text font={14} foregroundStyle={COLOR_LABEL}>
              {gist.description}
            </Text>
          ) : null}

          <HStack alignment="center" spacing={12}>
            <Button buttonStyle="plain" action={() => void handleToggleStar()}>
              <HStack alignment="center" spacing={3}>
                <Image
                  systemName={starred ? "star.fill" : "star"}
                  font={12}
                  foregroundStyle={starred ? COLOR_ORANGE : COLOR_SECONDARY_LABEL}
                />
                <Text font={12} foregroundStyle={starred ? COLOR_ORANGE : COLOR_SECONDARY_LABEL}>
                  {starred ? "已星标" : "星标"}
                </Text>
              </HStack>
            </Button>
            {!isOwnGist && hasToken() ? (
              <Button buttonStyle="plain" action={() => void handleForkGist()}>
                <HStack alignment="center" spacing={3}>
                  <Image systemName="tuningfork" font={12} foregroundStyle={COLOR_ACCENT} />
                  <Text font={12} foregroundStyle={COLOR_ACCENT}>
                    Fork
                  </Text>
                </HStack>
              </Button>
            ) : null}
            <HStack alignment="center" spacing={3}>
              <Image systemName="doc.plaintext" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {gist?.files.length ?? 0} 文件
              </Text>
            </HStack>
            <HStack alignment="center" spacing={3}>
              <Image systemName="bubble.left" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {gist?.comments ?? comments.length} 评论
              </Text>
            </HStack>
            <Spacer />
            {refreshing ? (
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>刷新中…</Text>
            ) : gist?.updatedAt ? (
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {relativeTime(gist.updatedAt)}
              </Text>
            ) : null}
          </HStack>
        </VStack>
      </Section>

      <Section header={<Text>网页功能 · 修订与协作</Text>}>
        <Button
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          action={() => setNavTarget({ kind: "revisions" })}
        >
          <HStack
            alignment="center"
            spacing={10}
            padding={{ vertical: 2 }}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            contentShape={{ kind: "interaction", shape: "rect" }}
          >
            <ZStack
              alignment="center"
              frame={{ width: 28, height: 28 }}
              background={<RoundedRectangle cornerRadius={7} fill={BADGE_BG.orange} />}
              fixedSize
            >
              <Image systemName="clock.arrow.circlepath" font={13} foregroundStyle={COLOR_ORANGE} />
            </ZStack>
            <VStack alignment="leading" spacing={1}>
              <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL}>
                修订历史（Revisions）
              </Text>
              <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                查看历次提交快照与逐行高亮 Diff
              </Text>
            </VStack>
            <Spacer />
            {gist?.historyCount !== undefined ? (
              <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {gist.historyCount}
              </Text>
            ) : null}
            <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_TERTIARY_LABEL} />
          </HStack>
        </Button>

        <Button
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          action={() => setNavTarget({ kind: "forks" })}
        >
          <HStack
            alignment="center"
            spacing={10}
            padding={{ vertical: 2 }}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            contentShape={{ kind: "interaction", shape: "rect" }}
          >
            <ZStack
              alignment="center"
              frame={{ width: 28, height: 28 }}
              background={<RoundedRectangle cornerRadius={7} fill={BADGE_BG.purple} />}
              fixedSize
            >
              <Image systemName="tuningfork" font={13} foregroundStyle={COLOR_PURPLE} />
            </ZStack>
            <VStack alignment="leading" spacing={1}>
              <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL}>
                Forks 分叉
              </Text>
              <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                查看所有分叉版本或一键 Fork
              </Text>
            </VStack>
            <Spacer />
            {gist?.forksCount !== undefined ? (
              <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {gist.forksCount}
              </Text>
            ) : null}
            <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_TERTIARY_LABEL} />
          </HStack>
        </Button>
      </Section>

      <Section
        header={
          <HStack alignment="center">
            <Text>代码与文件（{gist?.files.length ?? 0}）</Text>
            <Spacer />
            {gist && isOwnGist ? <Button title="新增" action={() => void handleAddFile()} /> : null}
          </HStack>
        }
      >
        {loading && (!gist || gist.files.every((f) => f.content === undefined)) ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载文件内容…</Text>
          </HStack>
        ) : !gist || gist.files.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无文件</Text>
        ) : (
          gist.files.map((file) => {
            const metaParts: string[] = [formatBytes(file.size)]
            if (file.language) metaParts.push(file.language)
            if (file.truncated) metaParts.push("大文件 · Raw 预览")
            return (
              <Button
                key={file.filename}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => void handleOpenFile(file)}
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button
                      title="Raw 链接"
                      tint={SWIPE.normal}
                      action={async () => {
                        await Pasteboard.setString(file.rawUrl)
                        showToast("已复制 Raw 链接", "success")
                      }}
                    />,
                    ...(isOwnGist
                      ? [
                          <Button
                            title="重命名"
                            tint={SWIPE.alternate}
                            action={() => void handleRenameFile(file)}
                          />,
                        ]
                      : []),
                    ...(isOwnGist && gist.files.length > 1
                      ? [
                          <Button
                            title="删除"
                            tint={SWIPE.destructive}
                            action={() => void handleDeleteFile(file)}
                          />,
                        ]
                      : []),
                  ],
                }}
              >
                <HStack
                  alignment="center"
                  spacing={10}
                  padding={{ vertical: 2 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  contentShape={{ kind: "interaction", shape: "rect" }}
                >
                  <ZStack
                    alignment="center"
                    frame={{ width: 28, height: 28 }}
                    background={<RoundedRectangle cornerRadius={7} fill={BADGE_BG.blue} />}
                    fixedSize
                  >
                    <Image systemName="doc.text" font={13} foregroundStyle={COLOR_ACCENT} />
                  </ZStack>
                  <VStack alignment="leading" spacing={2}>
                    <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                      {file.filename}
                    </Text>
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                      {metaParts.join(" · ")}
                    </Text>
                  </VStack>
                  <Spacer />
                  <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </HStack>
              </Button>
            )
          })
        )}
      </Section>

      {markdownPreviewFiles.map((mdFile) => (
        <Section
          key={`md:${mdFile.filename}`}
          header={
            <HStack alignment="center" spacing={6}>
              <Image systemName="doc.text" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={13} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} textCase={null}>
                {mdFile.filename}
              </Text>
            </HStack>
          }
        >
          <VStack
            alignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            listRowInsets={{ top: 14, bottom: 18, leading: 16, trailing: 16 }}
          >
            <GitHubMarkdown
              content={mdFile.content || ""}
              fullName={gist?.owner?.login ? `${gist.owner.login}/${gist.id}` : gistId}
              onImageTap={(url) => setPreviewImageUrl(url)}
            />
          </VStack>
        </Section>
      ))}

      <Section
        header={
          <HStack alignment="center">
            <Text>评论讨论（{Math.max(gist?.comments ?? 0, comments.length)}）</Text>
            <Spacer />
            {hasToken() ? (
              <Button
                title="发表评论"
                action={() => {
                  setSheetError(null)
                  setSheetMode({ kind: "comment", editing: null })
                }}
              />
            ) : null}
          </HStack>
        }
        footer={
          commentsHasMore ? (
            <HStack frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <Button
                title={commentsLoadingMore ? "加载中…" : "加载更多评论"}
                disabled={commentsLoadingMore}
                action={() => void loadComments(commentsPage + 1, false)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {commentsError ? (
          <Text font="caption" foregroundStyle={COLOR_RED}>加载评论失败：{commentsError}</Text>
        ) : commentsLoading && comments.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载评论…</Text>
          </HStack>
        ) : comments.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
            {hasToken() ? "暂无评论，点击右上角「发表评论」参与讨论" : "暂无评论"}
          </Text>
        ) : (
          comments.map((comment) => {
            const isOwnComment = Boolean(
              currentLogin &&
                comment.user.login &&
                comment.user.login.toLowerCase() === currentLogin.toLowerCase()
            )
            const isGistAuthor = Boolean(
              gist?.owner?.login &&
                comment.user.login &&
                comment.user.login.toLowerCase() === gist.owner.login.toLowerCase()
            )
            return (
              <VStack
                key={comment.id}
                alignment="leading"
                spacing={8}
                padding={{ vertical: 4 }}
                trailingSwipeActions={
                  isOwnComment || isOwnGist
                    ? {
                        allowsFullSwipe: false,
                        actions: [
                          ...(isOwnComment
                            ? [
                                <Button
                                  title="编辑"
                                  tint={SWIPE.alternate}
                                  action={() => {
                                    setSheetError(null)
                                    setSheetMode({ kind: "comment", editing: comment })
                                  }}
                                />,
                              ]
                            : []),
                          <Button
                            title="删除"
                            tint={SWIPE.destructive}
                            action={() => setPendingDeleteComment(comment)}
                          />,
                        ],
                      }
                    : undefined
                }
              >
                <HStack alignment="center" spacing={8}>
                  <Button
                    buttonStyle="plain"
                    disabled={!comment.user.login}
                    action={() => {
                      if (comment.user.login) setNavTarget({ kind: "profile", login: comment.user.login })
                    }}
                  >
                    <HStack alignment="center" spacing={8}>
                      <AvatarView url={comment.user.avatarUrl} size={24} />
                      <Text font={13} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {comment.user.login || "未知用户"}
                      </Text>
                    </HStack>
                  </Button>
                  {isGistAuthor ? (
                    <MetaPill text="作者" fgColor={COLOR_ACCENT} bgColor={BADGE_BG.blue} />
                  ) : null}
                  <Spacer />
                  <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                    {comment.createdAt ? relativeTime(comment.createdAt) : ""}
                  </Text>
                  {isOwnComment || isOwnGist ? (
                    <Menu title="操作" systemImage="ellipsis">
                      {isOwnComment ? (
                        <Button
                          title="编辑评论"
                          systemImage="pencil"
                          action={() => {
                            setSheetError(null)
                            setSheetMode({ kind: "comment", editing: comment })
                          }}
                        />
                      ) : null}
                      <Button
                        title="删除评论"
                        systemImage="trash"
                        role="destructive"
                        action={() => setPendingDeleteComment(comment)}
                      />
                    </Menu>
                  ) : null}
                </HStack>
                <GitHubMarkdown
                  content={comment.body || ""}
                  fullName={gist?.owner?.login ? `${gist.owner.login}/${gist.id}` : gistId}
                  onImageTap={(url) => setPreviewImageUrl(url)}
                />
              </VStack>
            )
          })
        )}
      </Section>
    </List>
  )
}
