/**
 * pages/GitHubFileEditor.tsx - 远端代码在线编辑器（v2.60）
 *
 * - 使用 CodeMirror 6（LocalCodeEditor，已适配 iOS 26 键盘底色与节流 IPC）
 * - 顶栏快捷菜单：文件内查找/跳行、逐行 Blame 追溯、单文件提交历史、复制全文/路径/文件链接/Raw 链接、下载保存、浏览器打开
 * - 编辑后在底部展示原生「原内容 | 改动项 (-X +Y)」页签，随时查看行级 + 行内词级 Diff
 * - 支持直接提交到当前分支，或提交到新建分支并自动发起 Pull Request（受保护分支默认开启 PR 流程）
 */

import {
  Button,
  DragGesture,
  Image,
  Menu,
  ProgressView,
  ScrollView,
  Section,
  Text,
  Toggle,
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
} from "scripting"
import {
  commitRepoFileToNewBranchAndPr,
  createRepoTextFile,
  saveRepoTextFile,
} from "../api/githubApi"
import { GitHubFileSession, type RemoteTextFile } from "../services/githubFileSession"
import { hasToken } from "../services/authStore"
import { presentLocalFilePayload } from "../services/fileDownloader"
import { DiffViewer } from "../components/DiffViewer"
import { FileChangeSwitcher } from "../components/FileChangeSwitcher"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { useObservableField } from "../hooks/useObservableField"
import { LocalCodeEditor } from "../components/LocalCodeEditor"
import { createLocalCodeEditorController } from "../services/localCodeEditor"
import { BusyOverlay } from "../components/BusyOverlay"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { FileBlamePage } from "./FileBlamePage"
import { countDiffLines, diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { rawFileUrl, repoBlobUrl } from "../utils/rawFileUrl"
import { COLOR_ORANGE, COLOR_RED, COLOR_SECONDARY_LABEL } from "../constants/colors"

function buildDefaultPatchBranch(filePath: string): string {
  const stem = (filePath.split("/").pop() || "file")
    .replace(/\.[^.]+$/, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20) || "patch"
  const suffix = String(Date.now()).slice(-4)
  return `patch-${stem}-${suffix}`
}

function CommitFileSheet({
  fullName,
  branch,
  filePath,
  isNew,
  isProtectedBranch,
  initialMessage,
  initialCommitToPr,
  initialNewBranch,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  fullName: string
  branch: string
  filePath: string
  isNew: boolean
  isProtectedBranch: boolean
  initialMessage: string
  initialCommitToPr: boolean
  initialNewBranch: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (payload: {
    message: string
    commitToPr: boolean
    newBranch: string
    prTitle: string
  }) => void
}) {
  const msgField = useObservableField(initialMessage)
  const branchField = useObservableField(initialNewBranch)
  const prTitleField = useObservableField("")
  const [commitToPr, setCommitToPr] = useState(initialCommitToPr)

  return (
    <FormSheet
      navigationTitle={isNew ? "新建并提交" : "提交更改"}
      confirmTitle={busy ? "提交中…" : commitToPr ? "建分支并提 PR" : "提交"}
      confirmDisabled={
        busy ||
        !msgField.hasValidText ||
        (commitToPr && !branchField.hasValidText)
      }
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm({
          message: msgField.getValue().trim(),
          commitToPr,
          newBranch: branchField.getValue().trim(),
          prTitle: prTitleField.getValue().trim(),
        })
      }
    >
      <Section
        header={<Text textCase={null}>{fullName} · {branch}</Text>}
        footer={<Text>{filePath}</Text>}
      >
        <FormRow
          label="提交消息"
          observable={msgField.obs}
          prompt="简要说明改动内容（必填）"
          multiline
        />
      </Section>
      <Section
        header={<Text>提交方式</Text>}
        footer={
          isProtectedBranch ? (
            <Text foregroundStyle={COLOR_ORANGE}>
              分支「{branch}」已开启保护规则，建议提交到新分支并发起 Pull Request。
            </Text>
          ) : (
            <Text>也可切到新分支并发起 Pull Request，便于代码审查与合并。</Text>
          )
        }
      >
        <Toggle
          title="提交到新分支并发起 PR"
          value={commitToPr}
          onChanged={(v) => {
            setCommitToPr(v)
            if (v && !branchField.getValue().trim()) {
              branchField.setValue(buildDefaultPatchBranch(filePath))
            }
          }}
        />
        {commitToPr ? (
          <>
            <FormRow
              label="新分支名"
              observable={branchField.obs}
              prompt="例如 patch-readme-1234"
            />
            <FormRow
              label="PR 标题"
              observable={prTitleField.obs}
              prompt="留空默认使用提交消息"
            />
          </>
        ) : null}
      </Section>
    </FormSheet>
  )
}

