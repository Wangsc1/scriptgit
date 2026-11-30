/**
 * pages/DiscussionsPage.tsx - GitHub Discussions 社区讨论浏览与回复页（v2.32）
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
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
  GitHubDiscussionDetail,
  GitHubDiscussionSummary,
} from "../types/github"
import {
  addDiscussionComment,
  getRepoDiscussion,
  listRepoDiscussions,
} from "../api/githubApi"
import { hasToken } from "../services/authStore"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { relativeTime } from "../utils/format"
import { SOFT_BG } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function DiscussionDetailPage({
  fullName,
  number,
}: {
  fullName: string
  number: number
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [detail, setDetail] = useState<GitHubDiscussionDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const seqRef = useRef(0)
  const aliveRef = useRef(true)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await getRepoDiscussion(fullName, number)
      if (aliveRef.current) setDetail(res)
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
  }, [fullName, number])

  async function handleReply() {
    if (!detail) return
    const text = await Dialog.prompt({
      title: `回复讨论 #${detail.number}`,
      placeholder: "输入 Markdown 回复内容",
      confirmLabel: "发送",
      cancelLabel: "取消",
    })
    if (!text?.trim()) return
    setBusyMessage("正在发送回复…")
    try {
      const created = await addDiscussionComment(detail.id, text)
      if (!aliveRef.current) return
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              commentsCount: prev.commentsCount + 1,
              comments: [...prev.comments, created],
            }
          : prev
      )
      showToast("回复已发送", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("回复失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle={`讨论 #${number}`}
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
        topBarTrailing: detail && hasToken() ? (
          <Button title="回复" action={() => void handleReply()} />
        ) : undefined,
      }}
    >
      {error ? (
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
            </VStack>
          </Section>

          <Section header={<Text>正文</Text>}>
            {detail.body.trim() ? (
              <GitHubMarkdown
                content={detail.body}
                fullName={fullName}
                onImageTap={(u) => setPreviewImage({ id: ++seqRef.current, url: u })}
              />
            ) : (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>无正文说明</Text>
            )}
          </Section>

          <Section
            header={
              <HStack alignment="center">
                <Text>回复（{detail.comments.length}）</Text>
                <Spacer />
                {hasToken() ? <Button title="回复" action={() => void handleReply()} /> : null}
              </HStack>
            }
          >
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
                  </HStack>
                  <GitHubMarkdown
                    content={c.body}
                    fullName={fullName}
                    onImageTap={(u) => setPreviewImage({ id: ++seqRef.current, url: u })}
                  />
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
  const [items, setItems] = useState<GitHubDiscussionSummary[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedNumber, setSelectedNumber] = useState<number | null>(initialNumber ?? null)
  const aliveRef = useRef(true)

  async function load(reset = true) {
    if (reset) {
      setLoading(true)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const res = await listRepoDiscussions(fullName, reset ? null : cursor, 25)
      if (!aliveRef.current) return
      setItems((prev) => (reset ? res.items : [...prev, ...res.items]))
      setCursor(res.endCursor)
      setHasMore(res.hasNextPage)
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load(true)
    return () => { aliveRef.current = false }
  }, [fullName])

  return (
    <List
      navigationTitle="Discussions"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => load(true)}
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
      }}
      navigationDestination={{
        isPresented: selectedNumber !== null,
        onChanged: (presented: boolean) => { if (!presented) setSelectedNumber(null) },
        content: selectedNumber !== null ? (
          <DiscussionDetailPage fullName={fullName} number={selectedNumber} />
        ) : <Text />,
      }}
    >
      {error ? (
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
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该仓库未开启 Discussions 或暂无讨论</Text>
          ) : (
            items.map((d) => (
              <Button
                key={d.id}
                buttonStyle="plain"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => setSelectedNumber(d.number)}
              >
                <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                  <Image
                    systemName={d.answered ? "checkmark.bubble.fill" : "bubble.left.and.bubble.right.fill"}
                    font={15}
                    foregroundStyle={d.answered ? COLOR_GREEN : COLOR_PURPLE}
                  />
                  <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={2}>{d.title}</Text>
                    <HStack alignment="center" spacing={6}>
                      <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        #{d.number} · {d.categoryName} · {d.author.login} · {relativeTime(d.updatedAt)}
                      </Text>
                      {d.commentsCount > 0 ? (
                        <HStack spacing={2}>
                          <Image systemName="bubble.left" font={10} foregroundStyle={COLOR_SECONDARY_LABEL} />
                          <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>{d.commentsCount}</Text>
                        </HStack>
                      ) : null}
                    </HStack>
                  </VStack>
                  <Image systemName="chevron.right" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </HStack>
              </Button>
            ))
          )}
        </Section>
      )}
    </List>
  )
}
