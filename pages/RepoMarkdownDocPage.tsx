/**
 * pages/RepoMarkdownDocPage.tsx - 全屏沉浸式 Markdown 文档原生阅读页（v2.50）
 *
 * - 使用全屏可滚动 WebView（isScrollEnabled: true），支持页内 #锚点（如「支持的机型」「#lite」）与目录大纲实时平滑滚动定位；
 * - 支持传入 preloadedHtml 实现首页点击锚点 / 目录时 0ms 秒开；
 * - 完整支持代码块复制按钮、标题锚点复制、图片全屏预览、一键编辑/看源码，以及站内 /blob/、/tree/、/issues/new 模板原生打开。
 */

import {
  Button,
  HStack,
  Image,
  Menu,
  ProgressView,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
  type VirtualNode,
} from "scripting"
import { documentNavigation } from "../constants/theme"
import {
  createIssue,
  getRepoFileHtml,
  loadRepoImageDataUrl,
  loadRepoIssueTemplate,
  loadRepoTextFile,
} from "../api/githubApi"
import type { RemoteTextFile } from "../services/githubFileSession"
import { hasToken } from "../services/authStore"
import { deleteRepoSnapshot, getRepoSnapshot } from "../services/detailCache"
import { BusyOverlay } from "../components/BusyOverlay"
import { CreateIssueSheet } from "../components/CreateIssueSheet"
import {
  GitHubReadmeWebView,
  extractReadmeHeadings,
  parseGitHubBlobOrTreeUrl,
  parseRawGitHubRepoUrl,
} from "../components/GitHubReadmeWebView"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { parseGitHubShareInput, type GitHubRouteTarget } from "../utils/githubUrlRouter"
import {
  downloadAndPresentFile,
  extractDownloadFilename,
  isDirectDownloadUrl,
} from "../services/fileDownloader"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { GitHubFilesPage } from "./GitHubFilesPage"
import { GitHubItemDetailPage } from "./GitHubItemDetailPage"
import { GitHubWorkPage } from "./GitHubWorkPage"
import {
  COLOR_ACCENT,
  COLOR_BG,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|hei[cf]|tiff?|avif)$/i
const MD_EXT_RE = /\.(md|markdown|mdown|mkd)$/i

