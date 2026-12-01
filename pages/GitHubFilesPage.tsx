/**
 * pages/GitHubFilesPage.tsx - 远端代码文件浏览与管理（v2.6）
 *
 * - 每个文件夹通过原生 NavigationLink 推入新页面，原生左上角返回按钮与左边缘右滑手势逐级返回父目录，
 *   完整保留上一级目录列表与滚动位置
 * - 根目录支持切换分支；任意目录支持新建文本文件、上传本地文件/照片、重命名与删除文件、复制 Raw 链接、
 *   图片全屏预览与 CodeMirror 在线编辑直接提交
 */

import {
  Button,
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
  probeRepoFileSha,
  renameRepoFile,
  uploadRepoBinaryFile,
  type GitHubContentEntry,
} from "../api/githubApi"
import type { RemoteTextFile } from "../services/githubFileSession"
import { BusyOverlay } from "../components/BusyOverlay"
import { ImageViewer } from "../components/ImageViewer"
import { FileTypeIcon } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { RepoCodeSearchPage } from "./RepoCodeSearchPage"
import { rawFileUrl, repoTreeUrl } from "../utils/rawFileUrl"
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
  dirPath = "",
  knownBranches,
  canWrite = true,
}: {
  fullName: string
  initialBranch?: string
  dirPath?: string
  knownBranches?: string[]
  canWrite?: boolean
}) {
  const isRoot = !dirPath
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [branches, setBranches] = useState<string[]>(() => knownBranches ?? [])
  const [branch, setBranch] = useState(initialBranch)
  const [entries, setEntries] = useState<GitHubContentEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ file: RemoteTextFile; isNew: boolean } | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const previewSeqRef = useRef(0)

  const aliveRef = useRef(true)
  const reqRef = useRef(0)
  const branchRef = useRef(branch)
  branchRef.current = branch

  useEffect(() => {
    aliveRef.current = true
    void initLoad()
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [fullName, dirPath])

  async function initLoad() {
    const seq = ++reqRef.current
    setLoading(true)
    setError(null)
    try {
      let targetBranch = initialBranch || branchRef.current
      if (isRoot) {
        const names = await listRepoBranches(fullName)
        if (!aliveRef.current || seq !== reqRef.current) return
        setBranches(names)
        if (names.length === 0) {
          setBranch("")
          setEntries([])
          setError("仓库暂无分支或尚未初始化文件。")
          return
        }
        targetBranch = targetBranch && names.includes(targetBranch) ? targetBranch : names[0]
        setBranch(targetBranch)
      }
      if (!targetBranch) {
        setError("未指定分支")
        return
      }
      const list = await listRepoContents(fullName, targetBranch, dirPath)
      if (!aliveRef.current || seq !== reqRef.current) return
      setEntries(list)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function reloadDir(nextBranch = branchRef.current, silent = false) {
    if (!nextBranch) return
    const seq = ++reqRef.current
    if (!silent) setLoading(true)
    setError(null)
    try {
      const list = await listRepoContents(fullName, nextBranch, dirPath)
      if (!aliveRef.current || seq !== reqRef.current) return
      setBranch(nextBranch)
      setEntries(list)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function handleTapFile(entry: GitHubContentEntry) {
    if (IMAGE_EXT_RE.test(entry.path)) {
      setBusyMessage(`正在加载图片 ${entry.name}…`)
      try {
        const dataUrl = await loadRepoImageDataUrl(fullName, branch, entry.path)
        if (aliveRef.current) {
          setBusyMessage(null)
          setPreviewImage({ id: ++previewSeqRef.current, url: dataUrl })
        }
      } catch (e: any) {
        if (aliveRef.current) {
          setBusyMessage(null)
          showToast("加载图片失败：" + String(e?.message || e), "error")
        }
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
      message: dirPath ? `将创建在 ${dirPath}/ 目录下` : "可输入文件名或含子目录的路径（如 docs/note.md）",
      placeholder: "example.md",
      confirmLabel: "下一步",
      cancelLabel: "取消",
    })
    const clean = (name || "").trim().replace(/^\/+|\/+$/g, "")
    if (!clean) return
    const targetPath = dirPath ? `${dirPath}/${clean}` : clean
    if (entries.some((e) => e.path === targetPath)) {
      showToast(`「${clean}」已存在，请直接点击该文件编辑`, "warning")
      return
    }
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
          message: dirPath ? `将上传到 ${dirPath}/` : "将上传到仓库根目录",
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
      const targetPath = dirPath ? `${dirPath}/${filename}` : filename

      // 检测是否与远端已有文件同名：存在时询问确认并附带原文件 SHA 以免触发 422
      let existingSha = entries.find((e) => e.type === "file" && e.path === targetPath)?.sha || null
      if (!existingSha && filename.includes("/")) {
        existingSha = await probeRepoFileSha(fullName, branch, targetPath)
      }
      if (existingSha) {
        const overwrite = await Dialog.confirm({
          title: "覆盖远端同名文件？",
          message: `分支 ${branch} 上已存在「${targetPath}」，继续上传将覆盖原文件并创建新提交。`,
          confirmLabel: "覆盖上传",
        })
        if (overwrite !== true) return
      }

      const msg = await Dialog.prompt({
        title: "上传提交消息",
        message: `提交到 ${branch} · ${targetPath}`,
        defaultValue: existingSha ? `chore: update ${filename}` : `chore: upload ${filename}`,
        confirmLabel: "上传提交",
        cancelLabel: "取消",
      })
      if (!msg?.trim()) return
      setBusyMessage(`正在上传 ${filename}…`)
      await uploadRepoBinaryFile(fullName, {
        path: targetPath,
        branch,
        base64Content: base64,
        sha: existingSha || undefined,
        message: msg.trim(),
      })
      if (!aliveRef.current) return
      showToast(`已上传 ${filename}`, "success")
      await reloadDir(branch, true)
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
      await reloadDir(branch, true)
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
      await reloadDir(branch, true)
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const folderTitle = isRoot ? "代码与文件" : dirPath.split("/").pop() || dirPath

  return (
    <List
      navigationTitle={folderTitle}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => reloadDir(branch, false)}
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
            key={`${editing.file.path}:${editing.file.sha}:${editing.isNew}:${canWrite}`}
            fullName={fullName}
            branch={branch}
            file={editing.file}
            isNew={editing.isNew}
            readOnly={!canWrite}
            onClose={() => setEditing(null)}
            onSaved={() => void reloadDir(branch, true)}
          />
        ) : <Text />,
      }}
      fullScreenCover={{
        isPresented: previewImage !== null,
        onChanged: (presented: boolean) => { if (!presented) setPreviewImage(null) },
        content: previewImage ? (
          <ImageViewer
            key={previewImage.id}
            sessionId={previewImage.id}
            url={previewImage.url}
            onClose={() => setPreviewImage(null)}
          />
        ) : <></>,
      }}
      toolbar={{
        topBarTrailing: branch && canWrite ? (
          <Menu title="新建" systemImage="plus">
            <Button title="新建文本文件" systemImage="doc.badge.plus" action={() => void handleCreateNewFile()} />
            <Button title="上传文件" systemImage="arrow.up.doc" action={() => void handleUploadFile(false)} />
            <Button title="上传图片" systemImage="photo.badge.plus" action={() => void handleUploadFile(true)} />
          </Menu>
        ) : undefined,
      }}
    >
      {isRoot && branch ? (
        <Section>
          {branches.length > 0 ? (
            <Picker
              title="分支"
              value={branch}
              onChanged={(next: string) => void reloadDir(next, false)}
            >
              {branches.map((name) => (
                <Text key={name} tag={name}>{name}</Text>
              ))}
            </Picker>
          ) : null}
          <NavigationLink
            destination={
              <RepoCodeSearchPage fullName={fullName} branch={branch} canWrite={canWrite} />
            }
          >
            <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
              <Image systemName="magnifyingglass" font={15} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
              <Text font={15} foregroundStyle={COLOR_LABEL}>搜索文件名与代码</Text>
              <Spacer />
            </HStack>
          </NavigationLink>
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
            <Text textCase={null}>{dirPath ? `/${dirPath}` : "/"}</Text>
            <Spacer />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {entries.length} 项
            </Text>
          </HStack>
        }
      >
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
            if (isDir) {
              return (
                <HStack
                  key={entry.path}
                  alignment="center"
                  trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: [
                      <Button
                        title="目录链接"
                        tint="systemBlue"
                        action={async () => {
                          try {
                            await Pasteboard.setString(repoTreeUrl(fullName, branch, entry.path))
                            showToast("已复制目录链接", "success")
                          } catch (e: any) {
                            showToast(String(e?.message || e), "error")
                          }
                        }}
                      />,
                    ],
                  }}
                >
                  <NavigationLink
                    destination={
                      <GitHubFilesPage
                        fullName={fullName}
                        initialBranch={branch}
                        dirPath={entry.path}
                        knownBranches={branches}
                        canWrite={canWrite}
                      />
                    }
                  >
                    <HStack alignment="center" spacing={11} padding={{ vertical: 3 }}>
                      <FileTypeIcon name={entry.name} isDir={true} />
                      <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {entry.name}
                      </Text>
                      <Spacer />
                    </HStack>
                  </NavigationLink>
                </HStack>
              )
            }

            const isImage = IMAGE_EXT_RE.test(entry.path)
            const metaParts: string[] = [formatBytes(entry.size)]
            if (entry.lastModified) metaParts.push(formatISODate(entry.lastModified))
            return (
              <Button
                key={entry.path}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => void handleTapFile(entry)}
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button
                      title="Raw 链接"
                      tint="systemBlue"
                      action={async () => {
                        try {
                          await Pasteboard.setString(rawFileUrl(fullName, branch, entry.path))
                          showToast("已复制 Raw 链接", "success")
                        } catch (e: any) {
                          showToast(String(e?.message || e), "error")
                        }
                      }}
                    />,
                    ...(canWrite
                      ? [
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
                        ]
                      : []),
                  ],
                }}
              >
                <HStack
                  alignment="center"
                  spacing={11}
                  padding={{ vertical: 3 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  contentShape={{ kind: "interaction", shape: "rect" }}
                >
                  <FileTypeIcon name={entry.name} isDir={false} />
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
