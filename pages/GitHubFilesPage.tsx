/**
 * pages/GitHubFilesPage.tsx - 远端代码文件树浏览与管理（v2.2）
 *
 * - 点击文件夹在当前页面原地折叠/展开（懒加载并缓存各目录内容），不跳转新页面
 * - 支持分支切换、图片全屏预览、文本文件 CodeMirror 在线编辑提交、
 *   新建文件、上传本地文件/照片、重命名与删除文件、复制 Raw 链接
 */

import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  deleteRepoFile,
  listRepoBranches,
  listRepoContents,
  loadRepoImageDataUrl,
  loadRepoTextFile,
  renameRepoFile,
  uploadRepoBinaryFile,
  type GitHubContentEntry,
} from "../api/githubApi"
import type { RemoteTextFile } from "../services/githubFileSession"
import { BusyOverlay } from "../components/BusyOverlay"
import { ImageViewer } from "../components/ImageViewer"
import { StandardFolderRow, treeRowIndent } from "../components/StandardFolderRow"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { rawFileUrl } from "../utils/rawFileUrl"
import { formatBytes, formatISODate } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|hei[cf]|tiff?|avif)$/i

export type InlineTreeRow =
  | { kind: "entry"; entry: GitHubContentEntry; depth: number }
  | { kind: "loading"; dirPath: string; depth: number }
  | { kind: "error"; dirPath: string; message: string; depth: number }
  | { kind: "empty"; dirPath: string; depth: number }

export function parentDirOf(filePath: string): string {
  const idx = filePath.lastIndexOf("/")
  return idx > 0 ? filePath.slice(0, idx) : ""
}

export function buildVisibleRemoteTreeRows(
  dirCache: Record<string, GitHubContentEntry[]>,
  expanded: Set<string>,
  loadingDirs: Set<string>,
  errorDirs: Record<string, string>
): InlineTreeRow[] {
  const rows: InlineTreeRow[] = []
  function visit(dirPath: string, depth: number) {
    const items = dirCache[dirPath] || []
    for (const entry of items) {
      rows.push({ kind: "entry", entry, depth })
      if (entry.type === "dir" && expanded.has(entry.path)) {
        const children = dirCache[entry.path]
        if (children !== undefined) {
          if (children.length === 0) {
            rows.push({ kind: "empty", dirPath: entry.path, depth: depth + 1 })
          } else {
            visit(entry.path, depth + 1)
          }
        } else if (loadingDirs.has(entry.path)) {
          rows.push({ kind: "loading", dirPath: entry.path, depth: depth + 1 })
        } else if (errorDirs[entry.path]) {
          rows.push({
            kind: "error",
            dirPath: entry.path,
            message: errorDirs[entry.path],
            depth: depth + 1,
          })
        }
      }
    }
  }
  visit("", 0)
  return rows
}

