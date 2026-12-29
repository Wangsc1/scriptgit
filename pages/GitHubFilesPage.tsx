/**
 * pages/GitHubFilesPage.tsx - 远端代码文件浏览与管理（v2.60）
 *
 * 完整对齐 GitHub 网页版代码浏览与管理体验：
 * - 根目录支持切换「分支」与「Tag（只读快照）」、全仓搜文件名与代码、一键下载当前分支/Tag 源码 ZIP
 * - 任意目录支持查看目录提交历史、复制目录路径/目录链接、新建文本文件、上传本地文件/照片
 * - 子目录含 README.md 时在列表底部自动渲染目录说明文档（支持图片预览与目录大纲）
 * - 点击 .md 文档默认沉浸式渲染预览（带目录大纲与一键切源码编辑）；图片全屏查看；二进制安装包/压缩包直接 App 内下载保存
 * - 识别 Git Submodule（子模块直达源码浏览）与 Symlink（符号链接自动解析目标文件或目录）
 * - 文件夹左滑支持复制 GitHub /tree/ 目录链接与相对路径；文件左滑支持 Raw 链接、下载保存、重命名与删除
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
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { documentNavigation, groupedNavigation } from "../constants/theme"
import {
  deleteRepoFile,
  getRepoFileHtml,
  inspectRepoContentEntry,
  listRepoBranchDetails,
  listRepoContents,
  listRepoTags,
  loadRepoImageDataUrl,
  loadRepoTextFile,
  probeRepoFileSha,
  renameRepoFile,
  resolveRepoArchiveDownload,
  resolveRepoFileDownload,
  uploadRepoBinaryFile,
  type GitHubContentEntry,
} from "../api/githubApi"
import type { GitHubBranch, GitHubTag } from "../types/github"
import type { RemoteTextFile } from "../services/githubFileSession"
import { getVerifiedUser, guardAccount, hasToken } from "../services/authStore"
import { deleteRepoSnapshot, getRepoSnapshot } from "../services/detailCache"
import {
  downloadAndPresentFile,
  isDirectDownloadUrl,
  presentLocalFilePayload,
} from "../services/fileDownloader"
import { BusyOverlay, useFileBusy } from "../components/BusyOverlay"
import {
  GitHubReadmeWebView,
  extractReadmeHeadings,
  parseRawGitHubRepoUrl,
} from "../components/GitHubReadmeWebView"
import { ImageViewer } from "../components/ImageViewer"
import { FileTypeIcon } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { RepoCodeSearchPage } from "./RepoCodeSearchPage"
import { canWriteRepo, githubRepoFromRemoteUrl } from "../utils/github"
import { rawFileUrl, repoBlobUrl, repoTreeUrl, resolveSymlinkTarget } from "../utils/rawFileUrl"
import { formatBytes, formatISODate } from "../utils/format"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_BG,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|hei[cf]|tiff?|avif)$/i
const MD_EXT_RE = /\.(md|markdown|mdown|mkd)$/i
const DIR_README_RE = /^readme(?:\.(?:md|markdown|mdown|mkd))?$/i

/** 轻量内置 Markdown 文档阅读页（零循环依赖，复用 GitHubReadmeWebView 并支持一键切换源码编辑） */
function InlineMarkdownViewerPage({
  fullName,
  branch,
  filePath,
  preloadedHtml,
  initialAnchor,
  isPrivate,
  canWrite,
  isProtectedBranch,
  isTagRef,
  onSaved,
}: {
  fullName: string
  branch: string
  filePath: string
  preloadedHtml?: string
  initialAnchor?: string
  isPrivate: boolean
  canWrite: boolean
  isProtectedBranch: boolean
  isTagRef: boolean
  onSaved?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [html, setHtml] = useState<string | null>(preloadedHtml ?? null)
  const [loading, setLoading] = useState(!preloadedHtml)
  const [error, setError] = useState<string | null>(null)
  const { busyMessage, setBusyMessage, showFileOpening, openingFile } = useFileBusy()
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const [scrollRequest, setScrollRequest] = useState<{ anchor: string; seq: number } | null>(null)
  const [editorTarget, setEditorTarget] = useState<{ file: RemoteTextFile; readOnly: boolean } | null>(null)

  const aliveRef = useRef(true)
  const seqRef = useRef(0)
  const previewSeqRef = useRef(0)
  const scrollSeqRef = useRef(0)

  const fileName = filePath.split("/").pop() || filePath
  const headings = useMemo(() => (html ? extractReadmeHeadings(html) : []), [html])

  async function loadHtml() {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await getRepoFileHtml(fullName, branch, filePath)
      if (!aliveRef.current || seq !== seqRef.current) return
      setHtml(res.html)
    } catch (e: any) {
      if (aliveRef.current && seq === seqRef.current) {
        setError(String(e?.message || e || "文档读取失败"))
      }
    } finally {
      if (aliveRef.current && seq === seqRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    if (preloadedHtml) {
      setHtml(preloadedHtml)
      setLoading(false)
    } else {
      void loadHtml()
    }
    return () => {
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, branch, filePath, preloadedHtml])

  async function openSourceEditor(readOnlyOverride: boolean) {
    if (!showFileOpening(`正在读取 ${fileName}…`)) return
    try {
      const loaded = await loadRepoTextFile(fullName, branch, filePath)
      if (!aliveRef.current) return
      setEditorTarget({ file: loaded, readOnly: readOnlyOverride })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取源码失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleTapImage(url: string) {
    const clean = String(url || "").trim()
    if (!clean) return
    if (isPrivate) {
      const parsedRaw = parseRawGitHubRepoUrl(clean, fullName, branch)
      if (parsedRaw) {
        if (!showFileOpening("正在加载图片…")) return
        try {
          const dataUrl = await loadRepoImageDataUrl(fullName, parsedRaw.ref || branch, parsedRaw.path)
          if (aliveRef.current) {
            setBusyMessage(null)
            setPreviewImage({ id: ++previewSeqRef.current, url: dataUrl })
          }
          return
        } catch {
          if (aliveRef.current) setBusyMessage(null)
        }
      }
    }
    setPreviewImage({ id: ++previewSeqRef.current, url: clean })
  }

  async function handleTapLink(url: string) {
    const clean = String(url || "").trim()
    if (!clean || clean === "#") return
    if (/^mailto:/i.test(clean)) {
      const addr = clean.replace(/^mailto:/i, "").split("?")[0]
      void Pasteboard.setString(addr)
      showToast(`已复制邮箱 ${addr}`, "success")
      return
    }
    if (isDirectDownloadUrl(clean)) {
      const dlName = clean.split(/[?#]/)[0].split("/").pop() || "download.bin"
      setBusyMessage(`正在下载 ${dlName}…`)
      try {
        await downloadAndPresentFile(clean, {
          filename: dlName,
          onProgress: (p) => {
            if (!aliveRef.current) return
            const pct = Math.round(p * 100)
            setBusyMessage(pct > 0 && pct < 100 ? `正在下载 ${dlName} (${pct}%)…` : `正在下载 ${dlName}…`)
          },
        })
      } catch (e: any) {
        if (aliveRef.current) showToast("下载失败：" + String(e?.message || e), "error")
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
      return
    }
    if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
      void Safari.openURL(clean)
    }
  }

  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      background={COLOR_BG}
      navigationTitle={fileName}
      navigationBarTitleDisplayMode="inline"
      {...documentNavigation}
      tabBarVisibility="hidden"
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
      navigationDestination={{
        isPresented: editorTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setEditorTarget(null) },
        content: editorTarget ? (
          <GitHubFileEditor
            key={`md-src-${filePath}-${editorTarget.file.sha}-${editorTarget.readOnly}`}
            fullName={fullName}
            branch={branch}
            file={editorTarget.file}
            readOnly={editorTarget.readOnly}
            isProtectedBranch={isProtectedBranch}
            isTagRef={isTagRef}
            onClose={() => setEditorTarget(null)}
            onSaved={() => {
              void loadHtml()
              onSaved?.()
            }}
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
      toolbar={
        <Toolbar>
          {headings.length > 0 ? (
            <ToolbarItem placement="topBarTrailing">
              <Menu title="目录" systemImage="list.bullet">
                {headings.map((h, idx) => (
                  <Button
                    key={`${h.id}-${idx}`}
                    title={`${h.level === 2 ? "  " : h.level === 3 ? "    " : ""}${h.text}`}
                    action={() => setScrollRequest({ anchor: h.id, seq: ++scrollSeqRef.current })}
                  />
                ))}
              </Menu>
            </ToolbarItem>
          ) : null}
          <ToolbarItem placement="topBarTrailing">
            <Menu title="更多" systemImage="ellipsis">
              {canWrite && !isTagRef ? (
                <Button title="编辑源码" systemImage="pencil" action={() => void openSourceEditor(false)} />
              ) : null}
              <Button title="查看源码" systemImage="doc.plaintext" action={() => void openSourceEditor(true)} />
              <Button
                title="复制相对路径"
                systemImage="folder"
                action={async () => {
                  await Pasteboard.setString(filePath)
                  showToast("已复制文件路径", "success")
                }}
              />
              <Button
                title="复制文件链接"
                systemImage="link"
                action={async () => {
                  try {
                    await Pasteboard.setString(repoBlobUrl(fullName, branch, filePath))
                    showToast("已复制文件链接", "success")
                  } catch (e: any) {
                    showToast(String(e?.message || e), "error")
                  }
                }}
              />
              {!isTagRef ? (
                <Button
                  title="复制 Raw 链接"
                  systemImage="link.badge.plus"
                  action={async () => {
                    try {
                      await Pasteboard.setString(rawFileUrl(fullName, branch, filePath))
                      showToast("已复制 Raw 链接", "success")
                    } catch (e: any) {
                      showToast(String(e?.message || e), "error")
                    }
                  }}
                />
              ) : null}
              <Button title="刷新文档" systemImage="arrow.clockwise" action={() => void loadHtml()} />
              <Button
                title="在浏览器中打开"
                systemImage="safari"
                action={() => {
                  try {
                    const url = repoBlobUrl(fullName, branch, filePath)
                    if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                      void Safari.openURL(url)
                    }
                  } catch (e: any) {
                    showToast(String(e?.message || e), "error")
                  }
                }}
              />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
    >
      {loading && !html ? (
        <VStack alignment="center" spacing={10} padding={24} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <Spacer />
          <ProgressView />
          <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在渲染 {fileName}…</Text>
          <Spacer />
        </VStack>
      ) : html ? (
        <GitHubReadmeWebView
          html={html}
          fullName={fullName}
          branch={branch}
          readmePath={filePath}
          initialAnchor={initialAnchor}
          scrollable={true}
          scrollRequest={scrollRequest}
          isPrivate={isPrivate}
          onImageTap={(url) => void handleTapImage(url)}
          onLinkTap={(url) => void handleTapLink(url)}
          onCodeCopy={() => showToast("已复制代码", "success")}
          onAnchorCopy={() => showToast("已复制章节链接", "success")}
        />
      ) : error ? (
        <VStack alignment="center" spacing={10} padding={24} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <Spacer />
          <Text font={14} foregroundStyle={COLOR_RED}>读取失败：{error}</Text>
          <Button title="重新加载" buttonStyle="bordered" action={() => void loadHtml()} />
          <Spacer />
        </VStack>
      ) : (
        <VStack alignment="center" padding={24} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <Spacer />
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>文档为空</Text>
          <Spacer />
        </VStack>
      )}
    </VStack>
  )
}

export function GitHubFilesPage({
  fullName,
  initialBranch = "",
  dirPath = "",
  knownBranches,
  knownProtectedBranches,
  isTagRef: initialIsTagRef = false,
  canWrite: initialCanWrite,
}: {
  fullName: string
  initialBranch?: string
  dirPath?: string
  knownBranches?: string[]
  knownProtectedBranches?: string[]
  isTagRef?: boolean
  canWrite?: boolean
}) {
  const isRoot = !dirPath
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [branches, setBranches] = useState<string[]>(() => knownBranches ?? [])
  const [protectedBranches, setProtectedBranches] = useState<string[]>(() => knownProtectedBranches ?? [])
  const [tags, setTags] = useState<GitHubTag[]>([])
  const [branch, setBranch] = useState(initialBranch)
  const [isTagRef, setIsTagRef] = useState(initialIsTagRef)
  const [isEmptyRepo, setIsEmptyRepo] = useState(false)
  const [entries, setEntries] = useState<GitHubContentEntry[]>([])
  const [loading, setLoading] = useState(true)
  const { busyMessage, setBusyMessage, showFileOpening, openingFile } = useFileBusy()
  const [error, setError] = useState<string | null>(null)
  const [dirReadme, setDirReadme] = useState<{ path: string; html: string } | null>(null)
  const [dirReadmeLoading, setDirReadmeLoading] = useState(false)

  const [navTarget, setNavTarget] = useState<
    | { kind: "editor"; navId: number; file: RemoteTextFile; isNew: boolean; readOnly: boolean }
    | { kind: "markdown"; navId: number; filePath: string; preloadedHtml?: string; anchor?: string }
    | { kind: "history"; dirPath?: string }
    | { kind: "dir"; navId: number; targetFullName: string; targetBranch: string; targetDir: string; targetCanWrite: boolean; targetIsTag: boolean }
    | null
  >(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const previewSeqRef = useRef(0)
  const navSeqRef = useRef(0)

  const aliveRef = useRef(true)
  const reqRef = useRef(0)
  const readmeReqRef = useRef(0)
  const checkAccount = useMemo(() => guardAccount(), [])
  const branchRef = useRef(branch)
  branchRef.current = branch

  const snapRepo = getRepoSnapshot(fullName)?.repo
  const resolvedCanWrite = Boolean(
    hasToken() &&
      !snapRepo?.archived &&
      (initialCanWrite !== undefined
        ? initialCanWrite
        : snapRepo
          ? canWriteRepo(snapRepo, fullName, getVerifiedUser()?.login || "")
          : false)
  )
  const effectiveCanWrite = resolvedCanWrite && !isTagRef
  const isPrivateRepo = Boolean(snapRepo?.private)
  const isProtectedCurrent = !isTagRef && protectedBranches.includes(branch)
  const dirReadmeHeadings = useMemo(
    () => (dirReadme?.html ? extractReadmeHeadings(dirReadme.html) : []),
    [dirReadme?.html]
  )

  useEffect(() => {
    aliveRef.current = true
    void initLoad()
    return () => {
      aliveRef.current = false
      reqRef.current++
      readmeReqRef.current++
    }
  }, [fullName, dirPath])

  async function loadDirReadmeIfAny(targetRef: string, list: GitHubContentEntry[]) {
    const rSeq = ++readmeReqRef.current
    setDirReadmeLoading(false)
    if (isRoot) {
      setDirReadme(null)
      return
    }
    const readmeEntry = list.find((e) => e.type === "file" && DIR_README_RE.test(e.name))
    if (!readmeEntry) {
      setDirReadme(null)
      return
    }
    setDirReadmeLoading(true)
    try {
      const res = await getRepoFileHtml(fullName, targetRef, readmeEntry.path)
      if (!aliveRef.current || rSeq !== readmeReqRef.current) return
      setDirReadme({ path: res.path, html: res.html })
    } catch {
      if (aliveRef.current && rSeq === readmeReqRef.current) setDirReadme(null)
    } finally {
      if (aliveRef.current && rSeq === readmeReqRef.current) setDirReadmeLoading(false)
    }
  }

  async function initLoad() {
    const seq = ++reqRef.current
    readmeReqRef.current++
    setDirReadmeLoading(false)
    setLoading(true)
    setError(null)
    setDirReadme(null)
    try {
      let targetBranch = branchRef.current || initialBranch
      if (isRoot) {
        const [branchRes, tagRes] = await Promise.allSettled([
          listRepoBranchDetails(fullName),
          listRepoTags(fullName, 1, 50),
        ])
        if (!aliveRef.current || seq !== reqRef.current) return
        if (branchRes.status === "rejected") throw new Error(`读取分支失败：${branchRes.reason?.message || branchRes.reason}`)
        const branchDetails: GitHubBranch[] = branchRes.value
        const names = branchDetails.map((b) => b.name)
        const protectedNames = branchDetails.filter((b) => b.protected).map((b) => b.name)
        if (tagRes.status === "rejected") {
          const msg = `读取标签失败：${tagRes.reason?.message || tagRes.reason}`
          if (!names.length || initialIsTagRef || (targetBranch && !names.includes(targetBranch))) throw new Error(msg)
          setError(msg)
        }
        const tagList = tagRes.status === "fulfilled" ? tagRes.value.tags : tags
        setBranches(names)
        setProtectedBranches(protectedNames)
        setTags(tagList)
        if (names.length === 0 && tagList.length === 0) {
          setIsEmptyRepo(true)
          setBranch("")
          setEntries([])
          setError(null)
          return
        }
        setIsEmptyRepo(false)
        if (initialIsTagRef && targetBranch) {
          if (!tagList.some((t) => t.name === targetBranch)) {
            setTags([{ name: targetBranch, sha: "" }, ...tagList])
          }
          setIsTagRef(true)
        } else if (targetBranch && names.includes(targetBranch)) {
          setIsTagRef(false)
        } else if (targetBranch && tagList.some((t) => t.name === targetBranch)) {
          setIsTagRef(true)
        } else {
          targetBranch = names[0] || tagList[0]?.name || ""
          const resolvedIsTag = names.length === 0 && tagList.some((t) => t.name === targetBranch)
          setIsTagRef(resolvedIsTag)
        }
        setBranch(targetBranch)
      }
      if (!targetBranch) {
        setError("未指定分支")
        return
      }
      const list = await listRepoContents(fullName, targetBranch, dirPath)
      if (!aliveRef.current || seq !== reqRef.current) return
      setEntries(list)
      void loadDirReadmeIfAny(targetBranch, list)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function reloadDir(nextBranch = branchRef.current, silent = false, nextIsTag = isTagRef) {
    if (!nextBranch) return
    const seq = ++reqRef.current
    readmeReqRef.current++
    setDirReadmeLoading(false)
    if (!silent) setLoading(true)
    setError(null)
    try {
      const list = await listRepoContents(fullName, nextBranch, dirPath)
      if (!aliveRef.current || seq !== reqRef.current) return
      setBranch(nextBranch)
      setIsTagRef(nextIsTag)
      setEntries(list)
      void loadDirReadmeIfAny(nextBranch, list)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) setLoading(false)
    }
  }

  async function handleDownloadArchive() {
    if (!branch || busyMessage) return
    setBusyMessage(`正在准备 ${branch} 源码压缩包…`)
    try {
      const resolved = await resolveRepoArchiveDownload(fullName, branch)
      if (!aliveRef.current) return
      await downloadAndPresentFile(resolved.url, {
        filename: resolved.filename,
        headers: resolved.headers,
        onProgress: (p) => {
          if (!aliveRef.current) return
          const pct = Math.round(p * 100)
          setBusyMessage(
            pct > 0 && pct < 100
              ? `正在下载 ${resolved.filename} (${pct}%)…`
              : `正在下载 ${resolved.filename}…`
          )
        },
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("下载源码包失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDownloadFile(entry: GitHubContentEntry) {
    if (!branch || busyMessage) return
    setBusyMessage(`正在下载 ${entry.name}…`)
    try {
      const resolved = await resolveRepoFileDownload(fullName, branch, entry.path)
      if (!aliveRef.current) return
      if (resolved.kind === "url") {
        await downloadAndPresentFile(resolved.url, {
          filename: resolved.filename,
          onProgress: (p) => {
            if (!aliveRef.current) return
            const pct = Math.round(p * 100)
            setBusyMessage(
              pct > 0 && pct < 100
                ? `正在下载 ${resolved.filename} (${pct}%)…`
                : `正在下载 ${resolved.filename}…`
            )
          },
        })
      } else {
        await presentLocalFilePayload(resolved.filename, { base64: resolved.base64 })
      }
    } catch (e: any) {
      if (aliveRef.current) showToast("下载失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function openTextFileInEditor(filePath: string, readOnlyOverride?: boolean) {
    const labelName = filePath.split("/").pop() || filePath
    if (!showFileOpening(`正在读取 ${labelName}…`)) return
    try {
      const loaded = await loadRepoTextFile(fullName, branch, filePath)
      if (!aliveRef.current) return
      setNavTarget({
        kind: "editor",
        navId: ++navSeqRef.current,
        file: loaded,
        isNew: false,
        readOnly: readOnlyOverride ?? !effectiveCanWrite,
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleTapFile(entry: GitHubContentEntry) {
    if (IMAGE_EXT_RE.test(entry.path)) {
      if (!showFileOpening(`正在加载图片 ${entry.name}…`)) return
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
    // Markdown 文件默认以原生图文渲染页打开（页内可随时点右上角编辑源码）
    if (MD_EXT_RE.test(entry.path)) {
      setNavTarget({
        kind: "markdown",
        navId: ++navSeqRef.current,
        filePath: entry.path,
      })
      return
    }
    // 常见二进制安装包/压缩包/PDF/音视频文件直接走 App 内原生下载保存，不再强行当文本打开
    if (isDirectDownloadUrl(`https://example.invalid/${entry.name}`)) {
      await handleDownloadFile(entry)
      return
    }
    await openTextFileInEditor(entry.path)
  }

  async function handleTapSubmodule(entry: GitHubContentEntry) {
    const gitUrl = entry.submoduleGitUrl || entry.htmlUrl || ""
    const subRepo = githubRepoFromRemoteUrl(gitUrl)
    if (subRepo) {
      setNavTarget({
        kind: "dir",
        navId: ++navSeqRef.current,
        targetFullName: subRepo,
        targetBranch: "",
        targetDir: "",
        targetCanWrite: false,
        targetIsTag: false,
      })
      return
    }
    if (gitUrl) {
      await Pasteboard.setString(gitUrl)
      showToast(`已复制子模块地址：${entry.name}`, "info")
    } else {
      showToast("未提供子模块源地址", "warning")
    }
  }

  async function handleTapSymlink(entry: GitHubContentEntry) {
    const targetRaw = entry.target || ""
    const resolvedPath = resolveSymlinkTarget(entry.path, targetRaw)
    if (!resolvedPath) {
      showToast(`符号链接目标「${targetRaw || "未知"}」超出仓库目录范围`, "warning")
      return
    }
    if (!showFileOpening(`正在解析符号链接 → ${resolvedPath}…`)) return
    try {
      const probed = await inspectRepoContentEntry(fullName, branch, resolvedPath)
      if (!aliveRef.current) return
      setBusyMessage(null)
      if (probed.isDir) {
        setNavTarget({
          kind: "dir",
          navId: ++navSeqRef.current,
          targetFullName: fullName,
          targetBranch: branch,
          targetDir: resolvedPath,
          targetCanWrite: effectiveCanWrite,
          targetIsTag: isTagRef,
        })
      } else if (probed.entry) {
        await handleTapFile(probed.entry)
      }
    } catch (e: any) {
      if (aliveRef.current) {
        setBusyMessage(null)
        showToast("解析符号链接失败：" + String(e?.message || e), "error")
      }
    }
  }

  async function handleCreateNewFile() {
    if ((!branch && !isEmptyRepo) || !effectiveCanWrite) return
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
    setNavTarget({
      kind: "editor",
      navId: ++navSeqRef.current,
      file: { path: targetPath, sha: "", text: "" },
      isNew: true,
      readOnly: false,
    })
  }

  async function handleUploadFile(fromPhotos: boolean) {
    const commitBranch = branch || initialBranch || "main"
    if ((!branch && !isEmptyRepo) || !effectiveCanWrite) return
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

      let existingSha = entries.find((e) => e.type === "file" && e.path === targetPath)?.sha || null
      if (!existingSha && !isEmptyRepo && filename.includes("/")) {
        existingSha = await probeRepoFileSha(fullName, commitBranch, targetPath)
      }
      if (existingSha) {
        const overwrite = await Dialog.confirm({
          title: "覆盖远端同名文件？",
          message: `分支 ${commitBranch} 上已存在「${targetPath}」，继续上传将覆盖原文件并创建新提交。`,
          confirmLabel: "覆盖上传",
        })
        if (overwrite !== true) return
      }

      const msg = await Dialog.prompt({
        title: "上传提交消息",
        message: `提交到 ${commitBranch} · ${targetPath}`,
        defaultValue: existingSha ? `chore: update ${filename}` : `chore: upload ${filename}`,
        confirmLabel: "上传提交",
        cancelLabel: "取消",
      })
      if (!msg?.trim()) return
      setBusyMessage(`正在上传 ${filename}…`)
      checkAccount()
      await uploadRepoBinaryFile(fullName, {
        path: targetPath,
        branch: commitBranch,
        base64Content: base64,
        sha: existingSha || undefined,
        message: msg.trim(),
      })
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      showToast(`已上传 ${filename}`, "success")
      if (isEmptyRepo) {
        await initLoad()
      } else {
        await reloadDir(commitBranch, true)
      }
    } catch (e: any) {
      if (aliveRef.current) showToast("上传失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleRenameEntry(entry: GitHubContentEntry) {
    if (!effectiveCanWrite) return
    const nextPath = await Dialog.prompt({
      title: "重命名 / 移动远端文件",
      message: "输入完整新路径（基于仓库根目录）",
      defaultValue: entry.path,
      confirmLabel: "提交重命名",
      cancelLabel: "取消",
    })
    const clean = (nextPath || "").trim().replace(/^\/+|\/+$/g, "")
    if (!clean || clean === entry.path) return
    if (entries.some((e) => e.path === clean)) {
      showToast(`当前目录已存在同名项「${clean.split("/").pop()}」`, "warning")
      return
    }
    setBusyMessage(`正在重命名 ${entry.name}…`)
    try {
      checkAccount()
      await renameRepoFile(fullName, {
        oldPath: entry.path,
        newPath: clean,
        branch,
        oldSha: entry.sha,
        message: `chore: rename ${entry.path} to ${clean}`,
      })
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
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
      checkAccount()
      await deleteRepoFile(fullName, {
        path: entry.path,
        branch,
        sha: entry.sha,
        message: `chore: delete ${entry.path}`,
      })
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      showToast(`已删除 ${entry.name}`, "success")
      await reloadDir(branch, true)
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const folderTitle = isRoot ? "代码与文件" : dirPath.split("/").pop() || dirPath
  const refPickerValue = isTagRef ? `tag:${branch}` : `branch:${branch}`

  return (
    <List
      navigationTitle={folderTitle}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => isRoot && (error || !branch) ? initLoad() : reloadDir(branch, false)}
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
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content:
          navTarget?.kind === "editor" ? (
            <GitHubFileEditor
              key={`ed-${navTarget.navId}-${navTarget.file.path}:${navTarget.file.sha}:${navTarget.isNew}:${navTarget.readOnly}`}
              fullName={fullName}
              branch={branch || initialBranch || "main"}
              file={navTarget.file}
              isNew={navTarget.isNew}
              readOnly={navTarget.readOnly}
              isProtectedBranch={isProtectedCurrent}
              isTagRef={isTagRef}
              onClose={() => setNavTarget(null)}
              onSaved={() => {
                deleteRepoSnapshot(fullName)
                if (isEmptyRepo) void initLoad()
                else void reloadDir(branch, true)
              }}
            />
          ) : navTarget?.kind === "markdown" ? (
            <InlineMarkdownViewerPage
              key={`md-${navTarget.navId}-${navTarget.filePath}-${navTarget.anchor || ""}`}
              fullName={fullName}
              branch={branch}
              filePath={navTarget.filePath}
              preloadedHtml={navTarget.preloadedHtml}
              initialAnchor={navTarget.anchor}
              isPrivate={isPrivateRepo}
              canWrite={effectiveCanWrite}
              isProtectedBranch={isProtectedCurrent}
              isTagRef={isTagRef}
              onSaved={() => {
                deleteRepoSnapshot(fullName)
                void reloadDir(branch, true)
              }}
            />
          ) : navTarget?.kind === "history" ? (
            <RemoteCommitsPage
              key={`hist-${fullName}-${branch}-${navTarget.dirPath || "root"}`}
              fullName={fullName}
              branch={branch}
              filePath={navTarget.dirPath}
            />
          ) : navTarget?.kind === "dir" ? (
            <GitHubFilesPage
              key={`dir-${navTarget.navId}-${navTarget.targetFullName}-${navTarget.targetBranch}-${navTarget.targetDir}`}
              fullName={navTarget.targetFullName}
              initialBranch={navTarget.targetBranch}
              dirPath={navTarget.targetDir}
              knownBranches={navTarget.targetFullName === fullName ? branches : undefined}
              knownProtectedBranches={navTarget.targetFullName === fullName ? protectedBranches : undefined}
              isTagRef={navTarget.targetIsTag}
              canWrite={navTarget.targetCanWrite}
            />
          ) : (
            <Text />
          ),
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
      toolbar={
        !error && !loading && (branch || (isEmptyRepo && effectiveCanWrite)) ? (
          <Toolbar>
            {effectiveCanWrite ? (
              <ToolbarItem placement="topBarTrailing">
                <Menu title="新建" systemImage="plus">
                  <Button title="新建文本文件" systemImage="doc.badge.plus" action={() => void handleCreateNewFile()} />
                  <Button title="上传文件" systemImage="arrow.up.doc" action={() => void handleUploadFile(false)} />
                  <Button title="上传图片" systemImage="photo.badge.plus" action={() => void handleUploadFile(true)} />
                </Menu>
              </ToolbarItem>
            ) : null}
            {branch && !isEmptyRepo ? (
              <ToolbarItem placement="topBarTrailing">
                <Menu title="更多" systemImage="ellipsis">
                  <Button
                    title={isRoot ? "查看分支提交历史" : "查看当前目录历史"}
                    systemImage="clock.arrow.circlepath"
                    action={() => setNavTarget({ kind: "history", dirPath: dirPath || undefined })}
                  />
                  {!isRoot ? (
                    <Button
                      title="复制当前目录路径"
                      systemImage="folder"
                      action={async () => {
                        await Pasteboard.setString(dirPath)
                        showToast("已复制目录路径", "success")
                      }}
                    />
                  ) : null}
                  <Button
                    title="复制当前目录链接"
                    systemImage="link"
                    action={async () => {
                      try {
                        await Pasteboard.setString(repoTreeUrl(fullName, branch, dirPath))
                        showToast("已复制目录链接", "success")
                      } catch (e: any) {
                        showToast(String(e?.message || e), "error")
                      }
                    }}
                  />
                  <Button
                    title={`下载源码 ZIP（${branch}）`}
                    systemImage="arrow.down.circle"
                    action={() => void handleDownloadArchive()}
                  />
                </Menu>
              </ToolbarItem>
            ) : null}
          </Toolbar>
        ) : undefined
      }
    >
      {isRoot && branch ? (
        <Section>
          {branches.length > 0 || tags.length > 0 ? (
            <Picker
              title={isTagRef ? "标签快照" : "分支 / 标签"}
              value={refPickerValue}
              onChanged={(val: string) => {
                if (val === refPickerValue) return
                if (val.startsWith("tag:")) {
                  void reloadDir(val.slice(4), false, true)
                } else if (val.startsWith("branch:")) {
                  void reloadDir(val.slice(7), false, false)
                }
              }}
            >
              {branches.map((name) => (
                <Text key={`b-${name}`} tag={`branch:${name}`}>
                  {protectedBranches.includes(name) ? `${name}（保护）` : name}
                </Text>
              ))}
              {tags.map((t) => (
                <Text key={`t-${t.name}`} tag={`tag:${t.name}`}>
                  🏷️ {t.name}
                </Text>
              ))}
            </Picker>
          ) : null}
          <NavigationLink
            destination={
              <RepoCodeSearchPage fullName={fullName} branch={branch} canWrite={effectiveCanWrite} />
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

      {isTagRef ? (
        <Section>
          <HStack alignment="center" spacing={6}>
            <Image systemName="tag.fill" font={12} foregroundStyle={COLOR_ORANGE} />
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
              当前正在浏览标签「{branch}」的只读代码快照
            </Text>
          </HStack>
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>{error}</Text>
          <Button title="重新加载" action={() => void (isRoot ? initLoad() : reloadDir())} />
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
        ) : error && entries.length === 0 ? null : entries.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
            {isEmptyRepo
              ? effectiveCanWrite
                ? "该仓库尚未初始化任何文件，可点击右上角「+」新建或上传首个文件"
                : "该仓库为空，尚未初始化任何分支或文件"
              : "当前目录为空"}
          </Text>
        ) : (
          entries.map((entry) => {
            if (entry.type === "dir") {
              return (
                <HStack
                  key={entry.path}
                  alignment="center"
                  trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: [
                      <Button
                        title="目录链接"
                        tint={SWIPE.normal}
                        action={async () => {
                          try {
                            await Pasteboard.setString(repoTreeUrl(fullName, branch, entry.path))
                            showToast("已复制目录链接", "success")
                          } catch (e: any) {
                            showToast(String(e?.message || e), "error")
                          }
                        }}
                      />,
                      <Button
                        title="复制路径"
                        tint={SWIPE.normal}
                        action={async () => {
                          await Pasteboard.setString(entry.path)
                          showToast("已复制目录路径", "success")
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
                        knownProtectedBranches={protectedBranches}
                        isTagRef={isTagRef}
                        canWrite={resolvedCanWrite}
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

            if (entry.type === "submodule") {
              const subRepo = githubRepoFromRemoteUrl(entry.submoduleGitUrl || entry.htmlUrl || "")
              return (
                <Button
                  key={entry.path}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => void handleTapSubmodule(entry)}
                  trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: [
                      <Button
                        title="复制地址"
                        tint={SWIPE.normal}
                        action={async () => {
                          await Pasteboard.setString(entry.submoduleGitUrl || entry.htmlUrl || entry.path)
                          showToast("已复制子模块地址", "success")
                        }}
                      />,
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
                    <Image systemName="shippingbox.fill" font={16} foregroundStyle={COLOR_PURPLE} frame={{ width: 22 }} />
                    <VStack alignment="leading" spacing={2}>
                      <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {entry.name}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        子模块 · {subRepo || entry.sha.slice(0, 7)}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                  </HStack>
                </Button>
              )
            }

            if (entry.type === "symlink") {
              return (
                <Button
                  key={entry.path}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => void handleTapSymlink(entry)}
                  trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: [
                      <Button
                        title="复制路径"
                        tint={SWIPE.normal}
                        action={async () => {
                          await Pasteboard.setString(entry.path)
                          showToast("已复制路径", "success")
                        }}
                      />,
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
                    <Image systemName="link" font={15} foregroundStyle={COLOR_ACCENT} frame={{ width: 22 }} />
                    <VStack alignment="leading" spacing={2}>
                      <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {entry.name}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        符号链接{entry.target ? ` → ${entry.target}` : ""}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                  </HStack>
                </Button>
              )
            }

            const isMd = MD_EXT_RE.test(entry.path)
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
                      title={isTagRef ? "文件链接" : "Raw 链接"}
                      tint={SWIPE.normal}
                      action={async () => {
                        try {
                          const link = isTagRef
                            ? repoBlobUrl(fullName, branch, entry.path)
                            : rawFileUrl(fullName, branch, entry.path)
                          await Pasteboard.setString(link)
                          showToast(isTagRef ? "已复制文件链接" : "已复制 Raw 链接", "success")
                        } catch (e: any) {
                          showToast(String(e?.message || e), "error")
                        }
                      }}
                    />,
                    <Button
                      title="下载"
                      tint={SWIPE.alternate}
                      action={() => void handleDownloadFile(entry)}
                    />,
                    ...(isMd
                      ? [
                          <Button
                            title="源码"
                            tint={SWIPE.normal}
                            action={() => void openTextFileInEditor(entry.path)}
                          />,
                        ]
                      : []),
                    ...(effectiveCanWrite
                      ? [
                          <Button
                            title="重命名"
                            tint={SWIPE.alternate}
                            action={() => void handleRenameEntry(entry)}
                          />,
                          <Button
                            title="删除"
                            tint={SWIPE.destructive}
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

      {/* 子目录底部自动渲染当前目录的 README.md */}
      {!isRoot && (dirReadmeLoading || dirReadme) ? (
        <Section
          header={
            <HStack alignment="center" spacing={6}>
              <Image systemName="doc.text" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={13} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} textCase={null}>
                {dirReadme?.path.split("/").pop() || "README.md"}
              </Text>
              <Spacer />
              {dirReadme && dirReadmeHeadings.length > 0 ? (
                <Menu label={<Image systemName="list.bullet" font={13} foregroundStyle={COLOR_SECONDARY_LABEL} />}>
                  {dirReadmeHeadings.map((h, idx) => (
                    <Button
                      key={`${h.id}-${idx}`}
                      title={`${h.level === 2 ? "  " : h.level === 3 ? "    " : ""}${h.text}`}
                      action={() =>
                        setNavTarget({
                          kind: "markdown",
                          navId: ++navSeqRef.current,
                          filePath: dirReadme.path,
                          preloadedHtml: dirReadme.html,
                          anchor: h.id,
                        })
                      }
                    />
                  ))}
                </Menu>
              ) : null}
              {dirReadme ? (
                <Button
                  buttonStyle="plain"
                  action={() => void openTextFileInEditor(dirReadme.path)}
                >
                  <Image
                    systemName={effectiveCanWrite ? "pencil" : "doc.plaintext"}
                    font={13}
                    foregroundStyle={COLOR_SECONDARY_LABEL}
                  />
                </Button>
              ) : null}
            </HStack>
          }
        >
          {dirReadmeLoading && !dirReadme ? (
            <HStack spacing={8} padding={{ vertical: 4 }}>
              <ProgressView />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>读取目录说明…</Text>
            </HStack>
          ) : dirReadme ? (
            <GitHubReadmeWebView
              html={dirReadme.html}
              fullName={fullName}
              branch={branch}
              readmePath={dirReadme.path}
              isPrivate={isPrivateRepo}
              onImageTap={async (url) => {
                const clean = String(url || "").trim()
                if (!clean) return
                if (isPrivateRepo) {
                  const parsedRaw = parseRawGitHubRepoUrl(clean, fullName, branch)
                  if (parsedRaw) {
                    if (!showFileOpening("正在加载图片…")) return
                    try {
                      const dataUrl = await loadRepoImageDataUrl(fullName, parsedRaw.ref || branch, parsedRaw.path)
                      if (aliveRef.current) {
                        setBusyMessage(null)
                        setPreviewImage({ id: ++previewSeqRef.current, url: dataUrl })
                      }
                      return
                    } catch {
                      if (aliveRef.current) setBusyMessage(null)
                    }
                  }
                }
                setPreviewImage({ id: ++previewSeqRef.current, url: clean })
              }}
              onLinkTap={(url) => {
                const clean = String(url || "").trim()
                if (!clean || clean === "#") return
                if (/^mailto:/i.test(clean)) {
                  const addr = clean.replace(/^mailto:/i, "").split("?")[0]
                  void Pasteboard.setString(addr)
                  showToast(`已复制邮箱 ${addr}`, "success")
                  return
                }
                if (!/^https?:\/\//i.test(clean)) return
                if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(clean)
                }
              }}
              onCodeCopy={() => showToast("已复制代码", "success")}
              onAnchorCopy={() => showToast("已复制章节链接", "success")}
              onAnchorTap={(anchor) =>
                setNavTarget({
                  kind: "markdown",
                  navId: ++navSeqRef.current,
                  filePath: dirReadme.path,
                  preloadedHtml: dirReadme.html,
                  anchor,
                })
              }
            />
          ) : null}
        </Section>
      ) : null}
    </List>
  )
}
