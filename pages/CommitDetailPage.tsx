/**
 * pages/CommitDetailPage.tsx - 远端单次提交详情、逐文件 Diff、提交评论与历史快照查看（v2.61）
 *
 * - 支持「更改 / 文件 / 评论」三段切换
 * - 文件列表点击直接查看该提交时刻的完整文件源码（零页面循环依赖）
 * - 顶栏支持浏览该提交时刻的完整只读代码树、复制 SHA、在浏览器中打开
 * - 支持查看与发表提交评论（Commit Comments）
 */

import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { CHANGE, COMMIT_DIFF } from "../constants/diffColors"
import { ListBackdrop } from "../components/ListBackdrop"
import {
  addCommitComment,
  getRepo,
  getRepoCommit,
  listCommitComments,
  listRepoContents,
  loadRepoTextFile,
  type GitHubContentEntry,
} from "../api/githubApi"
import type {
  GitHubCommitComment,
  GitHubCommitDetail,
  GitHubCommitFile,
} from "../types/github"
import { BRANCH, paperNavigation } from "../constants/theme"
import { hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { DiffViewer } from "../components/DiffViewer"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { parseUnifiedPatchToFileDiff, type FileDiff } from "../utils/patchDiff"
import { commitBody, commitTitle, formatByteSize, relativeTime, shortOid } from "../utils/format"
import { resolvedGitAuthorAvatarUrl } from "../utils/github"
import { repoBlobUrl, repoTreeUrl } from "../utils/rawFileUrl"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type PatchView = "before" | "changes" | "after"

// GitHub 仅返回带上下文的补丁。切换左右侧时使用相应版本的行号，不能把补丁当完整文件。
function patchSide(diff: FileDiff, side: PatchView): FileDiff {
  if (side === "changes" || diff.binary || !diff.lines.length) return diff
  const before = side === "before"
  return {
    ...diff,
    lines: diff.lines
      .filter((line) => line.type !== (before ? "add" : "del"))
      .map((line) => line.type === "hunk" ? line : {
        type: "context" as const,
        content: line.content,
        newLineNo: before ? line.oldLineNo : line.newLineNo,
      }),
  }
}

function fileStatusMeta(status: GitHubCommitFile["status"]): { label: string; color: any } {
  switch (status) {
    case "added": return { label: "新增", color: CHANGE.added }
    case "removed": return { label: "删除", color: CHANGE.removed }
    case "renamed": return { label: "重命名", color: CHANGE.modified }
    default: return { label: "修改", color: CHANGE.modified }
  }
}

/** 轻量只读提交文件源码预览页（零循环依赖） */
function CommitSnapshotFilePage({
  fullName,
  sha,
  filePath,
}: {
  fullName: string
  sha: string
  filePath: string
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [content, setContent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const aliveRef = useRef(true)
  const reqSeqRef = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    const seq = ++reqSeqRef.current
    setLoading(true)
    setError(null)
    void loadRepoTextFile(fullName, sha, filePath)
      .then((loaded) => {
        if (!aliveRef.current || seq !== reqSeqRef.current) return
        if (loaded.text === null) {
          setError(loaded.readOnlyReason || "该文件为二进制或超大文件，不支持纯文本预览。")
        } else {
          setContent(loaded.text)
        }
      })
      .catch((e: any) => {
        if (aliveRef.current && seq === reqSeqRef.current) setError(String(e?.message || e))
      })
      .finally(() => {
        if (aliveRef.current && seq === reqSeqRef.current) setLoading(false)
      })
    return () => {
      aliveRef.current = false
      reqSeqRef.current++
    }
  }, [fullName, sha, filePath])

  const filename = filePath.split("/").pop() || filePath

  return (
    <List
      scrollContentBackground="hidden"
      background={<ListBackdrop />}
      tint={BRANCH.accent}
      navigationTitle={`${filename} @ ${shortOid(sha)}`}
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
      tabBarVisibility="hidden"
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
      toolbar={{
        topBarTrailing: (
          <Menu label={<Image systemName="ellipsis" font={16} foregroundStyle={COLOR_LABEL} />}>
            {content != null ? (
              <Button
                title="复制全部源码"
                systemImage="doc.on.doc"
                action={async () => {
                  await Pasteboard.setString(content)
                  showToast("已复制文件源码", "success")
                }}
              />
            ) : null}
            <Button
              title="在浏览器中打开"
              systemImage="safari"
              action={() => {
                const url = repoBlobUrl(fullName, sha, filePath)
                if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(url)
                }
              }}
            />
          </Menu>
        ),
      }}
    >
      <Section header={<Text>{filePath}</Text>}>
        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在读取快照…</Text>
          </HStack>
        ) : error ? (
          <Text foregroundStyle={COLOR_RED}>{error}</Text>
        ) : (
          <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_LABEL}>
            {content || "(空文件)"}
          </Text>
        )}
      </Section>
    </List>
  )
}

