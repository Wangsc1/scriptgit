/**
 * pages/GistForksPage.tsx - Gist 分叉列表与一键 Fork 页面（对应 gist.github.com 的 Forks 标签页）
 *
 * - 分页列出该 Gist 的所有分叉记录（分叉者头像、用户名、创建时间）
 * - 点击任意分叉通过 onOpenFork 回调进入该 Fork 的 Gist 详情页（保持零循环依赖）
 * - 支持对他人 Gist 直接一键 Fork 到当前账号
 */

import {
  Button,
  HStack,
  Image,
  List,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { groupedNavigation } from "../constants/theme"
import { forkGist, listGistForks } from "../api/githubApi"
import type { GitHubGist, GitHubGistFork } from "../types/github"
import { hasToken } from "../services/authStore"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { relativeTime } from "../utils/format"
import {
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

export function GistForksPage({
  gistId,
  gistTitle,
  canFork,
  onOpenFork,
  renderForkDestination,
  onForked,
}: {
  gistId: string
  gistTitle?: string
  canFork: boolean
  onOpenFork?: (forkId: string) => void
  renderForkDestination?: (forkId: string) => any
  onForked?: (created: GitHubGist) => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [forks, setForks] = useState<GitHubGistFork[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedForkId, setSelectedForkId] = useState<string | null>(null)
  const aliveRef = useRef(true)
  const reqRef = useRef(0)

  async function loadPage(targetPage: number, reset: boolean) {
    const seq = ++reqRef.current
    if (reset) {
      setLoading(true)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const res = await listGistForks(gistId, targetPage, 30)
      if (!aliveRef.current || seq !== reqRef.current) return
      setPage(targetPage)
      setHasMore(res.hasMore)
      setForks((prev) => {
        if (reset) return res.forks
        const seen = new Set(prev.map((f) => f.id))
        return prev.concat(res.forks.filter((f) => !seen.has(f.id)))
      })
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, true)
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [gistId])

  async function handleForkNow() {
    if (!hasToken()) {
      showToast("请先在设置页配置带 gist 权限的 Token", "warning")
      return
    }
    if (busyMessage) return
    setBusyMessage("正在 Fork 此 Gist…")
    try {
      const created = await forkGist(gistId)
      if (!aliveRef.current) return
      onForked?.(created)
      showToast("已 Fork 到你的 Gist", "success")
      await loadPage(1, true)
      if (aliveRef.current) {
        if (renderForkDestination) {
          setSelectedForkId(created.id)
        } else if (onOpenFork) {
          onOpenFork(created.id)
        }
      }
    } catch (e: any) {
      if (aliveRef.current) showToast("Fork 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle={gistTitle ? `${gistTitle} · Forks` : "Gist Forks"}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => loadPage(1, true)}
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
      navigationDestination={
        renderForkDestination
          ? {
              isPresented: selectedForkId !== null,
              onChanged: (presented: boolean) => { if (!presented) setSelectedForkId(null) },
              content: selectedForkId ? renderForkDestination(selectedForkId) : <Text />,
            }
          : undefined
      }
      toolbar={{
        topBarTrailing:
          canFork && hasToken() ? (
            <Button title="Fork" action={() => void handleForkNow()} disabled={busyMessage !== null} />
          ) : undefined,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section
        header={<Text>Forks（{forks.length}{hasMore ? "+" : ""}）</Text>}
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多 Fork"}
                disabled={loadingMore}
                action={() => void loadPage(page + 1, false)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {loading && forks.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 Forks 列表…</Text>
          </HStack>
        ) : forks.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无 Fork 记录</Text>
        ) : (
          forks.map((item) => (
            <Button
              key={item.id}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              action={() => {
                if (renderForkDestination) {
                  setSelectedForkId(item.id)
                } else if (onOpenFork) {
                  onOpenFork(item.id)
                } else if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                  void Safari.openURL(item.htmlUrl)
                }
              }}
            >
              <HStack
                alignment="center"
                spacing={10}
                padding={{ vertical: 3 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                contentShape={{ kind: "interaction", shape: "rect" }}
              >
                <AvatarView url={item.user.avatarUrl} size={32} />
                <VStack alignment="leading" spacing={2}>
                  <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {item.user.login || "未知用户"}
                  </Text>
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    Fork 于 {item.createdAt ? relativeTime(item.createdAt) : "未知时间"} · {item.id.slice(0, 8)}
                  </Text>
                </VStack>
                <Spacer />
                <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_TERTIARY_LABEL} />
              </HStack>
            </Button>
          ))
        )}
      </Section>
    </List>
  )
}