export function RepoMarkdownDocPage({
  fullName,
  branch,
  filePath,
  preloadedHtml,
  initialAnchor,
  isPrivate = false,
  canWrite = false,
  renderGitHubRoute,
}: {
  fullName: string
  branch: string
  filePath: string
  preloadedHtml?: string
  initialAnchor?: string
  isPrivate?: boolean
  canWrite?: boolean
  renderGitHubRoute?: (target: GitHubRouteTarget) => VirtualNode | null
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [html, setHtml] = useState<string | null>(preloadedHtml ?? null)
  const [loading, setLoading] = useState(!preloadedHtml)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const [issueDraft, setIssueDraft] = useState<{
    fullName: string
    navTitle: string
    title: string
    body: string
    guideText?: string
  } | null>(null)
  const [issueSaving, setIssueSaving] = useState(false)
  const [issueError, setIssueError] = useState<string | null>(null)
  const [scrollRequest, setScrollRequest] = useState<{ anchor: string; seq: number } | null>(null)
  const [navTarget, setNavTarget] = useState<
    | { kind: "md"; navId: number; fullName: string; branch: string; path: string; anchor?: string; isPrivate: boolean; canWrite: boolean }
    | { kind: "editor"; navId: number; fullName: string; branch: string; file: RemoteTextFile; readOnly: boolean; isCurrentDoc: boolean }
    | { kind: "tree"; fullName: string; branch: string; dirPath: string; canWrite: boolean }
    | { kind: "issue_or_pr"; fullName: string; number: number }
    | { kind: "work_list"; fullName: string; initialKind: 0 | 1 }
    | { kind: "route"; target: GitHubRouteTarget }
    | null
  >(null)

  const previewSeqRef = useRef(0)
  const navSeqRef = useRef(0)
  const scrollSeqRef = useRef(0)
  const issuePushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)

  const fileName = filePath.split("/").pop() || filePath
  const encodedBranch = (branch || "HEAD").split("/").map(encodeURIComponent).join("/")
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/")
  const isDefaultReadme = /^readme(?:\.[^/]+)?$/i.test(filePath)
  const webUrl = isDefaultReadme
    ? `https://github.com/${fullName}${initialAnchor ? `#${encodeURIComponent(initialAnchor)}` : ""}`
    : `https://github.com/${fullName}/blob/${encodedBranch}/${encodedPath}${initialAnchor ? `#${encodeURIComponent(initialAnchor)}` : ""}`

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
    if (preloadedHtml) {
      setHtml(preloadedHtml)
      setLoading(false)
    } else {
      void loadDoc()
    }
    return () => {
      aliveRef.current = false
      seqRef.current++
      if (issuePushTimerRef.current) clearTimeout(issuePushTimerRef.current)
    }
  }, [fullName, branch, filePath, preloadedHtml])

  const headings = useMemo(() => (html ? extractReadmeHeadings(html) : []), [html])
  const editableBranch =
    branch && branch !== "HEAD"
      ? branch
      : (getRepoSnapshot(fullName)?.repo?.defaultBranch || "")

  async function handleOpenSource(readOnlyOverride?: boolean) {
    setBusyMessage(`正在读取 ${fileName}…`)
    try {
      const targetRef = editableBranch || branch
      const loaded = await loadRepoTextFile(fullName, targetRef, filePath)
      if (!aliveRef.current) return
      const computedReadOnly = !editableBranch
        ? true
        : (readOnlyOverride ?? !(canWrite && hasToken()))
      setNavTarget({
        kind: "editor",
        navId: ++navSeqRef.current,
        fullName,
        branch: targetRef,
        file: loaded,
        readOnly: computedReadOnly,
        isCurrentDoc: true,
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取源文件失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleOpenIssueTemplate(target: {
    fullName: string
    template?: string
    title?: string
    body?: string
  }) {
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token 后新建 Issue", "warning")
      return
    }
    let navTitle = "新建 Issue"
    let title = target.title || ""
    let body = target.body || ""
    let guideText: string | undefined
    if (target.template) {
      setBusyMessage("正在加载 Issue 模板…")
      try {
        const ref = target.fullName.toLowerCase() === fullName.toLowerCase() ? (branch || undefined) : undefined
        const parsedTpl = await loadRepoIssueTemplate(target.fullName, target.template, ref)
        if (!aliveRef.current) return
        if (parsedTpl) {
          navTitle = parsedTpl.name || navTitle
          if (!title && parsedTpl.title) title = parsedTpl.title
          if (!body && parsedTpl.body) body = parsedTpl.body
          guideText = parsedTpl.guideText
        }
      } catch {
        // 模板不存在或读取失败时照常打开普通新建 Issue 表单
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
    }
    if (!aliveRef.current) return
    setIssueError(null)
    setIssueDraft({ fullName: target.fullName, navTitle, title, body, guideText })
  }

  async function handleCreateIssue(title: string, body: string) {
    if (!issueDraft || issueSaving) return
    setIssueSaving(true)
    setIssueError(null)
    try {
      const created = await createIssue(issueDraft.fullName, { title, body })
      if (!aliveRef.current) return
      const repoName = issueDraft.fullName
      deleteRepoSnapshot(repoName)
      setIssueDraft(null)
      showToast(`已创建 Issue #${created.number}`, "success")
      if (issuePushTimerRef.current) clearTimeout(issuePushTimerRef.current)
      issuePushTimerRef.current = setTimeout(() => {
        if (aliveRef.current) {
          setNavTarget({ kind: "issue_or_pr", fullName: repoName, number: created.number })
        }
      }, 320)
    } catch (e: any) {
      if (aliveRef.current) setIssueError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setIssueSaving(false)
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
    if (isDirectDownloadUrl(clean)) {
      const dlName = extractDownloadFilename(clean)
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
          navId: ++navSeqRef.current,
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
        setNavTarget({
          kind: "editor",
          navId: ++navSeqRef.current,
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

    const parsed = parseGitHubShareInput(clean)
    if (parsed) {
      switch (parsed.kind) {
        case "issues_new":
          await handleOpenIssueTemplate(parsed)
          return
        case "issues_list":
          setNavTarget({ kind: "work_list", fullName: parsed.fullName, initialKind: 0 })
          return
        case "pulls_list":
          setNavTarget({ kind: "work_list", fullName: parsed.fullName, initialKind: 1 })
          return
        case "issue_or_pr":
          setNavTarget({ kind: "issue_or_pr", fullName: parsed.fullName, number: parsed.number })
          return
        case "repo":
          if (
            renderGitHubRoute &&
            !/\/(?:blob|tree|raw|wiki|compare|pulls|issues)\b/i.test(clean) &&
            parsed.fullName.toLowerCase() !== fullName.toLowerCase()
          ) {
            setNavTarget({ kind: "route", target: parsed })
            return
          }
          break
        default:
          if (renderGitHubRoute) {
            setNavTarget({ kind: "route", target: parsed })
            return
          }
          break
      }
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
      sheet={{
        isPresented: issueDraft !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !issueSaving) {
            setIssueDraft(null)
            setIssueError(null)
          }
        },
        content: issueDraft ? (
          <CreateIssueSheet
            key={`${issueDraft.fullName}-${issueDraft.navTitle}-${issueDraft.title}`}
            navigationTitle={issueDraft.navTitle}
            initialTitle={issueDraft.title}
            initialBody={issueDraft.body}
            guideText={issueDraft.guideText}
            busy={issueSaving}
            error={issueError}
            onCancel={() => { setIssueDraft(null); setIssueError(null) }}
            onConfirm={(t, b) => void handleCreateIssue(t, b)}
          />
        ) : <></>,
      }}
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget?.kind === "md" ? (
          <RepoMarkdownDocPage
            key={`md-${navTarget.navId}-${navTarget.fullName}-${navTarget.path}-${navTarget.anchor || ""}`}
            fullName={navTarget.fullName}
            branch={navTarget.branch}
            filePath={navTarget.path}
            initialAnchor={navTarget.anchor}
            isPrivate={navTarget.isPrivate}
            canWrite={navTarget.canWrite}
            renderGitHubRoute={renderGitHubRoute}
          />
        ) : navTarget?.kind === "editor" ? (
          <GitHubFileEditor
            key={`editor-${navTarget.navId}-${navTarget.fullName}-${navTarget.file.path}-${navTarget.file.sha}`}
            fullName={navTarget.fullName}
            branch={navTarget.branch}
            file={navTarget.file}
            readOnly={navTarget.readOnly}
            onClose={() => setNavTarget(null)}
            onSaved={() => {
              deleteRepoSnapshot(navTarget.fullName)
              const shouldReload = navTarget.isCurrentDoc
              if (shouldReload) void loadDoc()
              showToast("文件已更新", "success")
            }}
          />
        ) : navTarget?.kind === "tree" ? (
          <GitHubFilesPage
            key={`${navTarget.fullName}-${navTarget.branch}-${navTarget.dirPath}`}
            fullName={navTarget.fullName}
            initialBranch={navTarget.branch}
            dirPath={navTarget.dirPath}
            canWrite={navTarget.canWrite}
          />
        ) : navTarget?.kind === "issue_or_pr" ? (
          <GitHubItemDetailPage
            key={`${navTarget.fullName}-${navTarget.number}`}
            fullName={navTarget.fullName}
            number={navTarget.number}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : undefined}
          />
        ) : navTarget?.kind === "work_list" ? (
          <GitHubWorkPage
            key={`${navTarget.fullName}-work-${navTarget.initialKind}`}
            fullName={navTarget.fullName}
            initialKind={navTarget.initialKind}
            canWrite={navTarget.fullName.toLowerCase() === fullName.toLowerCase() ? canWrite : false}
          />
        ) : navTarget?.kind === "route" && renderGitHubRoute ? (
          renderGitHubRoute(navTarget.target) ?? <Text />
        ) : <Text />,
      }}
      fullScreenCover={{
        isPresented: previewImage !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            setPreviewImage(null)
          }
        },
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
                    action={() => {
                      setScrollRequest({ anchor: h.id, seq: ++scrollSeqRef.current })
                    }}
                  />
                ))}
              </Menu>
            </ToolbarItem>
          ) : null}
          <ToolbarItem placement="topBarTrailing">
            <Menu title="更多" systemImage="ellipsis.circle">
              {canWrite && hasToken() && Boolean(editableBranch) ? (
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
                title="刷新文档"
                systemImage="arrow.clockwise"
                action={() => void loadDoc()}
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
          </ToolbarItem>
        </Toolbar>
      }
    >
      {loading && !html ? (
        <VStack alignment="center" spacing={10} padding={24} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <Spacer />
          <ProgressView />
          <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在读取 {filePath}…</Text>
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
          <Button buttonStyle="bordered" action={() => void loadDoc()}>
            <HStack alignment="center" spacing={5}>
              <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
              <Text font={13} fontWeight="medium">重新加载</Text>
            </HStack>
          </Button>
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