/** 轻量只读提交代码树浏览器（零循环依赖） */
function CommitSnapshotTreePage({
  fullName,
  sha,
  dirPath = "",
}: {
  fullName: string
  sha: string
  dirPath?: string
}) {
  const [items, setItems] = useState<GitHubContentEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [navChild, setNavChild] = useState<
    | { kind: "dir"; path: string }
    | { kind: "file"; path: string }
    | null
  >(null)
  const aliveRef = useRef(true)
  const reqSeqRef = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    const seq = ++reqSeqRef.current
    setLoading(true)
    setError(null)
    void listRepoContents(fullName, sha, dirPath)
      .then((list) => {
        if (aliveRef.current && seq === reqSeqRef.current) setItems(list)
      })
      .catch((e: any) => {
        if (aliveRef.current && seq === reqSeqRef.current) setError(String(e?.message || e))
      })
      .finally(() => {
        if (aliveRef.current && seq === reqSeqRef.current) setLoading(false)
      })
    return () => {
      aliveRef.current = false
      reqSeqRef.current++
    }
  }, [fullName, sha, dirPath])

  return (
    <List
      scrollContentBackground="hidden"
      background={<ListBackdrop />}
      tint={BRANCH.accent}
      navigationTitle={dirPath ? dirPath.split("/").pop() || dirPath : `代码树 @ ${shortOid(sha)}`}
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
      tabBarVisibility="hidden"
      navigationDestination={{
        isPresented: navChild !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavChild(null) },
        content: navChild?.kind === "dir" ? (
          <CommitSnapshotTreePage
            key={`tree-${sha}-${navChild.path}`}
            fullName={fullName}
            sha={sha}
            dirPath={navChild.path}
          />
        ) : navChild?.kind === "file" ? (
          <CommitSnapshotFilePage
            key={`file-${sha}-${navChild.path}`}
            fullName={fullName}
            sha={sha}
            filePath={navChild.path}
          />
        ) : <Text />,
      }}
      toolbar={{
        topBarTrailing: (
          <Button
            title="浏览器打开"
            systemImage="safari"
            action={() => {
              const url = repoTreeUrl(fullName, sha, dirPath)
              if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                void Safari.openURL(url)
              }
            }}
          />
        ),
      }}
    >
      {error ? (
        <Section><Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text></Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载目录…</Text>
          </HStack>
        </Section>
      ) : items.length === 0 ? (
        <Section><Text foregroundStyle={COLOR_SECONDARY_LABEL}>目录为空</Text></Section>
      ) : (
        <Section header={<Text>{dirPath || "/"}（只读快照 {shortOid(sha)}）</Text>}>
          {items.map((item) => (
            <Button
              key={item.path}
              buttonStyle="plain"
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              action={() => {
                if (item.type === "dir") {
                  setNavChild({ kind: "dir", path: item.path })
                } else if (item.type === "submodule") {
                  const targetUrl = item.submoduleGitUrl || item.htmlUrl || ""
                  void Dialog.alert({
                    title: `Git 子模块：${item.name}`,
                    message: targetUrl
                      ? `指向外部仓库：${targetUrl}\n提交引用：${shortOid(item.sha)}`
                      : `子模块提交引用：${shortOid(item.sha)}`,
                  })
                } else {
                  setNavChild({ kind: "file", path: item.path })
                }
              }}
            >
              <HStack alignment="center" spacing={8}>
                <Image
                  systemName={
                    item.type === "dir"
                      ? "folder.fill"
                      : item.type === "submodule"
                        ? "shippingbox.fill"
                        : "doc.text"
                  }
                  font={14}
                  foregroundStyle={
                    item.type === "dir"
                      ? COLOR_ACCENT
                      : item.type === "submodule"
                        ? COLOR_ORANGE
                        : COLOR_SECONDARY_LABEL
                  }
                />
                <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>{item.name}</Text>
                <Spacer />
                {item.type === "submodule" ? (
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    @ {shortOid(item.sha)}
                  </Text>
                ) : item.type !== "dir" && item.size > 0 ? (
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    {formatByteSize(item.size)}
                  </Text>
                ) : null}
                {item.type !== "submodule" ? (
                  <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                ) : null}
              </HStack>
            </Button>
          ))}
        </Section>
      )}
    </List>
  )
}

