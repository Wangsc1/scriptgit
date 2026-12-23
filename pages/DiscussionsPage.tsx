/**
 * pages/DiscussionsPage.tsx - GitHub Discussions 社区讨论完整交互页（v2.63）
 *
 * - 列表页：支持按分类筛选、发起新讨论（独立 useObservableField 弹窗）、requestSeq 防竞态、延后导航防 Sheet 动画冲突
 * - 详情页：支持点赞、二级嵌套回复、标记最佳答案（仅维护者/作者）、归档仓库只读保护
 */

import {
  Button,
  Capsule,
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
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type {
  GitHubDiscussionCategory,
  GitHubDiscussionComment,
  GitHubDiscussionDetail,
  GitHubDiscussionSummary,
} from "../types/github"
import {
  addDiscussionComment,
  createRepoDiscussion,
  getRepo,
  getRepoDiscussion,
  listRepoDiscussionCategories,
  listRepoDiscussions,
  markDiscussionCommentAsAnswer,
  toggleDiscussionUpvote,
} from "../api/githubApi"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useObservableField } from "../hooks/useObservableField"
import { useToast } from "../hooks/useToast"
import { relativeTime } from "../utils/format"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function CreateDiscussionSheet({
  categories,
  initialCategoryId,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  categories: GitHubDiscussionCategory[]
  initialCategoryId: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (categoryId: string, title: string, body: string) => void
}) {
  const [categoryId, setCategoryId] = useState(initialCategoryId || categories[0]?.id || "")
  const titleField = useObservableField("")
  const bodyField = useObservableField("")

  useEffect(() => {
    if (!categoryId && categories[0]?.id) setCategoryId(categories[0].id)
  }, [categories])

  return (
    <FormSheet
      navigationTitle="发起新讨论"
      confirmTitle={busy ? "发布中…" : "发布"}
      confirmDisabled={busy || !categoryId || !titleField.hasValidText || !bodyField.hasValidText}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm(categoryId, titleField.getValue().trim(), bodyField.getValue().trim())
      }
    >
      <Section header={<Text>分类与标题</Text>}>
        {categories.length > 0 ? (
          <Picker title="讨论分类" value={categoryId} onChanged={setCategoryId}>
            {categories.map((cat) => (
              <Text key={cat.id} tag={cat.id}>
                {cat.name}{cat.isAnswerable ? "（问答）" : ""}
              </Text>
            ))}
          </Picker>
        ) : null}
        <FormRow label="标题" observable={titleField.obs} prompt="简明描述你的话题" />
      </Section>
      <Section header={<Text>正文（支持 Markdown）</Text>}>
        <FormRow
          label="内容"
          observable={bodyField.obs}
          prompt="详细说明背景、问题或想法…"
          multiline
        />
      </Section>
    </FormSheet>
  )
}

