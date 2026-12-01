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
  deleteGist,
  getGist,
  isGistStarred,
  starGist,
  unstarGist,
  updateGist,
} from "../api/githubApi"
import type { GitHubGist, GitHubGistFile } from "../types/github"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { isGistPinned, togglePinnedGist } from "../services/remoteStore"
import { deleteGistSnapshot, getGistSnapshot, saveGistSnapshot } from "../services/detailCache"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { DiffViewer } from "../components/DiffViewer"
import { FileChangeSwitcher } from "../components/FileChangeSwitcher"
import { FormSheet } from "../components/FormSheet"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { LocalCodeEditor } from "../components/LocalCodeEditor"
import { createLocalCodeEditorController } from "../services/localCodeEditor"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { countDiffLines, diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { formatBytes, relativeTime } from "../utils/format"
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
} as const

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
  readOnly = false,
  onClose,
  onSaved,
}: {
  gistId: string
  filename: string
  initialContent: string
  readOnly?: boolean
  onClose: () => void
  onSaved: (updated: GitHubGist) => void
}) {
  const baselineRef = useRef(initialContent)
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
        statsTimerRef.current = setTimeout(() => void computeDiff(true), 700)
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
      const updated = await updateGist(gistId, {
        files: { [filename]: { content: live } },
      })
      if (!aliveRef.current) return
      baselineRef.current = live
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
      {editor.error ? <Text font="caption" foregroundStyle="red" padding={8}>{editor.error}</Text> : null}
      {status ? (
        <Text font="caption" foregroundStyle={status.startsWith("已") ? "systemGreen" : "systemRed"} padding={{ horizontal: 12, vertical: 6 }}>
          {status}
        </Text>
      ) : null}
      {controller && !readOnly ? (
        <FileChangeSwitcher
          selection={selection}
          disabled={busy}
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

export function GistDetailPage({
  gistId,
  initialGist,
  initialStarred,
  onUpdated,
  onDeleted,
  onStarChanged,
  onClose,
}: {
  gistId: string
  initialGist?: GitHubGist
  initialStarred?: boolean
  onUpdated?: (gist: GitHubGist) => void
  onDeleted?: (id: string) => void
  onStarChanged?: (id: string, starred: boolean, gist?: GitHubGist) => void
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
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [editingFile, setEditingFile] = useState<{ filename: string; content: string } | null>(null)
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null)
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)
  const [showEditDesc, setShowEditDesc] = useState(false)
  const [descDraft, setDescDraft] = useState("")
  const [descSaving, setDescSaving] = useState(false)
  const [descError, setDescError] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)
  const inFlightRef = useRef(false)

  async function loadAll(silent = false) {
    if (inFlightRef.current && silent) return
    const seq = ++loadSeqRef.current
    inFlightRef.current = true
    if (!silent && !gist) setLoading(true)
    setRefreshing(true)
    setError(null)
    try {
      const [fullRes, starRes] = await Promise.allSettled([
        getGist(gistId),
        isGistStarred(gistId),
      ])
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      let nextGist = gist
      if (fullRes.status === "fulfilled") {
        nextGist = fullRes.value
        setGist(fullRes.value)
        onUpdated?.(fullRes.value)
      } else if (!nextGist) {
        throw fullRes.reason
      }
      const nextStarred = starRes.status === "fulfilled" ? starRes.value : starred
      if (starRes.status === "fulfilled") setStarred(starRes.value)
      if (nextGist) {
        saveGistSnapshot(gistId, { gist: nextGist, starred: nextStarred })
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
    const freshSnap = snap && Date.now() - snap.updatedAt < 15_000
    if (!freshSnap) {
      void loadAll(Boolean(snap))
    }
    return () => {
      aliveRef.current = false
      loadSeqRef.current++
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

  function handleTogglePin() {
    togglePinnedGist(gistId)
    const nowPinned = isGistPinned(gistId)
    setPinned(nowPinned)
    showToast(nowPinned ? "已置顶到列表" : "已取消置顶", "success")
  }

  function handleEditDescription() {
    if (!gist) return
    setDescDraft(gist.description || "")
    setDescError(null)
    setShowEditDesc(true)
  }

  async function handleSaveDescription() {
    if (!gist || descSaving) return
    setDescSaving(true)
    setDescError(null)
    try {
      const updated = await updateGist(gist.id, { description: descDraft.trim() })
      if (!aliveRef.current) return
      setGist(updated)
      saveGistSnapshot(gistId, { gist: updated, starred })
      onUpdated?.(updated)
      setShowEditDesc(false)
      showToast("描述已更新", "success")
    } catch (e: any) {
      if (aliveRef.current) setDescError("更新失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setDescSaving(false)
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
    setEditingFile({ filename: clean, content: "\n" })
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
  const currentLogin = getVerifiedUser()?.login || ""
  const isOwnGist = Boolean(
    currentLogin &&
      gist?.owner?.login &&
      gist.owner.login.toLowerCase() === currentLogin.toLowerCase()
  )
  const markdownPreviewFile = useMemo(
    () =>
      gist?.files.find(
        (f) => /\.md$/i.test(f.filename) && typeof f.content === "string" && f.content.trim().length > 0
      ) ?? null,
    [gist]
  )

  return (
    <List
      navigationTitle={displayTitle}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      onAppear={handleAppear}
      refreshable={() => loadAll(false)}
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
        isPresented: previewImageUrl !== null,
        onChanged: (presented: boolean) => { if (!presented) setPreviewImageUrl(null) },
        content: previewImageUrl ? (
          <ImageViewer key={previewImageUrl} url={previewImageUrl} onClose={() => setPreviewImageUrl(null)} />
        ) : <></>,
      }}
      sheet={{
        isPresented: showEditDesc,
        onChanged: (presented: boolean) => {
          if (!presented && !descSaving) {
            setShowEditDesc(false)
            setDescError(null)
          }
        },
        content: (
          <FormSheet
            navigationTitle="修改 Gist 描述"
            confirmTitle={descSaving ? "保存中…" : "保存"}
            confirmDisabled={descSaving}
            interactiveDismissDisabled={descSaving}
            error={descError}
            onCancel={() => { setShowEditDesc(false); setDescError(null) }}
            onConfirm={() => void handleSaveDescription()}
          >
            <Section
              header={<Text textCase={null}>{displayTitle}</Text>}
              footer={<Text>留空保存可清空 Gist 描述。</Text>}
            >
              <TextField
                title="输入 Gist 描述"
                value={descDraft}
                onChanged={setDescDraft}
                axis="vertical"
                lineLimit={{ min: 4, max: 14 }}
              />
            </Section>
          </FormSheet>
        ),
      }}
      navigationDestination={{
        isPresented: editingFile !== null,
        onChanged: (presented: boolean) => { if (!presented) setEditingFile(null) },
        content: editingFile ? (
          <GistFileEditorView
            key={`${gistId}:${editingFile.filename}:${isOwnGist}`}
            gistId={gistId}
            filename={editingFile.filename}
            initialContent={editingFile.content}
            readOnly={!isOwnGist}
            onClose={() => setEditingFile(null)}
            onSaved={(updated) => {
              setGist(updated)
              saveGistSnapshot(gistId, { gist: updated, starred })
              onUpdated?.(updated)
            }}
          />
        ) : <Text />,
      }}
      alert={{
        title: "永久删除此 Gist？",
        message: <Text>将不可逆地删除「{displayTitle}」及其全部文件。</Text>,
        isPresented: showDeleteAlert,
        onChanged: (presented: boolean) => { if (!presented) setShowDeleteAlert(false) },
        actions: (
          <>
            <Button title="取消" role="cancel" action={() => setShowDeleteAlert(false)} />
            <Button title="确认删除" role="destructive" action={() => void confirmDeleteGist()} />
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
          <Menu title="更多" systemImage="ellipsis.circle">
            <Button
              title={starred ? "取消星标" : "点星标"}
              systemImage={starred ? "star.slash" : "star"}
              action={() => void handleToggleStar()}
            />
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
            <Button
              title="复制 Gist 链接"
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
            <AvatarView url={gist?.owner?.avatarUrl} size={32} />
            <VStack alignment="leading" spacing={2}>
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                {gist?.owner?.login || "Gist"}
              </Text>
              <Text font={18} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                {displayTitle}
              </Text>
            </VStack>
            <Spacer />
            {gist ? (
              <MetaPill
                text={gist.public ? "公开" : "私密"}
                fgColor={gist.public ? COLOR_GREEN : COLOR_PURPLE}
                bgColor={gist.public ? BADGE_BG.green : BADGE_BG.purple}
              />
            ) : null}
          </HStack>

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
            <HStack alignment="center" spacing={3}>
              <Image systemName="doc.plaintext" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {gist?.files.length ?? 0} 个文件
              </Text>
            </HStack>
            {gist?.files[0]?.language ? (
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {gist.files[0].language}
              </Text>
            ) : null}
            <Spacer />
            {refreshing ? (
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>刷新中…</Text>
            ) : gist?.updatedAt ? (
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                更新于 {relativeTime(gist.updatedAt)}
              </Text>
            ) : null}
          </HStack>
        </VStack>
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
            return (
              <Button
                key={file.filename}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => {
                  if (file.truncated) {
                    showToast("文件过大已被 GitHub 截断，请复制 Raw 链接查看", "warning")
                    return
                  }
                  setEditingFile({ filename: file.filename, content: file.content ?? "" })
                }}
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button
                      title="Raw 链接"
                      tint="systemBlue"
                      action={async () => {
                        await Pasteboard.setString(file.rawUrl)
                        showToast("已复制 Raw 链接", "success")
                      }}
                    />,
                    ...(isOwnGist
                      ? [
                          <Button
                            title="重命名"
                            tint="systemOrange"
                            action={() => void handleRenameFile(file)}
                          />,
                        ]
                      : []),
                    ...(isOwnGist && gist.files.length > 1
                      ? [
                          <Button
                            title="删除"
                            tint="systemRed"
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

      {markdownPreviewFile ? (
        <Section
          header={
            <HStack alignment="center" spacing={6}>
              <Image systemName="doc.text" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={13} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} textCase={null}>
                {markdownPreviewFile.filename}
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
              content={markdownPreviewFile.content || ""}
              fullName={gist?.owner?.login ? `${gist.owner.login}/${gist.id}` : gistId}
              onImageTap={(url) => setPreviewImageUrl(url)}
            />
          </VStack>
        </Section>
      ) : null}
    </List>
  )
}
