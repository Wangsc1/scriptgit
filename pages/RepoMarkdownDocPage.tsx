/**
 * pages/RepoMarkdownDocPage.tsx - 仓库内 Markdown 文档原生阅读页（v2.49）
 *
 * 点击 README 中的相对文档链接（如 docs/LITE.md、docs/INSTALL.md#还原）时直接在 App 内打开，
 * 复用 GitHub 官方 HTML 渲染引擎（含代码块复制按钮、标题锚点复制、图片全屏预览与一键编辑/看源码）。
 */

import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  ProgressView,
  Section,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  getRepoFileHtml,
  loadRepoImageDataUrl,
  loadRepoTextFile,
} from "../api/githubApi"
import type { RemoteTextFile } from "../services/githubFileSession"
import { hasToken } from "../services/authStore"
import { BusyOverlay } from "../components/BusyOverlay"
import {
  GitHubReadmeWebView,
  extractReadmeHeadings,
  parseGitHubBlobOrTreeUrl,
  parseRawGitHubRepoUrl,
} from "../components/GitHubReadmeWebView"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { GitHubFilesPage } from "./GitHubFilesPage"
import { COLOR_ACCENT, COLOR_LABEL, COLOR_RED, COLOR_SECONDARY_LABEL } from "../constants/colors"

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|hei[cf]|tiff?|avif)$/i
const MD_EXT_RE = /\.(md|markdown|mdown|mkd)$/i