function DiscussionDetailPage({
  fullName,
  number,
  isArchived,
  canRepoWrite,
  onSummaryPatch,
}: {
  fullName: string
  number: number
  isArchived: boolean
  canRepoWrite: boolean
  onSummaryPatch?: (patch: Partial<GitHubDiscussionSummary>) => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [detail, setDetail] = useState<GitHubDiscussionDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const previewSeqRef = useRef(0)
  const reqSeqRef = useRef(0)
  const aliveRef = useRef(true)
  const pendingUpvotesRef = useRef<Set<string>>(new Set())

  const canInteract = hasToken() && !isArchived
  const currentLogin = (getVerifiedUser()?.login || "").toLowerCase()
  const canMarkAnswer = Boolean(
    canInteract &&
      detail &&
      !detail.closed &&
      (canRepoWrite || (currentLogin && detail.author.login.toLowerCase() === currentLogin))
  )

  async function load() {
    if (!hasToken()) {
      setLoading(false)
      setError(null)
      return
    }
    const seq = ++reqSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await getRepoDiscussion(fullName, number)
      if (aliveRef.current && seq === reqSeqRef.current) setDetail(res)
    } catch (e: any) {
      if (aliveRef.current && seq === reqSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqSeqRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    setDetail(null)
    void load()
    return () => {
      aliveRef.current = false
      reqSeqRef.current++
    }
  }, [fullName, number])

  async function handleToggleDiscussionUpvote() {
    if (!detail || !canInteract) return
    const lockKey = `disc:${detail.id}`
    if (pendingUpvotesRef.current.has(lockKey)) return
    pendingUpvotesRef.current.add(lockKey)
    try {
      const res = await toggleDiscussionUpvote(detail.id, Boolean(detail.viewerHasUpvoted))
      if (!aliveRef.current) return
      setDetail((prev) =>
        prev
          ? { ...prev, upvoteCount: res.upvoteCount, viewerHasUpvoted: res.viewerHasUpvoted }
          : prev
      )
      onSummaryPatch?.({
        upvoteCount: res.upvoteCount,
        viewerHasUpvoted: res.viewerHasUpvoted,
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("点赞操作失败：" + String(e?.message || e), "error")
    } finally {
      pendingUpvotesRef.current.delete(lockKey)
    }
  }

  async function handleToggleCommentUpvote(comment: GitHubDiscussionComment) {
    if (!detail || !canInteract) return
    const lockKey = `comment:${comment.id}`
    if (pendingUpvotesRef.current.has(lockKey)) return
    pendingUpvotesRef.current.add(lockKey)
    try {
      const res = await toggleDiscussionUpvote(comment.id, Boolean(comment.viewerHasUpvoted))
      if (!aliveRef.current) return
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              comments: prev.comments.map((c) =>
                c.id === comment.id
                  ? { ...c, upvoteCount: res.upvoteCount, viewerHasUpvoted: res.viewerHasUpvoted }
                  : c
              ),
            }
          : prev
      )
    } catch (e: any) {
      if (aliveRef.current) showToast("点赞评论失败：" + String(e?.message || e), "error")
    } finally {
      pendingUpvotesRef.current.delete(lockKey)
    }
  }

  async function handleReply(replyToComment?: GitHubDiscussionComment) {
    if (!detail || !canInteract) return
    const text = await Dialog.prompt({
      title: replyToComment ? `回复 @${replyToComment.author.login}` : `回复讨论 #${detail.number}`,
      placeholder: "输入 Markdown 回复内容",
      confirmLabel: "发送",
      cancelLabel: "取消",
    })
    if (!text?.trim()) return
    setBusyMessage("正在发送回复…")
    try {
      const created = await addDiscussionComment(detail.id, text, replyToComment?.id)
      if (!aliveRef.current) return
      if (replyToComment) {
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                commentsCount: prev.commentsCount + 1,
                comments: prev.comments.map((c) =>
                  c.id === replyToComment.id
                    ? {
                        ...c,
                        replies: [
                          ...(c.replies || []),
                          {
                            id: created.id,
                            body: created.body,
                            author: created.author,
                            createdAt: created.createdAt,
                          },
                        ],
                      }
                    : c
                ),
              }
            : prev
        )
      } else {
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                commentsCount: prev.commentsCount + 1,
                comments: [...prev.comments, created],
              }
            : prev
        )
      }
      onSummaryPatch?.({ commentsCount: (detail.commentsCount || 0) + 1 })
      showToast("回复已发送", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("回复失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleMarkAnswer(comment: GitHubDiscussionComment) {
    if (!detail || !canMarkAnswer) return
    const ok = await Dialog.confirm({
      title: "标记为最佳回答？",
      message: `将 @${comment.author.login} 的回复标记为本问答的最佳答案。`,
      confirmLabel: "标记最佳答案",
    })
    if (ok !== true) return
    setBusyMessage("正在标记最佳答案…")
    try {
      await markDiscussionCommentAsAnswer(comment.id)
      if (!aliveRef.current) return
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              answered: true,
              comments: prev.comments.map((c) => ({ ...c, isAnswer: c.id === comment.id })),
            }
          : prev
      )
      onSummaryPatch?.({ answered: true })
      showToast("已标记为最佳答案", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("标记失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle={`讨论 #${number}`}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load()}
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
        topBarTrailing: detail && canInteract && !detail.closed ? (
          <Button title="回复" action={() => void handleReply()} />
        ) : undefined,
      }}
    >
      {!hasToken() ? (
        <Section>
          <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
            <HStack alignment="center" spacing={6}>
              <Image systemName="key.fill" font={14} foregroundStyle={COLOR_ACCENT} />
              <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                需要配置 GitHub Token
              </Text>
            </HStack>
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              查看与回复 Discussions 需要配置 GitHub Token（GraphQL 接口要求鉴权），请先前往「设置」页配置。
            </Text>
          </VStack>
        </Section>
      ) : error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : loading || !detail ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载讨论内容…</Text>
          </HStack>
        </Section>
      ) : (
        <>
          <Section>
            <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
              <Text font="headline" foregroundStyle={COLOR_LABEL}>{detail.title}</Text>
              <HStack alignment="center" spacing={7}>
                <ZStack alignment="center" background={<Capsule fill={SOFT_BG.purple} />} fixedSize>
                  <Text font={11} fontWeight="semibold" foregroundStyle={COLOR_PURPLE} padding={{ horizontal: 8, vertical: 3 }}>
                    {detail.categoryName}
                  </Text>
                </ZStack>
                {detail.answered ? (
                  <ZStack alignment="center" background={<Capsule fill={SOFT_BG.green} />} fixedSize>
                    <Text font={11} fontWeight="semibold" foregroundStyle={COLOR_GREEN} padding={{ horizontal: 8, vertical: 3 }}>
                      已解答
                    </Text>
                  </ZStack>
                ) : null}
                <AvatarView url={detail.author.avatarUrl} size={17} />
                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                  {detail.author.login} · {relativeTime(detail.createdAt)}
                </Text>
              </HStack>
              <HStack alignment="center" spacing={10}>
                <Button
                  buttonStyle="plain"
                  disabled={!canInteract}
                  action={() => void handleToggleDiscussionUpvote()}
                >
                  <ZStack
                    alignment="center"
                    background={<Capsule fill={detail.viewerHasUpvoted ? SOFT_BG.blue : SOFT_BG.gray} />}
                    fixedSize
                  >
                    <HStack alignment="center" spacing={4} padding={{ horizontal: 10, vertical: 4 }}>
                      <Image
                        systemName={detail.viewerHasUpvoted ? "arrowtriangle.up.fill" : "arrowtriangle.up"}
                        font={11}
                        foregroundStyle={detail.viewerHasUpvoted ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                      />
                      <Text
                        font={12}
                        fontWeight="semibold"
                        foregroundStyle={detail.viewerHasUpvoted ? COLOR_ACCENT : COLOR_LABEL}
                      >
                        {detail.upvoteCount ?? 0}
                      </Text>
                    </HStack>
                  </ZStack>
                </Button>
                <Spacer />
                {detail.url ? (
                  <Button
                    buttonStyle="plain"
                    action={() => {
                      if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                        void Safari.openURL(detail.url)
                      }
                    }}
                  >
                    <Text font={12} foregroundStyle={COLOR_ACCENT}>在 GitHub 打开</Text>
                  </Button>
                ) : null}
              </HStack>
            </VStack>
          </Section>

          <Section header={<Text>正文</Text>}>
            {detail.body.trim() ? (
              <GitHubMarkdown
                content={detail.body}
                fullName={fullName}
                onImageTap={(u) => setPreviewImage({ id: ++previewSeqRef.current, url: u })}
              />
            ) : (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>无正文说明</Text>
            )}
          </Section>

          <Section
            header={
              <HStack alignment="center">
                <Text>回复（{detail.comments.length}{detail.partialReplies ? "+" : ""}）</Text>
                <Spacer />
                {canInteract && !detail.closed ? (
                  <Button title="回复" action={() => void handleReply()} />
                ) : null}
              </HStack>
            }
          >
            {detail.partialReplies ? (
              <Button title="仅展示前 100 条评论及各前 50 条回复，查看完整讨论"
                action={() => void Safari.openURL(detail.url || `https://github.com/${fullName}/discussions/${number}`)} />
            ) : null}
            {detail.comments.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无回复</Text>
            ) : (
              detail.comments.map((c) => (
                <VStack key={c.id} alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                  <HStack alignment="center" spacing={6}>
                    <AvatarView url={c.author.avatarUrl} size={18} />
                    <Text font="caption" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>{c.author.login}</Text>
                    {c.isAnswer ? (
                      <ZStack alignment="center" background={<Capsule fill={SOFT_BG.green} />} fixedSize>
                        <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_GREEN} padding={{ horizontal: 6, vertical: 2 }}>
                          最佳回答
                        </Text>
                      </ZStack>
                    ) : null}
                    <Spacer />
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {relativeTime(c.createdAt)}
                    </Text>
                    {canInteract ? (
                      <Menu label={<Image systemName="ellipsis" font={13} foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 4, vertical: 2 }} />}>
                        <Button
                          title={c.viewerHasUpvoted ? "取消点赞" : "点赞回复"}
                          systemImage="arrowtriangle.up"
                          action={() => void handleToggleCommentUpvote(c)}
                        />
                        {!detail.closed ? (
                          <Button
                            title="二级回复此评论"
                            systemImage="arrowshape.turn.up.left"
                            action={() => void handleReply(c)}
                          />
                        ) : null}
                        {detail.isAnswerable && canMarkAnswer && !c.isAnswer ? (
                          <Button
                            title="标记为最佳回答"
                            systemImage="checkmark.seal"
                            action={() => void handleMarkAnswer(c)}
                          />
                        ) : null}
                      </Menu>
                    ) : null}
                  </HStack>
                  <GitHubMarkdown
                    content={c.body}
                    fullName={fullName}
                    onImageTap={(u) => setPreviewImage({ id: ++previewSeqRef.current, url: u })}
                  />
                  <HStack alignment="center" spacing={10}>
                    <Button
                      buttonStyle="plain"
                      disabled={!canInteract}
                      action={() => void handleToggleCommentUpvote(c)}
                    >
                      <HStack alignment="center" spacing={3}>
                        <Image
                          systemName={c.viewerHasUpvoted ? "arrowtriangle.up.fill" : "arrowtriangle.up"}
                          font={10}
                          foregroundStyle={c.viewerHasUpvoted ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                        />
                        <Text
                          font={11}
                          foregroundStyle={c.viewerHasUpvoted ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                        >
                          {c.upvoteCount ?? 0}
                        </Text>
                      </HStack>
                    </Button>
                    {canInteract && !detail.closed ? (
                      <Button buttonStyle="plain" action={() => void handleReply(c)}>
                        <Text font={11} foregroundStyle={COLOR_ACCENT}>回复</Text>
                      </Button>
                    ) : null}
                  </HStack>
                  {c.replies && c.replies.length > 0 ? (
                    <VStack
                      alignment="leading"
                      spacing={6}
                      padding={{ leading: 14, top: 4 }}
                    >
                      {c.replies.map((r) => (
                        <VStack key={r.id} alignment="leading" spacing={3}>
                          <HStack alignment="center" spacing={5}>
                            <AvatarView url={r.author.avatarUrl} size={15} />
                            <Text font={12} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                              {r.author.login}
                            </Text>
                            <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                              {relativeTime(r.createdAt)}
                            </Text>
                          </HStack>
                          <GitHubMarkdown
                            content={r.body}
                            fullName={fullName}
                            onImageTap={(u) => setPreviewImage({ id: ++previewSeqRef.current, url: u })}
                          />
                        </VStack>
                      ))}
                    </VStack>
                  ) : null}
                </VStack>
              ))
            )}
          </Section>
        </>
      )}
    </List>
  )
}