export function GitHubFileEditor({
  fullName,
  branch,
  file,
  isNew = false,
  readOnly = false,
  isProtectedBranch = false,
  isTagRef = false,
  onClose,
  onSaved,
  onPullRequestCreated,
}: {
  fullName: string
  branch: string
  file: RemoteTextFile
  isNew?: boolean
  readOnly?: boolean
  isProtectedBranch?: boolean
  isTagRef?: boolean
  onClose: () => void
  onSaved?: () => void
  onPullRequestCreated?: (prNumber: number) => void
}) {
  const session = useMemo(() => new GitHubFileSession(file, branch), [])
  const effectiveReadOnly = readOnly || isTagRef || !!session.readOnlyReason
  const baselineTextRef = useRef<string>(file.text ?? "")
  const createdSha = session.currentSha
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

  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [busy, setBusy] = useState(false)
  const [busyLabel, setBusyLabel] = useState("正在提交到 GitHub…")
  const [status, setStatus] = useState("")
  const [showCommitSheet, setShowCommitSheet] = useState(false)
  const [commitError, setCommitError] = useState<string | null>(null)
  const [subPage, setSubPage] = useState<"history" | "blame" | null>(null)
  const [commitSheetSeq, setCommitSheetSeq] = useState(0)
  const prCommittedTextRef = useRef<string | null>(null)

  // 文件内查找关键词状态
  const [lastFindQuery, setLastFindQuery] = useState("")
  const findOffsetRef = useRef(0)

  // 底部「原内容 / 改动项 (-X +Y)」切换器状态（始终稳定挂载，绝不因首次输入卸载重建 WebView 导致键盘收回）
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
    if (!controller || session.readOnlyReason) return
    if (!background && selection.value !== 1) return
    if (!background) setDiffBusy(true)
    try {
      const draft = background ? controller.content : await controller.getContent()
      if (!aliveRef.current) return
      if (!background && selection.value !== 1) return
      const nextDiff = diffTextsToFileDiff(
        file.path,
        baselineTextRef.current,
        draft,
        isNew && !session.currentSha && prCommittedTextRef.current === null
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
        if (statsTimerRef.current) clearTimeout(statsTimerRef.current)
        const changed = controller.content !== baselineTextRef.current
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

  function blurEditor() {
    void controller?.webController
      .evaluateJavaScript("if (document.activeElement && document.activeElement.blur) document.activeElement.blur()")
      .catch(() => {})
  }

  async function handleClose() {
    if (busy || closingRef.current) return
    closingRef.current = true
    try {
      if (controller && !effectiveReadOnly) {
        const live = await controller.getContent()
        const dirty =
          prCommittedTextRef.current !== null
            ? live !== prCommittedTextRef.current
            : isNew && !createdSha
              ? live.length > 0
              : session.isDirty(live)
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

  async function handleCommit(payload: {
    message: string
    commitToPr: boolean
    newBranch: string
    prTitle: string
  }) {
    if (!controller || busy || effectiveReadOnly) return
    const msg = payload.message.trim()
    if (!msg) {
      setCommitError("提交消息不能为空")
      return
    }
    if (payload.commitToPr) {
      const targetBranch = payload.newBranch.trim()
      if (!targetBranch || targetBranch === branch) {
        setCommitError("请输入与当前分支不同的新分支名称")
        return
      }
    }
    setCommitError(null)
    setBusyLabel(payload.commitToPr ? "正在创建分支并发起 PR…" : "正在提交到 GitHub…")
    setBusy(true)
    setStatus("")
    try {
      const text = await controller.getContent()
      if (payload.commitToPr) {
        const res = await commitRepoFileToNewBranchAndPr(fullName, {
          baseBranch: branch,
          newBranch: payload.newBranch.trim(),
          path: file.path,
          sha: session.currentSha || undefined,
          isNew: isNew && !createdSha,
          text,
          commitMessage: msg,
          prTitle: payload.prTitle.trim() || msg,
        })
        if (!aliveRef.current) return
        baselineTextRef.current = text
        setModified(controller.content !== text)
        prCommittedTextRef.current = text
        setShowCommitSheet(false)
        setStatus(`已提交到分支 ${res.branchName} 并发起 PR #${res.pullRequest.number}`)
        showToast(`已创建 PR #${res.pullRequest.number}`, "success")
        const cleanDiff = diffTextsToFileDiff(file.path, text, text, false)
        setDiffStats(null)
        setDiff(cleanDiff)
        setDiffRevision((n) => n + 1)
        onSaved?.()
        onPullRequestCreated?.(res.pullRequest.number)
      } else if (isNew && !createdSha) {
        const sha = await createRepoTextFile(fullName, {
          path: file.path,
          branch,
          text,
          message: msg,
        })
        if (!aliveRef.current) return
        session.markSaved(sha, text)
        baselineTextRef.current = text
        setModified(controller.content !== text)
        prCommittedTextRef.current = null
        setShowCommitSheet(false)
        setStatus("已创建并提交到 GitHub")
        showToast("已创建并提交", "success")
        const cleanDiff = diffTextsToFileDiff(file.path, text, text, false)
        setDiffStats(null)
        setDiff(cleanDiff)
        setDiffRevision((n) => n + 1)
        onSaved?.()
      } else {
        await session.save(text, msg, (input) => saveRepoTextFile(fullName, input))
        if (!aliveRef.current) return
        baselineTextRef.current = text
        setModified(controller.content !== text)
        prCommittedTextRef.current = null
        setShowCommitSheet(false)
        setStatus("已提交到 GitHub")
        showToast("已提交到 GitHub", "success")
        const cleanDiff = diffTextsToFileDiff(file.path, text, text, false)
        setDiffStats(null)
        setDiff(cleanDiff)
        setDiffRevision((n) => n + 1)
        onSaved?.()
      }
    } catch (e: any) {
      if (aliveRef.current) {
        const errText = String(e?.message || e)
        setCommitError(errText)
        setStatus("提交失败：" + errText + "（草稿未清除）")
      }
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  async function handleCopyAllCode() {
    try {
      const text = controller ? await controller.getContent() : (file.text ?? "")
      await Pasteboard.setString(text)
      showToast("已复制全部代码", "success")
    } catch (e: any) {
      showToast("复制失败：" + String(e?.message || e), "error")
    }
  }

  async function handleDownloadCurrentFile() {
    if (busy) return
    setBusyLabel("正在准备保存文件…")
    setBusy(true)
    try {
      const text = controller ? await controller.getContent() : (file.text ?? "")
      const filename = file.path.split("/").pop() || "file.txt"
      await presentLocalFilePayload(filename, { text })
    } catch (e: any) {
      if (aliveRef.current) showToast("保存失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  async function handleFindOrJumpLine() {
    if (!controller) return
    blurEditor()
    const input = await Dialog.prompt({
      title: "查找关键词或跳转行号",
      message: "输入纯数字（如 120）直接跳到该行；输入任意关键词将在文件内高亮定位。",
      defaultValue: lastFindQuery,
      placeholder: "行号或关键词",
      confirmLabel: "定位",
      cancelLabel: "取消",
    })
    const clean = (input || "").trim()
    if (!clean) return
    if (/^:?\d+$/.test(clean)) {
      const targetLine = Number(clean.replace(/^:/, ""))
      const res = await controller.jumpToLine(targetLine)
      if (!aliveRef.current) return
      if (res) {
        showToast(`已定位到第 ${res.line} / ${res.totalLines} 行`, "success")
      } else {
        showToast("编辑器尚未就绪，请稍后再试", "warning")
      }
      return
    }
    const isSame = clean.toLowerCase() === lastFindQuery.toLowerCase()
    const startFrom = isSame ? findOffsetRef.current : 0
    const res = await controller.findText(clean, startFrom)
    if (!aliveRef.current) return
    if (!res) {
      showToast("编辑器尚未就绪，请稍后再试", "warning")
      return
    }
    setLastFindQuery(clean)
    if (!res.found) {
      findOffsetRef.current = 0
      showToast(`未找到「${clean}」`, "warning")
      return
    }
    findOffsetRef.current = res.nextFrom
    showToast(`第 ${res.matchIndex}/${res.totalMatches} 处（第 ${res.line} 行）`, "success")
  }

  async function handleFindNext() {
    if (!controller || !lastFindQuery) return
    const res = await controller.findText(lastFindQuery, findOffsetRef.current)
    if (!aliveRef.current || !res) return
    if (!res.found) {
      showToast(`未找到「${lastFindQuery}」`, "warning")
      return
    }
    findOffsetRef.current = res.nextFrom
    showToast(`第 ${res.matchIndex}/${res.totalMatches} 处（第 ${res.line} 行）`, "success")
  }

  const { added, deleted } = useMemo(() => countDiffLines(diff), [diff])
  const readOnlyBanner = isTagRef
    ? `当前正在浏览 Tag「${branch}」的只读快照，无法直接提交修改`
    : session.readOnlyReason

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
      navigationTitle={file.path.split("/").pop() || "远端文件"}
      navigationBarTitleDisplayMode="inline"
      overlay={busy ? { alignment: "center", content: <BusyOverlay title={busyLabel} /> } : undefined}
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
        isPresented: subPage !== null,
        onChanged: (presented: boolean) => { if (!presented) setSubPage(null) },
        content:
          subPage === "blame" ? (
            <FileBlamePage
              key={`blame-${fullName}-${branch}-${file.path}-${createdSha || file.sha}`}
              fullName={fullName}
              refName={branch}
              filePath={file.path}
              fileText={baselineTextRef.current}
            />
          ) : subPage === "history" ? (
            <RemoteCommitsPage
              key={`hist-${fullName}-${branch}-${file.path}`}
              fullName={fullName}
              branch={branch}
              filePath={file.path}
            />
          ) : (
            <Text />
          ),
      }}
      sheet={{
        isPresented: showCommitSheet,
        onChanged: (presented: boolean) => {
          if (!presented && !busy) {
            setShowCommitSheet(false)
            setCommitError(null)
          }
        },
        content: (
          <CommitFileSheet
            key={`commit-sheet-${commitSheetSeq}`}
            fullName={fullName}
            branch={branch}
            filePath={file.path}
            isNew={Boolean(isNew && !createdSha)}
            isProtectedBranch={Boolean(isProtectedBranch)}
            initialMessage={
              isNew && !createdSha
                ? `feat: add ${file.path.split("/").pop() || file.path}`
                : `update ${file.path.split("/").pop() || file.path}`
            }
            initialCommitToPr={Boolean(isProtectedBranch)}
            initialNewBranch={buildDefaultPatchBranch(file.path)}
            busy={busy}
            error={commitError}
            onCancel={() => {
              setShowCommitSheet(false)
              setCommitError(null)
            }}
            onConfirm={(payload) => void handleCommit(payload)}
          />
        ),
      }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button title="返回" action={() => void handleClose()} disabled={busy} />
          </ToolbarItem>
          <ToolbarItem placement="topBarTrailing">
            <Menu
              label={<Image systemName="ellipsis" font={16} />}
              disabled={busy}
            >
              {controller ? (
                <Button
                  title="查找 / 跳转行号"
                  systemImage="magnifyingglass"
                  action={() => void handleFindOrJumpLine()}
                />
              ) : null}
              {controller && lastFindQuery ? (
                <Button
                  title={`查找下一个「${lastFindQuery.slice(0, 12)}」`}
                  systemImage="arrow.down.circle"
                  action={() => void handleFindNext()}
                />
              ) : null}
              {!(isNew && !createdSha) ? (
                <Button
                  title="单文件提交历史"
                  systemImage="clock.arrow.circlepath"
                  action={() => {
                    blurEditor()
                    setSubPage("history")
                  }}
                />
              ) : null}
              {!(isNew && !createdSha) && hasToken() ? (
                <Button
                  title="逐行 Blame 追溯"
                  systemImage="person.text.rectangle"
                  action={() => {
                    blurEditor()
                    setSubPage("blame")
                  }}
                />
              ) : null}
              <Button
                title="复制全部代码"
                systemImage="doc.on.doc"
                action={() => void handleCopyAllCode()}
              />
              <Button
                title="复制相对路径"
                systemImage="folder"
                action={async () => {
                  await Pasteboard.setString(file.path)
                  showToast("已复制文件路径", "success")
                }}
              />
              {!(isNew && !createdSha) ? (
                <Button
                  title="复制文件链接"
                  systemImage="link"
                  action={async () => {
                    try {
                      await Pasteboard.setString(repoBlobUrl(fullName, branch, file.path))
                      showToast("已复制文件链接", "success")
                    } catch (e: any) {
                      showToast(String(e?.message || e), "error")
                    }
                  }}
                />
              ) : null}
              {!(isNew && !createdSha) && !isTagRef ? (
                <Button
                  title="复制 Raw 链接"
                  systemImage="link.badge.plus"
                  action={async () => {
                    try {
                      await Pasteboard.setString(rawFileUrl(fullName, branch, file.path))
                      showToast("已复制 Raw 链接", "success")
                    } catch (e: any) {
                      showToast(String(e?.message || e), "error")
                    }
                  }}
                />
              ) : null}
              <Button
                title="下载保存文件"
                systemImage="arrow.down.circle"
                action={() => void handleDownloadCurrentFile()}
              />
              {!(isNew && !createdSha) ? (
                <Button
                  title="在浏览器中打开"
                  systemImage="safari"
                  action={() => {
                    try {
                      const url = repoBlobUrl(fullName, branch, file.path)
                      if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                        void Safari.openURL(url)
                      }
                    } catch (e: any) {
                      showToast(String(e?.message || e), "error")
                    }
                  }}
                />
              ) : null}
            </Menu>
          </ToolbarItem>
          {!effectiveReadOnly && controller ? (
            <ToolbarItem placement="topBarTrailing">
              <Button
                title="提交"
                action={() => {
                  blurEditor()
                  setCommitError(null)
                  setCommitSheetSeq((s) => s + 1)
                  setShowCommitSheet(true)
                }}
                disabled={busy}
              />
            </ToolbarItem>
          ) : null}
        </Toolbar>
      }
    >
      {readOnlyBanner ? (
        <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 12, vertical: 6 }}>
          {readOnlyBanner}
        </Text>
      ) : null}
      {editor.error ? (
        <Text font="caption" foregroundStyle={COLOR_RED} padding={{ horizontal: 12, vertical: 6 }}>
          {editor.error}
        </Text>
      ) : null}
      {status ? (
        <Text
          font="caption"
          foregroundStyle={status.startsWith("已") ? "secondaryLabel" : "label"}
          padding={{ horizontal: 12, vertical: 6 }}
        >
          {status}
        </Text>
      ) : null}
      {controller !== null && !effectiveReadOnly ? (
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
          {readOnlyBanner || editor.error || "无法预览此文件"}
        </Text>
      )}
    </VStack>
  )
}

function editorExtension(path: string): "tsx" | "ts" | "js" | "jsx" | "txt" | "md" | "css" | "html" | "json" {
  const ext = path.split(".").pop()?.toLowerCase() || "txt"
  return (["tsx", "ts", "js", "jsx", "md", "css", "html", "json"].includes(ext) ? ext : "txt") as ReturnType<typeof editorExtension>
}