export function RepoMarkdownDocPage({
  fullName,
  branch,
  filePath,
  initialAnchor,
  isPrivate = false,
  canWrite = false,
  onOpenExternalGitHubLink,
}: {
  fullName: string
  branch: string
  filePath: string
  initialAnchor?: string
  isPrivate?: boolean
  canWrite?: boolean
  onOpenExternalGitHubLink?: (url: string) => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [html, setHtml] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const [editing, setEditing] = useState<{ fullName: string; branch: string; file: RemoteTextFile; readOnly: boolean; isCurrentDoc: boolean } | null>(null)
  const [navTarget, setNavTarget] = useState<
    | { kind: "md"; fullName: string; branch: string; path: string; anchor?: string; isPrivate: boolean; canWrite: boolean }
    | { kind: "tree"; fullName: string; branch: string; dirPath: string; canWrite: boolean }
    | null
  >(null)

  const previewSeqRef = useRef(0)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)

  const fileName = filePath.split("/").pop() || filePath
  const webUrl = `https://github.com/${fullName}/blob/${branch.split("/").map(encodeURIComponent).join("/")}/${filePath.split("/").map(encodeURIComponent).join("/")}${initialAnchor ? `#${encodeURIComponent(initialAnchor)}` : ""}`

  async function loadDoc() {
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
    void loadDoc()
    return () => {
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, branch, filePath])

  const headings = useMemo(() => (html ? extractReadmeHeadings(html) : []), [html])

  async function handleOpenSource(readOnlyOverride?: boolean) {
    setBusyMessage(`正在读取 ${fileName}…`)
    try {
      const loaded = await loadRepoTextFile(fullName, branch, filePath)
      if (!aliveRef.current) return
      setEditing({
        fullName,
        branch,
        file: loaded,
        readOnly: readOnlyOverride ?? !(canWrite && hasToken()),
        isCurrentDoc: true,
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取源文件失败：" + String(e?.message || e), "error")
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
        setBusyMessage("正在加载图片…")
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
    const blobOrTree = parseGitHubBlobOrTreeUrl(clean, fullName, branch)
    if (blobOrTree) {
      const sameRepo = blobOrTree.fullName.toLowerCase() === fullName.toLowerCase()
      if (blobOrTree.kind === "tree") {
        setNavTarget({
          kind: "tree",
          fullName: blobOrTree.fullName,
          branch: blobOrTree.ref,
          dirPath: blobOrTree.path,
          canWrite: sameRepo ? canWrite : false,
        })
        return
      }
      if (MD_EXT_RE.test(blobOrTree.path)) {
        setNavTarget({
          kind: "md",
          fullName: blobOrTree.fullName,
          branch: blobOrTree.ref,
          path: blobOrTree.path,
          anchor: blobOrTree.anchor,
          isPrivate: sameRepo ? isPrivate : false,
          canWrite: sameRepo ? canWrite : false,
        })
        return
      }
      if (IMAGE_EXT_RE.test(blobOrTree.path)) {
        setBusyMessage(`正在加载图片 ${blobOrTree.path.split("/").pop() || ""}…`)
        try {
          const dataUrl = await loadRepoImageDataUrl(blobOrTree.fullName, blobOrTree.ref, blobOrTree.path)
          if (aliveRef.current) {
            setBusyMessage(null)
            setPreviewImage({ id: ++previewSeqRef.current, url: dataUrl })
          }
          return
        } catch {
          if (aliveRef.current) setBusyMessage(null)
        }
      }
      setBusyMessage(`正在读取 ${blobOrTree.path.split("/").pop() || blobOrTree.path}…`)
      try {
        const loaded = await loadRepoTextFile(blobOrTree.fullName, blobOrTree.ref, blobOrTree.path)
        if (!aliveRef.current) return
        setEditing({
          fullName: blobOrTree.fullName,
          branch: blobOrTree.ref,
          file: loaded,
          readOnly: !(sameRepo && canWrite && hasToken()),
          isCurrentDoc: sameRepo && blobOrTree.ref === branch && blobOrTree.path === filePath,
        })
        return
      } catch (e: any) {
        if (aliveRef.current) showToast("读取文件失败：" + String(e?.message || e), "error")
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
    }
    if (onOpenExternalGitHubLink) {
      onOpenExternalGitHubLink(clean)
      return
    }
    if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
      void Safari.openURL(clean)
    }
  }

  return (
    <List
      navigationTitle={fileName}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={loadDoc}
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> }
          : undefined
      }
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
        content: navTarget?.kind === "md" ? (
          <RepoMarkdownDocPage
            key={`${navTarget.fullName}-${navTarget.branch}-${navTarget.path}-${navTarget.anchor || ""}`}
            fullName={navTarget.fullName}
            branch={navTarget.branch}
            filePath={navTarget.path}
            initialAnchor={navTarget.anchor}
            isPrivate={navTarget.isPrivate}
            canWrite={navTarget.canWrite}
            onOpenExternalGitHubLink={onOpenExternalGitHubLink}
          />
        ) : navTarget?.kind === "tree" ? (
          <GitHubFilesPage
            key={`${navTarget.fullName}-${navTarget.branch}-${navTarget.dirPath}`}
            fullName={navTarget.fullName}
            initialBranch={navTarget.branch}
            dirPath={navTarget.dirPath}
            canWrite={navTarget.canWrite}
          />
        ) : <Text />,
      }}
      fullScreenCover={{
        isPresented: previewImage !== null || editing !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            setPreviewImage(null)
            setEditing(null)
          }
        },
        content: editing ? (
          <GitHubFileEditor
            fullName={editing.fullName}
            branch={editing.branch}
            file={editing.file}
            readOnly={editing.readOnly}
            onClose={() => setEditing(null)}
            onSaved={() => {
              const shouldReload = editing.isCurrentDoc
              setEditing(null)
              if (shouldReload) void loadDoc()
              showToast("文件已更新", "success")
            }}
          />
        ) : previewImage ? (
          <ImageViewer
            key={previewImage.id}
            sessionId={previewImage.id}
            url={previewImage.url}
            onClose={() => setPreviewImage(null)}
          />
        ) : <></>,
      }}
      toolbar={{
        topBarTrailing: (
          <HStack alignment="center" spacing={12}>
            {headings.length > 0 ? (
              <Menu
                label={
                  <Image
                    systemName="list.bullet"
                    font={16}
                    fontWeight="medium"
                    foregroundStyle={COLOR_LABEL}
                  />
                }
              >
                {headings.map((h, idx) => (
                  <Button
                    key={`${h.id}-${idx}`}
                    title={`${h.level === 2 ? "  " : h.level === 3 ? "    " : ""}${h.text}`}
                    action={() => {
                      const base = webUrl.split("#")[0]
                      void Pasteboard.setString(`${base}#${encodeURIComponent(h.id)}`)
                      showToast(`已复制章节链接「${h.text}」`, "success")
                    }}
                  />
                ))}
              </Menu>
            ) : null}
            <Menu
              label={
                <Image
                  systemName="ellipsis.circle"
                  font={16}
                  fontWeight="medium"
                  foregroundStyle={COLOR_LABEL}
                />
              }
            >
              {canWrite && hasToken() ? (
                <Button
                  title="编辑文档"
                  systemImage="pencil"
                  action={() => void handleOpenSource(false)}
                />
              ) : null}
              <Button
                title="查看源码"
                systemImage="doc.plaintext"
                action={() => void handleOpenSource(true)}
              />
              <Button
                title="复制文档链接"
                systemImage="link"
                action={() => {
                  void Pasteboard.setString(webUrl)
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
            </Menu>
          </HStack>
        ),
      }}
    >
      <Section
        header={
          <HStack alignment="center" spacing={6}>
            <Image systemName="doc.text" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
            <Text font={13} fontWeight="medium" foregroundStyle={COLOR_SECONDARY_LABEL} textCase={null}>
              {filePath}
            </Text>
          </HStack>
        }
      >
        {loading && !html ? (
          <HStack spacing={8} padding={{ vertical: 4 }}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>读取文档…</Text>
          </HStack>
        ) : html ? (
          <GitHubReadmeWebView
            html={html}
            fullName={fullName}
            branch={branch}
            readmePath={filePath}
            initialAnchor={initialAnchor}
            isPrivate={isPrivate}
            onImageTap={(url) => void handleTapImage(url)}
            onLinkTap={(url) => void handleTapLink(url)}
            onCodeCopy={() => showToast("已复制代码", "success")}
            onAnchorCopy={() => showToast("已复制章节链接", "success")}
          />
        ) : error ? (
          <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
            <Text font={13} foregroundStyle={COLOR_RED}>读取失败：{error}</Text>
            <Button buttonStyle="bordered" action={() => void loadDoc()}>
              <HStack alignment="center" spacing={5}>
                <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
                <Text font={13} fontWeight="medium">重新加载</Text>
              </HStack>
            </Button>
          </VStack>
        ) : (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>文档为空</Text>
        )}
      </Section>
    </List>
  )
}