export function DiscussionsPage({
  fullName,
  initialNumber,
  onClose,
}: {
  fullName: string
  initialNumber?: number
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [items, setItems] = useState<GitHubDiscussionSummary[]>([])
  const [categories, setCategories] = useState<GitHubDiscussionCategory[]>([])
  const [repositoryId, setRepositoryId] = useState("")
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("")
  const [cursor, setCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedNumber, setSelectedNumber] = useState<number | null>(initialNumber ?? null)

  const [isArchived, setIsArchived] = useState<boolean>(
    () => Boolean(getRepoSnapshot(fullName)?.repo?.archived)
  )
  const [canRepoWrite, setCanRepoWrite] = useState<boolean>(() => {
    const snap = getRepoSnapshot(fullName)
    if (snap) return canWriteRepo(snap.repo, fullName, getVerifiedUser()?.login || "")
    const me = (getVerifiedUser()?.login || "").toLowerCase()
    const owner = (fullName.split("/")[0] || "").toLowerCase()
    return Boolean(me && me === owner)
  })

  const [showCreateSheet, setShowCreateSheet] = useState(false)
  const [createSessionId, setCreateSessionId] = useState(0)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const listReqRef = useRef(0)
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  async function loadCategoriesAndRepo() {
    if (!hasToken()) return
    const [catRes, repoRes] = await Promise.allSettled([
      listRepoDiscussionCategories(fullName),
      getRepoSnapshot(fullName) ? Promise.resolve(null) : getRepo(fullName),
    ])
    if (!aliveRef.current) return
    if (catRes.status === "fulfilled") {
      setRepositoryId(catRes.value.repositoryId)
      setCategories(catRes.value.categories)
    }
    if (repoRes.status === "fulfilled" && repoRes.value) {
      setIsArchived(Boolean(repoRes.value.archived))
      setCanRepoWrite(canWriteRepo(repoRes.value, fullName, getVerifiedUser()?.login || ""))
    }
  }

  async function load(reset = true, categoryOverride?: string) {
    if (!hasToken()) {
      setLoading(false)
      setLoadingMore(false)
      setError(null)
      return
    }
    if (!reset && (loading || loadingMore)) return
    const seq = reset ? ++listReqRef.current : listReqRef.current
    const activeCat = categoryOverride !== undefined ? categoryOverride : selectedCategoryId
    const pageCursor = reset ? null : cursor
    if (reset) {
      setLoading(true)
      setLoadingMore(false)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const res = await listRepoDiscussions(
        fullName,
        pageCursor,
        25,
        activeCat || null
      )
      if (!aliveRef.current || seq !== listReqRef.current) return
      setItems((prev) =>
        reset ? res.items : prev.concat(res.items.filter((x) => !prev.some((p) => p.id === x.id)))
      )
      setCursor(res.endCursor)
      setHasMore(res.hasNextPage)
    } catch (e: any) {
      if (aliveRef.current && seq === listReqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === listReqRef.current) {
        if (reset) setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadCategoriesAndRepo()
    return () => {
      aliveRef.current = false
      listReqRef.current++
      if (navTimerRef.current !== null) clearTimeout(navTimerRef.current)
    }
  }, [fullName])

  useEffect(() => {
    void load(true, selectedCategoryId)
  }, [fullName, selectedCategoryId])

  function openCreateSheet() {
    setCreateError(null)
    setCreateSessionId((s) => s + 1)
    setShowCreateSheet(true)
  }

  async function handleCreateDiscussion(categoryId: string, title: string, body: string) {
    if (creating) return
    if (!repositoryId || !categoryId) {
      setCreateError("未获取到仓库或讨论分类信息，请刷新后重试")
      return
    }
    if (!title || !body) {
      setCreateError("标题和正文不能为空")
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const created = await createRepoDiscussion({
        repositoryId,
        categoryId,
        title,
        body,
      })
      if (!aliveRef.current) return
      setShowCreateSheet(false)
      if (!selectedCategoryId || selectedCategoryId === categoryId) {
        setItems((prev) => [created, ...prev.filter((p) => p.id !== created.id)])
      }
      showToast(`已发起讨论 #${created.number}`, "success")
      if (navTimerRef.current !== null) clearTimeout(navTimerRef.current)
      navTimerRef.current = setTimeout(() => {
        navTimerRef.current = null
        if (aliveRef.current) setSelectedNumber(created.number)
      }, 320)
    } catch (e: any) {
      if (aliveRef.current) setCreateError("发起失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreating(false)
    }
  }

  return (
    <List
      navigationTitle="Discussions"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => Promise.all([load(true), loadCategoriesAndRepo()]).then(() => {})}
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
        topBarTrailing: hasToken() && !isArchived && categories.length > 0 ? (
          <Button title="发起讨论" systemImage="plus" action={openCreateSheet} />
        ) : undefined,
      }}
      navigationDestination={{
        isPresented: selectedNumber !== null,
        onChanged: (presented: boolean) => { if (!presented) setSelectedNumber(null) },
        content: selectedNumber !== null ? (
          <DiscussionDetailPage
            key={`${fullName}-disc-${selectedNumber}`}
            fullName={fullName}
            number={selectedNumber}
            isArchived={isArchived}
            canRepoWrite={canRepoWrite}
            onSummaryPatch={(patch) => {
              const targetNum = selectedNumber
              setItems((prev) =>
                prev.map((d) => (d.number === targetNum ? { ...d, ...patch } : d))
              )
            }}
          />
        ) : <Text />,
      }}
      sheet={{
        isPresented: showCreateSheet,
        onChanged: (presented: boolean) => {
          if (!presented && !creating) {
            setShowCreateSheet(false)
            setCreateError(null)
          }
        },
        content: (
          <CreateDiscussionSheet
            key={`create-disc-${createSessionId}`}
            categories={categories}
            initialCategoryId={categories[0]?.id || ""}
            busy={creating}
            error={createError}
            onCancel={() => { setShowCreateSheet(false); setCreateError(null) }}
            onConfirm={(catId, title, body) => void handleCreateDiscussion(catId, title, body)}
          />
        ),
      }}
    >
      {categories.length > 0 ? (
        <Section>
          <Picker
            title="按分类筛选"
            value={selectedCategoryId}
            onChanged={setSelectedCategoryId}
          >
            <Text tag="">全部分类</Text>
            {categories.map((cat) => (
              <Text key={cat.id} tag={cat.id}>{cat.name}</Text>
            ))}
          </Picker>
        </Section>
      ) : null}

      {!hasToken() ? (
        <Section>
          <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
            <HStack alignment="center" spacing={6}>
              <Image systemName="key.fill" font={14} foregroundStyle={COLOR_ACCENT} />
              <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                需要配置 GitHub Token
              </Text>
            </HStack>
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              GitHub Discussions 依赖 GraphQL API，请先前往「设置」页配置个人访问令牌（Token）后再浏览与参与社区讨论。
            </Text>
          </VStack>
        </Section>
      ) : error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载社区讨论…</Text>
          </HStack>
        </Section>
      ) : (
        <Section
          header={<Text>讨论（{items.length}{hasMore ? "+" : ""}）</Text>}
          footer={
            hasMore ? (
              <HStack frame={{ maxWidth: "infinity" }}>
                <Spacer />
                <Button action={() => void load(false)} disabled={loadingMore}>
                  <Text font={14} foregroundStyle={COLOR_ACCENT}>
                    {loadingMore ? "加载中…" : "加载更多讨论"}
                  </Text>
                </Button>
                <Spacer />
              </HStack>
            ) : undefined
          }
        >
          {items.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该仓库未开启 Discussions 或暂无符合条件的讨论</Text>
          ) : (
            items.map((item) => (
              <Button
                key={item.id}
                buttonStyle="plain"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => setSelectedNumber(item.number)}
              >
                <VStack alignment="leading" spacing={5} padding={{ vertical: 3 }}>
                  <HStack alignment="center" spacing={6}>
                    <ZStack alignment="center" background={<Capsule fill={SOFT_BG.purple} />} fixedSize>
                      <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_PURPLE} padding={{ horizontal: 6, vertical: 2 }}>
                        {item.categoryName}
                      </Text>
                    </ZStack>
                    {item.answered ? (
                      <ZStack alignment="center" background={<Capsule fill={SOFT_BG.green} />} fixedSize>
                        <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_GREEN} padding={{ horizontal: 6, vertical: 2 }}>
                          已解答
                        </Text>
                      </ZStack>
                    ) : null}
                    <Spacer />
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      #{item.number}
                    </Text>
                  </HStack>
                  <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={2}>
                    {item.title}
                  </Text>
                  <HStack alignment="center" spacing={6}>
                    <AvatarView url={item.author.avatarUrl} size={15} />
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                      {item.author.login} · {relativeTime(item.updatedAt)}
                    </Text>
                    <Spacer />
                    {(item.upvoteCount ?? 0) > 0 ? (
                      <HStack alignment="center" spacing={2}>
                        <Image systemName="arrowtriangle.up" font={10} foregroundStyle={COLOR_ORANGE} />
                        <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>{item.upvoteCount}</Text>
                      </HStack>
                    ) : null}
                    <HStack alignment="center" spacing={3}>
                      <Image systemName="bubble.right" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>{item.commentsCount}</Text>
                    </HStack>
                  </HStack>
                </VStack>
              </Button>
            ))
          )}
        </Section>
      )}
    </List>
  )
}

export default DiscussionsPage
