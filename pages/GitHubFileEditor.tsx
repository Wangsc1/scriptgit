/**
 * pages/GitHubFileEditor.tsx - 远端代码在线编辑器（v2.9）
 *
 * - 使用 CodeMirror 6（LocalCodeEditor，已适配 iOS 26 键盘底色与节流 IPC）
 * - 编辑后自动在底部展示原生「原内容 | 改动项 (-X +Y)」页签，随时切过去查看行级 + 行内词级 Diff
 * - 支持直接填写提交消息提交到 GitHub 目标分支（提交后同步更新基线，可继续编辑）
 */

import {
  Button,
  DragGesture,
  ProgressView,
  ScrollView,
  Text,
  TextField,
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
} from "scripting"
import { createRepoTextFile, saveRepoTextFile } from "../api/githubApi"
import { GitHubFileSession, type RemoteTextFile } from "../services/githubFileSession"
import { DiffViewer } from "../components/DiffViewer"
import { FileChangeSwitcher } from "../components/FileChangeSwitcher"
import { LocalCodeEditor } from "../components/LocalCodeEditor"
import { createLocalCodeEditorController } from "../services/localCodeEditor"
import { BusyOverlay } from "../components/BusyOverlay"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { countDiffLines, diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { COLOR_SECONDARY_LABEL } from "../constants/colors"

export function GitHubFileEditor({
  fullName,
  branch,
  file,
  isNew = false,
  readOnly = false,
  onClose,
  onSaved,
}: {
  fullName: string
  branch: string
  file: RemoteTextFile
  isNew?: boolean
  readOnly?: boolean
  onClose: () => void
  onSaved?: () => void
}) {
  const session = useMemo(() => new GitHubFileSession(file, branch), [])
  const effectiveReadOnly = readOnly || !!session.readOnlyReason
  const baselineTextRef = useRef<string>(file.text ?? "")
  const [createdSha, setCreatedSha] = useState(file.sha || "")
  const editor = useMemo(() => {
    if (file.text === null) return { controller: null, error: "" }
    try {
      return {
        controller: createLocalCodeEditorController({
          content: file.text,
          ext: editorExtension(file.path),
          readOnly: effectiveReadOnly,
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
  const [showCommitAlert, setShowCommitAlert] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [commitMessage, setCommitMessage] = useState(
    isNew ? `feat: add ${file.path.split("/").pop() || file.path}` : `update ${file.path.split("/").pop() || file.path}`
  )

  // 底部「原内容 / 改动项 (-X +Y)」切换器状态（始终稳定挂载，绝不因首次输入卸载重建 WebView 导致键盘收回）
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
    if (!controller || session.readOnlyReason) return
    if (!background && selection.value !== 1) return
    if (!background) setDiffBusy(true)
    try {
      // 后台计数使用桥接草稿，不打断中文输入法候选；切到改动项时同步读取最新文档
      const draft = background ? controller.content : await controller.getContent()
      if (!aliveRef.current) return
      if (!background && selection.value !== 1) return
      const nextDiff = diffTextsToFileDiff(
        file.path,
        isNew && !createdSha ? "" : baselineTextRef.current,
        draft,
        isNew && !createdSha
      )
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

    if (controller && !effectiveReadOnly) {
      controller.onContentChanged = () => {
        if (!aliveRef.current) return
        // 打字过程中绝不立刻 setState 清空 diff，避免每次敲字重绘 TabView 导致键盘收回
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
      if (controller && !effectiveReadOnly) {
        const live = await controller.getContent()
        const dirty = isNew && !createdSha ? live.length > 0 : session.isDirty(live)
        if (dirty) {
          const discard = await Dialog.confirm({
            title: "放弃未提交的修改？",
            message: "尚未提交到 GitHub 的修改将丢失。",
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

  async function handleCommit() {
    if (!controller || busy || effectiveReadOnly) return
    const msg = commitMessage.trim()
    if (!msg) return
    setShowCommitAlert(false)
    setBusy(true)
    setStatus("")
    try {
      const text = await controller.getContent()
      if (isNew && !createdSha) {
        const sha = await createRepoTextFile(fullName, {
          path: file.path,
          branch,
          text,
          message: msg,
        })
        if (!aliveRef.current) return
        session.markSaved(sha, text)
        setCreatedSha(sha)
        baselineTextRef.current = text
        setStatus("已创建并提交到 GitHub")
      } else {
        await session.save(text, msg, (input) => saveRepoTextFile(fullName, input))
        if (!aliveRef.current) return
        baselineTextRef.current = text
        setStatus("已提交到 GitHub")
      }
      // 提交成功后刷新改动统计归零
      const cleanDiff = diffTextsToFileDiff(file.path, baselineTextRef.current, text, false)
      setDiffStats(null)
      setDiff(cleanDiff)
      setDiffRevision((n) => n + 1)
      onSaved?.()
    } catch (e: any) {
      if (aliveRef.current) setStatus("提交失败：" + String(e?.message || e) + "（草稿未清除）")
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
      navigationTitle={file.path.split("/").pop() || "远端文件"}
      navigationBarTitleDisplayMode="inline"
      overlay={busy ? { alignment: "center", content: <BusyOverlay title="正在提交到 GitHub…" /> } : undefined}
      navigationDestination={{
        isPresented: showHistory,
        onChanged: (presented: boolean) => { if (!presented) setShowHistory(false) },
        content: (
          <RemoteCommitsPage
            fullName={fullName}
            branch={branch}
            filePath={file.path}
          />
        ),
      }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button title="返回" action={() => void handleClose()} disabled={busy} />
          </ToolbarItem>
          {!isNew ? (
            <ToolbarItem placement="topBarTrailing">
              <Button
                title="历史"
                systemImage="clock.arrow.circlepath"
                action={() => {
                  void controller?.webController
                    .evaluateJavaScript("if (document.activeElement && document.activeElement.blur) document.activeElement.blur()")
                    .catch(() => {})
                  setShowHistory(true)
                }}
                disabled={busy}
              />
            </ToolbarItem>
          ) : null}
          {!effectiveReadOnly && controller ? (
            <ToolbarItem placement="topBarTrailing">
              <Button
                title="提交"
                action={() => setShowCommitAlert(true)}
                disabled={busy}
              />
            </ToolbarItem>
          ) : null}
        </Toolbar>
      }
      alert={{
        title: isNew && !createdSha ? "新建并提交到 GitHub" : "提交更改到 GitHub",
        message: <Text>{fullName} · {branch} · {file.path}</Text>,
        isPresented: showCommitAlert,
        onChanged: (presented: boolean) => { if (!presented) setShowCommitAlert(false) },
        actions: (
          <>
            <TextField title="提交消息（必填）" value={commitMessage} onChanged={setCommitMessage} />
            <Button title="取消" role="cancel" action={() => setShowCommitAlert(false)} />
            <Button title="提交" disabled={!commitMessage.trim()} action={() => void handleCommit()} />
          </>
        ),
      }}
    >
      {session.readOnlyReason ? (
        <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 12, vertical: 6 }}>
          {session.readOnlyReason}
        </Text>
      ) : null}
      {editor.error ? (
        <Text font="caption" foregroundStyle="red" padding={{ horizontal: 12, vertical: 6 }}>
          {editor.error}
        </Text>
      ) : null}
      {status ? (
        <Text
          font="caption"
          foregroundStyle={status.startsWith("已") ? "systemGreen" : "systemRed"}
          padding={{ horizontal: 12, vertical: 6 }}
        >
          {status}
        </Text>
      ) : null}
      {controller !== null && !effectiveReadOnly ? (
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
                          {controller.content !== baselineTextRef.current
                            ? "仅换行或文件格式发生变化，无行级增删。"
                            : "当前内容与远端一致，暂无未提交改动。"}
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
      ) : (
        <Text foregroundStyle={COLOR_SECONDARY_LABEL} padding={16}>
          {session.readOnlyReason || editor.error || "无法预览此文件"}
        </Text>
      )}
    </VStack>
  )
}

function editorExtension(path: string): "tsx" | "ts" | "js" | "jsx" | "txt" | "md" | "css" | "html" | "json" {
  const ext = path.split(".").pop()?.toLowerCase() || "txt"
  return (["tsx", "ts", "js", "jsx", "md", "css", "html", "json"].includes(ext) ? ext : "txt") as ReturnType<typeof editorExtension>
}
