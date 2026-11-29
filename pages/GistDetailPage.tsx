/**
 * pages/GistDetailPage.tsx - 单个 Gist 详情与文件在线编辑页（v2.0）
 *
 * 支持查看 Gist 全部文件、使用 CodeMirror 在线编辑保存、新增/重命名/删除文件、
 * 修改描述、复制 Raw 链接与网页链接及删除 Gist。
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
  ScrollView,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
} from "scripting"
import { deleteGist, getGist, updateGist } from "../api/githubApi"
import type { GitHubGist, GitHubGistFile } from "../types/github"
import { DiffViewer } from "../components/DiffViewer"
import { FileChangeSwitcher } from "../components/FileChangeSwitcher"
import { LocalCodeEditor } from "../components/LocalCodeEditor"
import { createLocalCodeEditorController } from "../services/localCodeEditor"
import { BusyOverlay } from "../components/BusyOverlay"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { countDiffLines, diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { formatBytes, relativeTime } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const BADGE_BG = {
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  purple: { light: "rgba(175, 82, 222, 0.12)", dark: "rgba(191, 90, 242, 0.22)" },
} as const

function editorExt(name: string): "tsx" | "ts" | "js" | "jsx" | "txt" | "md" | "css" | "html" | "json" {
  const ext = name.split(".").pop()?.toLowerCase() || "txt"
  return (["tsx", "ts", "js", "jsx", "md", "css", "html", "json"].includes(ext) ? ext : "txt") as ReturnType<typeof editorExt>
}

function GistFileEditorView({
  gistId,
  filename,
  initialContent,
  onClose,
  onSaved,
}: {
  gistId: string
  filename: string
  initialContent: string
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
          readOnly: false,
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
  const [hasChanges, setHasChanges] = useState(false)
  const hasChangesRef = useRef(false)
  const everChangedRef = useRef(false)
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const diffRef = useRef<FileDiff | null>(null)
  const [diffRevision, setDiffRevision] = useState(0)
  const [diffBusy, setDiffBusy] = useState(false)
  const aliveRef = useRef(true)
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
      diffRef.current = nextDiff
      setDiff(nextDiff)
      if (!background) setDiffRevision((n) => n + 1)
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
        if (controller.content !== baselineRef.current) everChangedRef.current = true
        const showSwitcher = everChangedRef.current
        if (hasChangesRef.current !== showSwitcher) {
          hasChangesRef.current = showSwitcher
          setHasChanges(showSwitcher)
        }
        if (diffRef.current !== null) {
          diffRef.current = null
          setDiff(null)
        }
        if (statsTimerRef.current) clearTimeout(statsTimerRef.current)
        if (showSwitcher) {
          statsTimerRef.current = setTimeout(() => void computeDiff(true), 400)
        }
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
    if (busy) return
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
      diffRef.current = cleanDiff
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
      frame={{ maxWidth: Infinity, maxHeight: Infinity }}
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
        topBarTrailing: controller ? (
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
      {hasChanges && controller ? (
        <FileChangeSwitcher
          selection={selection}
          disabled={busy}
          stats={diff ? { added, deleted } : null}
          content={<LocalCodeEditor controller={controller} onBack={handleClose} />}
          changes={
            viewKind === 1 ? (
              <ScrollView
                frame={{ maxWidth: Infinity, maxHeight: Infinity }}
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
  onUpdated,
  onDeleted,
}: {
  gistId: string
  initialGist?: GitHubGist
  onUpdated?: (gist: GitHubGist) => void
  onDeleted?: (id: string) => void
}) {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [gist, setGist] = useState<GitHubGist | null>(initialGist ?? null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [editingFile, setEditingFile] = useState<{ filename: string; content: string } | null>(null)
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)
  const aliveRef = useRef(true)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const full = await getGist(gistId)
      if (!aliveRef.current) return
      setGist(full)
      onUpdated?.(full)
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => { aliveRef.current = false }
  }, [gistId])

  async function handleEditDescription() {
    if (!gist) return
    const next = await Dialog.prompt({
      title: "修改 Gist 描述",
      defaultValue: gist.description || "",
      confirmLabel: "保存",
      cancelLabel: "取消",
    })
    if (next == null) return
    setBusyMessage("正在保存描述…")
    try {
      const updated = await updateGist(gist.id, { description: next.trim() })
      if (!aliveRef.current) return
      setGist(updated)
      onUpdated?.(updated)
      showToast("描述已更新", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("更新失败：" + String(e?.message || e), "error")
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
    setBusyMessage("正在重命名…")
    try {
      const updated = await updateGist(gist.id, {
        files: { [file.filename]: { filename: clean, content: file.content } },
      })
      if (!aliveRef.current) return
      setGist(updated)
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
      onDeleted?.(gistId)
      dismiss()
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const title = gist?.files[0]?.filename || "Gist 详情"

  return (
    <List
      navigationTitle={title}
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
      navigationDestination={{
        isPresented: editingFile !== null,
        onChanged: (presented: boolean) => { if (!presented) setEditingFile(null) },
        content: editingFile ? (
          <GistFileEditorView
            key={`${gistId}:${editingFile.filename}`}
            gistId={gistId}
            filename={editingFile.filename}
            initialContent={editingFile.content}
            onClose={() => setEditingFile(null)}
            onSaved={(updated) => {
              setGist(updated)
              onUpdated?.(updated)
            }}
          />
        ) : <Text />,
      }}
      alert={{
        title: "永久删除此 Gist？",
        message: <Text>删除后不可恢复。</Text>,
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
        topBarTrailing: gist ? (
          <Menu title="更多" systemImage="ellipsis.circle">
            <Button title="新增文件" systemImage="doc.badge.plus" action={() => void handleAddFile()} />
            <Button title="修改描述" systemImage="pencil" action={() => void handleEditDescription()} />
            <Button
              title="复制 Gist 链接"
              systemImage="link"
              action={async () => {
                await Pasteboard.setString(gist.htmlUrl)
                showToast("已复制链接", "success")
              }}
            />
            <Button
              title="在浏览器打开"
              systemImage="safari"
              action={() => {
                if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(gist.htmlUrl)
                }
              }}
            />
            <Button
              title="删除 Gist"
              systemImage="trash"
              role="destructive"
              action={() => setShowDeleteAlert(true)}
            />
          </Menu>
        ) : undefined,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      {gist ? (
        <>
          <Section header={<Text>Gist 信息</Text>}>
            <HStack alignment="center" spacing={8}>
              <Text font={16} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                {gist.description || "无描述"}
              </Text>
              <Spacer />
              <ZStack
                alignment="center"
                background={<Capsule fill={gist.public ? BADGE_BG.green : BADGE_BG.purple} />}
                fixedSize
              >
                <Text
                  font={11}
                  fontWeight="semibold"
                  foregroundStyle={gist.public ? COLOR_GREEN : COLOR_PURPLE}
                  padding={{ horizontal: 8, vertical: 3 }}
                >
                  {gist.public ? "公开" : "私密"}
                </Text>
              </ZStack>
            </HStack>
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {gist.files.length} 个文件 · 更新于 {gist.updatedAt ? relativeTime(gist.updatedAt) : ""}
            </Text>
          </Section>

          <Section
            header={
              <HStack alignment="center">
                <Text>文件（{gist.files.length}）</Text>
                <Spacer />
                <Button title="新增" action={() => void handleAddFile()} />
              </HStack>
            }
          >
            {loading && gist.files.every((f) => f.content === undefined) ? (
              <HStack spacing={8}>
                <ProgressView />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载文件内容…</Text>
              </HStack>
            ) : (
              gist.files.map((file) => (
                <Button
                  key={file.filename}
                  buttonStyle="plain"
                  frame={{ maxWidth: Infinity, alignment: "leading" }}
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
                      <Button
                        title="重命名"
                        tint="systemOrange"
                        action={() => void handleRenameFile(file)}
                      />,
                      ...(gist.files.length > 1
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
                  <HStack alignment="center" spacing={10} padding={{ vertical: 2 }} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                    <Image systemName="doc.text" font={15} foregroundStyle={COLOR_ACCENT} />
                    <VStack alignment="leading" spacing={2}>
                      <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {file.filename}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {file.language || file.type} · {formatBytes(file.size)}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                  </HStack>
                </Button>
              ))
            )}
          </Section>
        </>
      ) : (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 Gist…</Text>
          </HStack>
        </Section>
      )}
    </List>
  )
}
