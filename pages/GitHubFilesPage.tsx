/**
 * pages/GitHubFilesPage.tsx - 远端代码文件树浏览与管理（v2.0）
 *
 * 支持目录钻取、分支切换、图片全屏预览、文本文件 CodeMirror 在线编辑提交、
 * 新建文件、上传本地文件/照片、重命名与删除文件、复制 Raw 链接。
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
  const [path, setPath] = useState("")
  const [entries, setEntries] = useState<GitHubContentEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ file: RemoteTextFile; isNew: boolean } | null>(null)
  const [previewImage, setPreviewImage] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const reqRef = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    void initLoad()
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [fullName])

  async function initLoad() {
    const seq = ++reqRef.current
    setLoading(true)
    setError(null)
    try {
      const names = await listRepoBranches(fullName)
      if (!aliveRef.current || seq !== reqRef.current) return
      setBranches(names)
      if (names.length === 0) {
        setBranch("")
        setEntries([])
        setError("仓库暂无分支或尚未初始化文件。")
        return
      }
      const targetBranch = initialBranch && names.includes(initialBranch) ? initialBranch : names[0]
      setBranch(targetBranch)
      const list = await listRepoContents(fullName, targetBranch, "")
      if (!aliveRef.current || seq !== reqRef.current) return
      setEntries(list)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function loadDir(nextPath: string, nextBranch = branch) {
    if (!nextBranch) return
    const seq = ++reqRef.current
    setLoading(true)
    setError(null)
    try {
      const list = await listRepoContents(fullName, nextBranch, nextPath)
      if (!aliveRef.current || seq !== reqRef.current) return
      setBranch(nextBranch)
      setPath(nextPath)
      setEntries(list)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function handleTapEntry(entry: GitHubContentEntry) {
    if (entry.type === "dir") {
      await loadDir(entry.path)
      return
    }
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

  async function handleCreateNewFile() {
    if (!branch) return
    const name = await Dialog.prompt({
      title: "新建远端文件",
      message: path ? `将创建在 ${path}/ 目录下` : "可输入文件名或含子目录的路径（如 docs/note.md）",
      placeholder: "example.md",
      confirmLabel: "下一步",
      cancelLabel: "取消",
    })
    const clean = (name || "").trim().replace(/^\/+|\/+$/g, "")
    if (!clean) return
    const targetPath = path ? `${path}/${clean}` : clean
    setEditing({
      file: { path: targetPath, sha: "", text: "" },
      isNew: true,
    })
  }

  async function handleUploadFile(fromPhotos: boolean) {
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
          message: path ? `将上传到 ${path}/` : "将上传到仓库根目录",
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
      const targetPath = path ? `${path}/${filename}` : filename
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
      await loadDir(path)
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
      await loadDir(path)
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
      await loadDir(path)
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""

  return (
    <List
      navigationTitle={path ? path.split("/").pop() || "代码" : "代码与文件"}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => loadDir(path)}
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
            onSaved={() => void loadDir(path)}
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
            <Button title="新建文本文件" systemImage="doc.badge.plus" action={() => void handleCreateNewFile()} />
            <Button title="上传文件" systemImage="arrow.up.doc" action={() => void handleUploadFile(false)} />
            <Button title="上传图片" systemImage="photo.badge.plus" action={() => void handleUploadFile(true)} />
          </Menu>
        ) : undefined,
      }}
    >
      {branches.length > 0 ? (
        <Section>
          <Picker
            title="分支"
            value={branch}
            onChanged={(next: string) => void loadDir("", next)}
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
            <Text>{path ? `/${path}` : "/（根目录）"}</Text>
            <Spacer />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {entries.length} 项
            </Text>
          </HStack>
        }
      >
        {path ? (
          <Button action={() => void loadDir(parentPath)}>
            <HStack alignment="center" spacing={10}>
              <Image systemName="arrow.up.left" font={14} foregroundStyle={COLOR_ACCENT} />
              <Text font={15} foregroundStyle={COLOR_ACCENT}>返回上一级</Text>
            </HStack>
          </Button>
        ) : null}

        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>加载目录…</Text>
          </HStack>
        ) : entries.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>当前目录为空</Text>
        ) : (
          entries.map((entry) => {
            const isDir = entry.type === "dir"
            const isImage = !isDir && IMAGE_EXT_RE.test(entry.path)
            const metaParts: string[] = []
            if (!isDir) metaParts.push(formatBytes(entry.size))
            if (entry.lastModified) metaParts.push(formatISODate(entry.lastModified))
            return (
              <Button
                key={entry.path}
                buttonStyle="plain"
                frame={{ maxWidth: Infinity, alignment: "leading" }}
                action={() => void handleTapEntry(entry)}
                trailingSwipeActions={
                  !isDir
                    ? {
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
                      }
                    : undefined
                }
              >
                <HStack alignment="center" spacing={10} padding={{ vertical: 2 }} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                  <Image
                    systemName={isDir ? "folder.fill" : isImage ? "photo" : "doc.text"}
                    font={15}
                    foregroundStyle={isDir ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                  />
                  <VStack alignment="leading" spacing={2}>
                    <Text font={15} fontWeight={isDir ? "medium" : "regular"} foregroundStyle={COLOR_LABEL} lineLimit={1}>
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