export function GitHubFilesPage({
  fullName,
  initialBranch = "",
}: {
  fullName: string
  initialBranch?: string
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [branches, setBranches] = useState<string[]>([])
  const [branch, setBranch] = useState(initialBranch)
  const [dirCache, setDirCache] = useState<Record<string, GitHubContentEntry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set())
  const [errorDirs, setErrorDirs] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ file: RemoteTextFile; isNew: boolean } | null>(null)
  const [previewImage, setPreviewImage] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const branchSeqRef = useRef(0)
  const branchRef = useRef(branch)
  branchRef.current = branch
  const dirCacheRef = useRef(dirCache)
  dirCacheRef.current = dirCache
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded

  useEffect(() => {
    aliveRef.current = true
    void initLoad()
    return () => {
      aliveRef.current = false
      branchSeqRef.current++
    }
  }, [fullName])

  async function initLoad() {
    const seq = ++branchSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const names = await listRepoBranches(fullName)
      if (!aliveRef.current || seq !== branchSeqRef.current) return
      setBranches(names)
      if (names.length === 0) {
        setBranch("")
        setDirCache({})
        setExpanded(new Set())
        setError("仓库暂无分支或尚未初始化文件。")
        return
      }
      const targetBranch = initialBranch && names.includes(initialBranch) ? initialBranch : names[0]
      setBranch(targetBranch)
      const list = await listRepoContents(fullName, targetBranch, "")
      if (!aliveRef.current || seq !== branchSeqRef.current) return
      setDirCache({ "": list })
      setExpanded(new Set())
      setLoadingDirs(new Set())
      setErrorDirs({})
    } catch (e: any) {
      if (aliveRef.current && seq === branchSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === branchSeqRef.current) setLoading(false)
    }
  }

  async function switchBranch(nextBranch: string) {
    if (!nextBranch) return
    const seq = ++branchSeqRef.current
    setBranch(nextBranch)
    setLoading(true)
    setError(null)
    setExpanded(new Set())
    setLoadingDirs(new Set())
    setErrorDirs({})
    try {
      const list = await listRepoContents(fullName, nextBranch, "")
      if (!aliveRef.current || seq !== branchSeqRef.current) return
      setDirCache({ "": list })
    } catch (e: any) {
      if (aliveRef.current && seq === branchSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === branchSeqRef.current) setLoading(false)
    }
  }

  async function fetchDir(dirPath: string, targetBranch = branchRef.current) {
    if (!targetBranch) return
    const seq = branchSeqRef.current
    setLoadingDirs((prev) => {
      const next = new Set(prev)
      next.add(dirPath)
      return next
    })
    setErrorDirs((prev) => {
      if (!(dirPath in prev)) return prev
      const next = { ...prev }
      delete next[dirPath]
      return next
    })
    try {
      const list = await listRepoContents(fullName, targetBranch, dirPath)
      if (!aliveRef.current || seq !== branchSeqRef.current) return
      setDirCache((prev) => ({ ...prev, [dirPath]: list }))
    } catch (e: any) {
      if (!aliveRef.current || seq !== branchSeqRef.current) return
      const msg = String(e?.message || e)
      if (dirPath === "") setError(msg)
      else setErrorDirs((prev) => ({ ...prev, [dirPath]: msg }))
    } finally {
      if (aliveRef.current && seq === branchSeqRef.current) {
        setLoadingDirs((prev) => {
          if (!prev.has(dirPath)) return prev
          const next = new Set(prev)
          next.delete(dirPath)
          return next
        })
      }
    }
  }

  async function refreshCurrentTree() {
    const activeBranch = branchRef.current
    if (!activeBranch) {
      await initLoad()
      return
    }
    const seq = branchSeqRef.current
    setError(null)
    const dirsToRefresh = ["", ...Array.from(expandedRef.current)]
    const results = await Promise.allSettled(
      dirsToRefresh.map(async (d) => ({ dir: d, items: await listRepoContents(fullName, activeBranch, d) }))
    )
    if (!aliveRef.current || seq !== branchSeqRef.current) return
    const nextCache: Record<string, GitHubContentEntry[]> = {}
    let rootErr: string | null = null
    for (const r of results) {
      if (r.status === "fulfilled") {
        nextCache[r.value.dir] = r.value.items
      } else if (!rootErr) {
        rootErr = String(r.reason?.message || r.reason)
      }
    }
    if (nextCache[""]) {
      setDirCache(nextCache)
      setErrorDirs({})
    } else if (rootErr) {
      setError(rootErr)
    }
  }

  function handleToggleFolder(dirPath: string) {
    const isOpen = expandedRef.current.has(dirPath)
    if (isOpen) {
      setExpanded((prev) => {
        const next = new Set(prev)
        next.delete(dirPath)
        return next
      })
      return
    }
    setExpanded((prev) => {
      const next = new Set(prev)
      next.add(dirPath)
      return next
    })
    if (dirCacheRef.current[dirPath] === undefined) {
      void fetchDir(dirPath)
    }
  }

  async function handleTapFile(entry: GitHubContentEntry) {
    if (IMAGE_EXT_RE.test(entry.path)) {
      setBusyMessage(`正在加载图片 ${entry.name}…`)
      try {
        const dataUrl = await loadRepoImageDataUrl(fullName, branch, entry.path)
        if (aliveRef.current) setPreviewImage(dataUrl)
      } catch (e: any) {
        if (aliveRef.current) showToast("加载图片失败：" + String(e?.message || e), "error")
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
      return
    }
    setBusyMessage(`正在读取 ${entry.name}…`)
    try {
      const loaded = await loadRepoTextFile(fullName, branch, entry.path)
      if (aliveRef.current) setEditing({ file: loaded, isNew: false })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleCreateNewFile(baseDir = "") {
    if (!branch) return
    const name = await Dialog.prompt({
      title: "新建远端文件",
      message: baseDir ? `将创建在 ${baseDir}/ 目录下` : "可输入文件名或含子目录的路径（如 docs/note.md）",
      placeholder: "example.md",
      confirmLabel: "下一步",
      cancelLabel: "取消",
    })
    const clean = (name || "").trim().replace(/^\/+|\/+$/g, "")
    if (!clean) return
    const targetPath = baseDir ? `${baseDir}/${clean}` : clean
    setEditing({
      file: { path: targetPath, sha: "", text: "" },
      isNew: true,
    })
  }

  async function handleUploadFile(fromPhotos: boolean, baseDir = "") {
    if (!branch) return
    try {
      let base64 = ""
      let filename = ""
      if (fromPhotos) {
        const picked = await Photos.pickPhotos(1)
        const img = picked?.[0]
        if (!img) return
        const jpeg = img.toJPEGData(0.9) || img.toPNGData()
        if (!jpeg) throw new Error("无法编码所选图片")
        base64 = jpeg.toBase64String()
        const defName = `image-${Date.now()}.jpg`
        const input = await Dialog.prompt({
          title: "输入上传图片文件名",
          message: baseDir ? `将上传到 ${baseDir}/` : "将上传到仓库根目录",
          defaultValue: defName,
          confirmLabel: "上传",
          cancelLabel: "取消",
        })
        if (!input?.trim()) return
        filename = input.trim().replace(/^\/+|\/+$/g, "")
      } else {
        const urls = await DocumentPicker.pickFiles({ allowsMultipleSelection: false })
        const filePath = urls?.[0]
        if (!filePath) return
        const data = await FileManager.readAsData(filePath)
        if (!data) throw new Error("无法读取所选文件")
        if (data.size > 20 * 1024 * 1024) throw new Error("文件超过 20 MB 上传限制")
        base64 = data.toBase64String()
        filename = filePath.split("/").pop() || `file-${Date.now()}`
      }
      const targetPath = baseDir ? `${baseDir}/${filename}` : filename
      const msg = await Dialog.prompt({
        title: "上传提交消息",
        message: `提交到 ${branch} · ${targetPath}`,
        defaultValue: `chore: upload ${filename}`,
        confirmLabel: "上传提交",
        cancelLabel: "取消",
      })
      if (!msg?.trim()) return
      setBusyMessage(`正在上传 ${filename}…`)
      await uploadRepoBinaryFile(fullName, {
        path: targetPath,
        branch,
        base64Content: base64,
        message: msg.trim(),
      })
      if (!aliveRef.current) return
      showToast(`已上传 ${filename}`, "success")
      await fetchDir(parentDirOf(targetPath))
    } catch (e: any) {
      if (aliveRef.current) showToast("上传失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleRenameEntry(entry: GitHubContentEntry) {
    const nextPath = await Dialog.prompt({
      title: "重命名 / 移动远端文件",
      message: "输入完整新路径（基于仓库根目录）",
      defaultValue: entry.path,
      confirmLabel: "提交重命名",
      cancelLabel: "取消",
    })
    const clean = (nextPath || "").trim().replace(/^\/+|\/+$/g, "")
    if (!clean || clean === entry.path) return
    setBusyMessage(`正在重命名 ${entry.name}…`)
    try {
      await renameRepoFile(fullName, {
        oldPath: entry.path,
        newPath: clean,
        branch,
        oldSha: entry.sha,
        message: `chore: rename ${entry.path} to ${clean}`,
      })
      if (!aliveRef.current) return
      showToast("已重命名并提交", "success")
      const dirs = new Set([parentDirOf(entry.path), parentDirOf(clean)])
      await Promise.all(Array.from(dirs).map((d) => fetchDir(d)))
    } catch (e: any) {
      if (aliveRef.current) showToast("重命名失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteEntry(entry: GitHubContentEntry) {
    const ok = await Dialog.confirm({
      title: "删除远端文件？",
      message: `将直接从分支 ${branch} 删除「${entry.path}」并创建提交。`,
      confirmLabel: "删除并提交",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除 ${entry.name}…`)
    try {
      await deleteRepoFile(fullName, {
        path: entry.path,
        branch,
        sha: entry.sha,
        message: `chore: delete ${entry.path}`,
      })
      if (!aliveRef.current) return
      showToast(`已删除 ${entry.name}`, "success")
      await fetchDir(parentDirOf(entry.path))
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const rootEntries = dirCache[""] || []
  const visibleRows = useMemo(
    () => buildVisibleRemoteTreeRows(dirCache, expanded, loadingDirs, errorDirs),
    [dirCache, expanded, loadingDirs, errorDirs]
  )

  return (
    <List
      navigationTitle="代码与文件"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={refreshCurrentTree}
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
        isPresented: editing !== null,
        onChanged: (presented: boolean) => { if (!presented) setEditing(null) },
        content: editing ? (
          <GitHubFileEditor
            key={`${editing.file.path}:${editing.file.sha}:${editing.isNew}`}
            fullName={fullName}
            branch={branch}
            file={editing.file}
            isNew={editing.isNew}
            onClose={() => setEditing(null)}
            onSaved={() => {
              const targetParent = parentDirOf(editing.file.path)
              void fetchDir(targetParent)
              if (targetParent && !dirCacheRef.current[targetParent]) {
                void fetchDir("")
              }
            }}
          />
        ) : <Text />,
      }}
      fullScreenCover={
        previewImage
          ? {
              isPresented: true,
              onChanged: (presented: boolean) => { if (!presented) setPreviewImage(null) },
              content: <ImageViewer key={previewImage} url={previewImage} onClose={() => setPreviewImage(null)} />,
            }
          : undefined
      }
      toolbar={{
        topBarTrailing: branch ? (
          <Menu title="新建" systemImage="plus">
            <Button title="新建文本文件" systemImage="doc.badge.plus" action={() => void handleCreateNewFile("")} />
            <Button title="上传文件" systemImage="arrow.up.doc" action={() => void handleUploadFile(false, "")} />
            <Button title="上传图片" systemImage="photo.badge.plus" action={() => void handleUploadFile(true, "")} />
          </Menu>
        ) : undefined,
      }}
    >
      {branches.length > 0 ? (
        <Section>
          <Picker
            title="分支"
            value={branch}
            onChanged={(next: string) => void switchBranch(next)}
          >
            {branches.map((name) => (
              <Text key={name} tag={name}>{name}</Text>
            ))}
          </Picker>
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>{error}</Text>
        </Section>
      ) : null}

      <Section
        header={
          <HStack alignment="center">
            <Text>文件</Text>
            <Spacer />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {rootEntries.length} 项
            </Text>
          </HStack>
        }
      >
        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>加载目录…</Text>
          </HStack>
        ) : visibleRows.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>当前目录为空</Text>
        ) : (
          visibleRows.map((row) => {
            if (row.kind === "loading") {
              return (
                <HStack
                  key={`loading:${row.dirPath}`}
                  alignment="center"
                  spacing={8}
                  padding={{ leading: treeRowIndent(row.depth), vertical: 2 }}
                >
                  <ProgressView />
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>加载中…</Text>
                </HStack>
              )
            }
            if (row.kind === "empty") {
              return (
                <Text
                  key={`empty:${row.dirPath}`}
                  font="caption"
                  foregroundStyle={COLOR_SECONDARY_LABEL}
                  padding={{ leading: treeRowIndent(row.depth), vertical: 2 }}
                >
                  空文件夹
                </Text>
              )
            }
            if (row.kind === "error") {
              return (
                <Button
                  key={`error:${row.dirPath}`}
                  buttonStyle="plain"
                  action={() => void fetchDir(row.dirPath)}
                >
                  <HStack
                    alignment="center"
                    spacing={6}
                    padding={{ leading: treeRowIndent(row.depth), vertical: 2 }}
                  >
                    <Image systemName="exclamationmark.triangle" font={12} foregroundStyle={COLOR_RED} />
                    <Text font="caption" foregroundStyle={COLOR_RED} lineLimit={1}>
                      加载失败，点击重试（{row.message}）
                    </Text>
                  </HStack>
                </Button>
              )
            }

            const { entry, depth } = row
            const isDir = entry.type === "dir"
            if (isDir) {
              const isOpen = expanded.has(entry.path)
              return (
                <StandardFolderRow
                  key={entry.path}
                  path={entry.path}
                  depth={depth}
                  expanded={isOpen}
                  onToggle={() => handleToggleFolder(entry.path)}
                  contextMenu={{
                    menuItems: (
                      <>
                        <Button
                          title="在此文件夹新建文件"
                          systemImage="doc.badge.plus"
                          action={() => void handleCreateNewFile(entry.path)}
                        />
                        <Button
                          title="上传文件到此文件夹"
                          systemImage="arrow.up.doc"
                          action={() => void handleUploadFile(false, entry.path)}
                        />
                        <Button
                          title="上传图片到此文件夹"
                          systemImage="photo.badge.plus"
                          action={() => void handleUploadFile(true, entry.path)}
                        />
                        <Button
                          title="刷新此文件夹"
                          systemImage="arrow.clockwise"
                          action={() => void fetchDir(entry.path)}
                        />
                      </>
                    ),
                  }}
                  label={
                    <HStack alignment="center" spacing={9}>
                      <Image
                        systemName={isOpen ? "folder.fill" : "folder"}
                        font={15}
                        foregroundStyle={COLOR_ACCENT}
                      />
                      <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {entry.name}
                      </Text>
                    </HStack>
                  }
                />
              )
            }

            const isImage = IMAGE_EXT_RE.test(entry.path)
            const metaParts: string[] = []
            metaParts.push(formatBytes(entry.size))
            if (entry.lastModified) metaParts.push(formatISODate(entry.lastModified))
            return (
              <Button
                key={entry.path}
                buttonStyle="plain"
                frame={{ maxWidth: Infinity, alignment: "leading" }}
                action={() => void handleTapFile(entry)}
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button
                      title="Raw 链接"
                      tint="systemBlue"
                      action={async () => {
                        await Pasteboard.setString(rawFileUrl(fullName, branch, entry.path))
                        showToast("已复制 Raw 链接", "success")
                      }}
                    />,
                    <Button
                      title="重命名"
                      tint="systemOrange"
                      action={() => void handleRenameEntry(entry)}
                    />,
                    <Button
                      title="删除"
                      tint="systemRed"
                      action={() => void handleDeleteEntry(entry)}
                    />,
                  ],
                }}
              >
                <HStack
                  alignment="center"
                  spacing={9}
                  padding={{ leading: treeRowIndent(depth), vertical: 2 }}
                  frame={{ maxWidth: Infinity, alignment: "leading" }}
                >
                  <Image
                    systemName={isImage ? "photo" : "doc.text"}
                    font={15}
                    foregroundStyle={COLOR_SECONDARY_LABEL}
                  />
                  <VStack alignment="leading" spacing={2}>
                    <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                      {entry.name}
                    </Text>
                    {metaParts.length > 0 ? (
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        {metaParts.join(" · ")}
                      </Text>
                    ) : null}
                  </VStack>
                  <Spacer />
                  <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </HStack>
              </Button>
            )
          })
        )}
      </Section>
    </List>
  )
}
