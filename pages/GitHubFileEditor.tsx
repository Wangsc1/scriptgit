/**
 * pages/GitHubFileEditor.tsx - 远端代码在线编辑器（v2.0）
 *
 * 使用 CodeMirror 6（LocalCodeEditor，已适配 iOS 26 键盘底色与节流 IPC），
 * 支持编辑现有远端文件或新建远端文件，并直接填写提交消息提交到 GitHub 目标分支。
 */

import {
  Button,
  Text,
  TextField,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { createRepoTextFile, saveRepoTextFile } from "../api/githubApi"
import { GitHubFileSession, type RemoteTextFile } from "../services/githubFileSession"
import { LocalCodeEditor } from "../components/LocalCodeEditor"
import { createLocalCodeEditorController } from "../services/localCodeEditor"
import { BusyOverlay } from "../components/BusyOverlay"
import { COLOR_SECONDARY_LABEL } from "../constants/colors"

export function GitHubFileEditor({
  fullName,
  branch,
  file,
  isNew = false,
  onClose,
  onSaved,
}: {
  fullName: string
  branch: string
  file: RemoteTextFile
  isNew?: boolean
  onClose: () => void
  onSaved?: () => void
}) {
  const session = useMemo(() => new GitHubFileSession(file, branch), [])
  const [createdSha, setCreatedSha] = useState(file.sha || "")
  const editor = useMemo(() => {
    if (file.text === null) return { controller: null, error: "" }
    try {
      return {
        controller: createLocalCodeEditorController({
          content: file.text,
          ext: editorExtension(file.path),
          readOnly: !!session.readOnlyReason,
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
  const [commitMessage, setCommitMessage] = useState(
    isNew ? `feat: add ${file.path.split("/").pop() || file.path}` : `update ${file.path.split("/").pop() || file.path}`
  )
  const aliveRef = useRef(true)
  const closingRef = useRef(false)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      controller?.dispose()
    }
  }, [controller])

  async function handleClose() {
    if (busy || closingRef.current) return
    closingRef.current = true
    try {
      if (controller && !session.readOnlyReason) {
        const live = await controller.getContent()
        const dirty = isNew ? live.length > 0 : session.isDirty(live)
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
    if (!controller || busy || session.readOnlyReason) return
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
        setCreatedSha(sha)
        // 同步更新 session 基线，支持同一页继续编辑再次提交
        ;(session as any).sha = sha
        ;(session as any).baseText = text
        setStatus("已创建并提交到 GitHub")
      } else {
        await session.save(text, msg, (input) => saveRepoTextFile(fullName, input))
        if (!aliveRef.current) return
        setStatus("已提交到 GitHub")
      }
      onSaved?.()
    } catch (e: any) {
      if (aliveRef.current) setStatus("提交失败：" + String(e?.message || e) + "（草稿未清除）")
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  return (
    <VStack
      navigationBarBackButtonHidden={true}
      spacing={0}
      frame={{ maxWidth: Infinity, maxHeight: Infinity }}
      background={{ light: "white", dark: "#242424" }}
      foregroundStyle="label"
      ignoresSafeArea={{ regions: "all", edges: "bottom" }}
      toolbarBackground={{ style: { light: "white", dark: "#242424" }, bars: ["navigationBar"] }}
      toolbarBackgroundVisibility={{ visibility: "visible", bars: ["navigationBar"] }}
      navigationTitle={file.path.split("/").pop() || "远端文件"}
      navigationBarTitleDisplayMode="inline"
      overlay={busy ? { alignment: "center", content: <BusyOverlay title="正在提交到 GitHub…" /> } : undefined}
      toolbar={{
        topBarLeading: <Button title="返回" action={() => void handleClose()} disabled={busy} />,
        topBarTrailing: !session.readOnlyReason && controller ? (
          <Button
            title="提交"
            action={() => setShowCommitAlert(true)}
            disabled={busy}
          />
        ) : undefined,
      }}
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
      {controller ? (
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