export function CommitDetailPage({
  fullName,
  sha,
  onClose,
}: {
  fullName: string
  sha: string
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [detail, setDetail] = useState<GitHubCommitDetail | null>(null)
  const [comments, setComments] = useState<GitHubCommitComment[]>([])
  const [patchView, setPatchView] = useState<PatchView>("changes")
  const [mode, setMode] = useState<"changes" | "files" | "comments">("changes")
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const [snapshotTarget, setSnapshotTarget] = useState<
    | { kind: "tree" }
    | { kind: "file"; path: string }
    | null
  >(null)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)
  const previewSeqRef = useRef(0)

  async function load() {
    const seq = ++seqRef.current
    setError(null)
    try {
      const [next, commentList] = await Promise.all([
        getRepoCommit(fullName, sha),
        listCommitComments(fullName, sha).catch(() => [] as GitHubCommitComment[]),
      ])
      if (aliveRef.current && seq === seqRef.current) {
        setDetail(next)
        setComments(commentList)
      }
    } catch (e: any) {
      if (aliveRef.current && seq === seqRef.current) setError(String(e?.message || e))
    }
  }

  const [isArchived, setIsArchived] = useState<boolean>(() =>
    Boolean(getRepoSnapshot(fullName)?.repo?.archived)
  )

  useEffect(() => {
    aliveRef.current = true
    void load()
    const snap = getRepoSnapshot(fullName)?.repo
    setIsArchived(Boolean(snap?.archived))
    let repoCancelled = false
    if (!snap && hasToken()) {
      void getRepo(fullName)
        .then((repo) => {
          if (!repoCancelled && aliveRef.current) {
            setIsArchived(Boolean(repo.archived))
          }
        })
        .catch(() => {})
    }
    return () => {
      repoCancelled = true
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, sha])

  const canPostCommitComment = hasToken() && !isArchived

  async function handleAddComment() {
    if (!detail || !canPostCommitComment) return
    const text = await Dialog.prompt({
      title: `评论提交 ${shortOid(detail.sha)}`,
      message: "输入提交评论（支持 Markdown）",
      placeholder: "写下你的看法或建议…",
    })
    if (!text?.trim()) return
    setBusyMessage("正在发送提交评论…")
    try {
      const created = await addCommitComment(fullName, detail.sha, text.trim())
      if (!aliveRef.current) return
      setComments((prev) => [...prev, created])
      setMode("comments")
      showToast("提交评论已发送", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("发送失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const parsedDiffs = useMemo(
    () => (detail ? detail.files.map((f) => ({ file: f, diff: parseUnifiedPatchToFileDiff(f) })) : []),
    [detail]
  )

  const displayedDiffs = useMemo(() => parsedDiffs.map(({ file, diff }) => ({
    file, diff: patchSide(diff, patchView),
  })), [parsedDiffs, patchView])
  const body = detail ? commitBody(detail.message) : ""

  return (
    <List
      scrollContentBackground="hidden"
      background={<ListBackdrop />}
      tint={BRANCH.accent}
      navigationTitle="提交详情"
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
      tabBarVisibility="hidden"
      refreshable={load}
      overlay={busyMessage ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> } : undefined}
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
      navigationDestination={{
        isPresented: snapshotTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setSnapshotTarget(null) },
        content: snapshotTarget?.kind === "tree" && detail ? (
          <CommitSnapshotTreePage key={`root-tree-${detail.sha}`} fullName={fullName} sha={detail.sha} />
        ) : snapshotTarget?.kind === "file" && detail ? (
          <CommitSnapshotFilePage key={`root-file-${detail.sha}-${snapshotTarget.path}`} fullName={fullName} sha={detail.sha} filePath={snapshotTarget.path} />
        ) : <Text />,
      }}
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
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: detail ? (
          <Menu title="更多" systemImage="ellipsis">
            <Button
              title="浏览此提交时刻代码树"
              systemImage="folder"
              action={() => setSnapshotTarget({ kind: "tree" })}
            />
            {canPostCommitComment ? (
              <Button
                title="发表提交评论"
                systemImage="bubble.left.and.bubble.right"
                action={() => void handleAddComment()}
              />
            ) : null}
            <Button
              title="复制完整 SHA"
              systemImage="doc.on.doc"
              action={async () => {
                await Pasteboard.setString(detail.sha)
                showToast("已复制 " + shortOid(detail.sha), "success")
              }}
            />
            {detail.htmlUrl ? (
              <Button
                title="在浏览器中打开"
                systemImage="safari"
                action={() => {
                  if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                    void Safari.openURL(detail.htmlUrl)
                  }
                }}
              />
            ) : null}
          </Menu>
        ) : undefined,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : !detail ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载提交详情…</Text>
          </HStack>
        </Section>
      ) : (
        <>
          <Section>
            <VStack alignment="leading" spacing={9} padding={{ vertical: 6 }}
              listRowBackground={<RoundedRectangle cornerRadius={21} fill={BRANCH.surface} />}>
              <HStack spacing={6}>
                <Text font={12} fontDesign="monospaced" foregroundStyle={BRANCH.accent}
                  padding={{ horizontal: 8, vertical: 3 }} background={<RoundedRectangle cornerRadius={7} fill={BRANCH.wash} />}>
                  {shortOid(detail.sha)}
                </Text>
                <Text font={12} foregroundStyle={BRANCH.muted} lineLimit={1}>{fullName}</Text>
              </HStack>
              <Text font={18} fontWeight="bold" foregroundStyle={BRANCH.ink}>
                {commitTitle(detail.message) || "(无提交信息)"}
              </Text>
              {body ? (
                <Text font="subheadline" foregroundStyle={COLOR_LABEL}>
                  {body}
                </Text>
              ) : null}
              <Text font={11} fontDesign="monospaced" foregroundStyle={BRANCH.muted}>
                完整 ID：{detail.sha}
              </Text>
              <HStack alignment="center" spacing={5}>
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>作者：</Text>
                <AvatarView
                  url={resolvedGitAuthorAvatarUrl(detail.authorEmail, detail.authorAvatarUrl)}
                  size={15}
                />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                  {detail.authorLogin || detail.authorName}
                  {detail.authorEmail ? ` <${detail.authorEmail}>` : ""}
                </Text>
              </HStack>
              <HStack alignment="center" spacing={8}>
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {detail.date ? new Date(detail.date).toLocaleString() : ""}
                </Text>
                <Spacer />
                <Text font="caption" fontWeight="semibold" foregroundStyle={COMMIT_DIFF.addFg}>
                  +{detail.stats.additions}
                </Text>
                <Text font="caption" fontWeight="semibold" foregroundStyle={COMMIT_DIFF.delFg}>
                  -{detail.stats.deletions}
                </Text>
              </HStack>
            </VStack>
          </Section>

          <Section>
            <FilledSegmentedControl
              value={mode}
              options={[
                { value: "changes" as const, title: "更改" },
                { value: "files" as const, title: `文件（${detail.files.length}）` },
                { value: "comments" as const, title: `评论（${comments.length}）` },
              ]}
              onChanged={setMode}
            />
          </Section>

          {detail.files.length >= 3000 ? (
            <Section>
              <Button title="已达 3000 文件上限，在 GitHub 核对"
                action={() => void Safari.openURL(detail.htmlUrl || `https://github.com/${fullName}/commit/${sha}`)} />
            </Section>
          ) : null}
          {mode === "changes" && parsedDiffs.some(({ diff }) => diff.lines.length > 0) ? (
            <Section header={<Text font={12} foregroundStyle={BRANCH.muted}>补丁片段 · {detail.files.length} 个文件</Text>}>
              <FilledSegmentedControl
                value={patchView}
                options={[
                  { value: "before" as const, title: "原内容" },
                  { value: "changes" as const, title: "改动项" },
                  { value: "after" as const, title: "新内容" },
                ]}
                onChanged={setPatchView}
              />
            </Section>
          ) : null}

          {mode === "changes" ? (
            parsedDiffs.length === 0 ? (
              <Section>
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>本次提交没有文件改动</Text>
              </Section>
            ) : (
              displayedDiffs.map(({ file, diff }) => (
                <Section
                  key={file.filename}
                  header={
                    <HStack alignment="center" spacing={6}>
                      <Image systemName="chevron.left.forwardslash.chevron.right" font={13} foregroundStyle={BRANCH.blue} />
                      <Text font={13} fontWeight="semibold" foregroundStyle={BRANCH.ink} lineLimit={2}>
                        {file.previousFilename ? `${file.previousFilename} → ${file.filename}` : file.filename}
                      </Text>
                      <Spacer />
                      {file.additions > 0 ? (
                        <Text font="caption" foregroundStyle={CHANGE.added}>+{file.additions}</Text>
                      ) : null}
                      {file.deletions > 0 ? (
                        <Text font="caption" foregroundStyle={CHANGE.removed}>-{file.deletions}</Text>
                      ) : null}
                    </HStack>
                  }
                >
                  {patchView === "before" && diff.isNewFile ? (
                    <Text font="caption" foregroundStyle={BRANCH.muted}>新增文件，没有原内容</Text>
                  ) : patchView === "after" && diff.isDeletedFile ? (
                    <Text font="caption" foregroundStyle={BRANCH.muted}>文件已删除，没有新内容</Text>
                  ) : diff.binary ? (
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>二进制文件变更</Text>
                  ) : diff.lines.length === 0 ? (
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {diff.truncated ? "改动过大，GitHub API 省略了详细补丁" : "无文本行差异"}
                    </Text>
                  ) : (
                    <DiffViewer key={`${file.filename}:${patchView}`} diff={diff} compact branchStyle />
                  )}
                </Section>
              ))
            )
          ) : mode === "files" ? (
            <Section header={<Text>改动文件（点击查看此提交时刻的完整源码）</Text>}>
              {detail.files.map((file) => {
                const st = fileStatusMeta(file.status)
                const canView = file.status !== "removed"
                return (
                  <Button
                    key={file.filename}
                    buttonStyle="plain"
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    disabled={!canView}
                    action={() => {
                      if (canView) setSnapshotTarget({ kind: "file", path: file.filename })
                    }}
                  >
                    <HStack alignment="center" spacing={8}>
                      <Image systemName="doc.text" font={14} foregroundStyle={st.color} />
                      <VStack alignment="leading" spacing={2}>
                        <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                          {file.filename}
                        </Text>
                        <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                          {st.label} · +{file.additions} / -{file.deletions}
                        </Text>
                      </VStack>
                      <Spacer />
                      {canView ? (
                        <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                      ) : null}
                    </HStack>
                  </Button>
                )
              })}
            </Section>
          ) : (
            <Section header={<Text>提交评论（{comments.length}）</Text>}>
              {comments.length === 0 ? (
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无提交评论</Text>
              ) : (
                comments.map((c) => (
                  <VStack key={c.id} alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                    <HStack alignment="center" spacing={6}>
                      <AvatarView url={c.author.avatarUrl} size={18} />
                      <Text font={13} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                        {c.author.login}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {relativeTime(c.createdAt)}
                      </Text>
                    </HStack>
                    {c.path ? (
                      <Text font={11} fontDesign="monospaced" foregroundStyle={COLOR_ACCENT}>
                        {c.path}{c.line ? `:${c.line}` : ""}
                      </Text>
                    ) : null}
                    <GitHubMarkdown
                      content={c.body}
                      fullName={fullName}
                      onImageTap={(u) => setPreviewImage({ id: ++previewSeqRef.current, url: u })}
                    />
                  </VStack>
                ))
              )}
              {canPostCommitComment ? (
                <Button
                  title="发表提交评论"
                  systemImage="plus.bubble"
                  action={() => void handleAddComment()}
                />
              ) : null}
            </Section>
          )}
        </>
      )}
    </List>
  )
}
