/**
 * pages/GistExplorePage.tsx - 发现全网公开 Gist（Discover）与按用户名浏览 TA 的 Gist
 *
 * 对应 gist.github.com/discover 与 gist.github.com/{username} 网页功能：
 * - 模式一（discover）：浏览 GitHub 全网最新公开 Gist，支持分页加载更多
 * - 模式二（user）：输入任意 GitHub 用户名实时查询并浏览 TA 的公开 Gist 列表
 * - 支持一键收藏到本地列表或直接进入 GistDetailPage 查看、评论、修订与 Fork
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
  TextField,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { groupedNavigation } from "../constants/theme"
import { listPublicGists, listUserGists } from "../api/githubApi"
import type { GitHubGist } from "../types/github"
import { upsertBookmarkedGist } from "../services/remoteStore"
import { AvatarView } from "../components/AvatarView"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { LanguageDot } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GistDetailPage } from "./GistDetailPage"
import { relativeTime } from "../utils/format"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

export type GistExploreMode = "discover" | "user"

export function GistExplorePage({
  initialMode = "discover",
  initialUsername = "",
  onBookmarked,
  onForkCreated,
}: {
  initialMode?: GistExploreMode
  initialUsername?: string
  onBookmarked?: () => void
  onForkCreated?: (forked: GitHubGist) => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [mode, setMode] = useState<GistExploreMode>(initialMode)
  const [usernameInput, setUsernameInput] = useState(initialUsername)
  const [appliedUsername, setAppliedUsername] = useState(initialUsername.trim())
  const [gists, setGists] = useState<GitHubGist[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(initialMode === "discover" || Boolean(initialUsername.trim()))
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedGist, setSelectedGist] = useState<GitHubGist | null>(null)

  const aliveRef = useRef(true)
  const reqRef = useRef(0)

  async function loadList(targetMode: GistExploreMode, targetUser: string, targetPage: number, reset: boolean) {
    const cleanUser = targetUser.trim()
    if (targetMode === "user" && !cleanUser) {
      reqRef.current++
      setGists([])
      setHasMore(false)
      setLoading(false)
      setLoadingMore(false)
      setError(null)
      return
    }
    const seq = ++reqRef.current
    if (reset) {
      setLoading(true)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const res =
        targetMode === "discover"
          ? await listPublicGists(targetPage, 30)
          : await listUserGists(cleanUser, targetPage, 30)
      if (!aliveRef.current || seq !== reqRef.current) return
      setPage(targetPage)
      setHasMore(res.hasMore)
      setGists((prev) => {
        if (reset) return res.gists
        const seen = new Set(prev.map((g) => g.id))
        return prev.concat(res.gists.filter((g) => !seen.has(g.id)))
      })
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) {
        setError(String(e?.message || e))
      }
    } finally {
      if (aliveRef.current && seq === reqRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    if (initialMode === "discover") {
      void loadList("discover", "", 1, true)
    } else if (initialUsername.trim()) {
      void loadList("user", initialUsername.trim(), 1, true)
    }
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [])

  function handleModeChange(next: string) {
    const nextMode: GistExploreMode = next === "user" ? "user" : "discover"
    if (nextMode === mode) return
    setMode(nextMode)
    setError(null)
    if (nextMode === "discover") {
      void loadList("discover", "", 1, true)
    } else if (appliedUsername) {
      void loadList("user", appliedUsername, 1, true)
    } else {
      reqRef.current++
      setGists([])
      setHasMore(false)
      setLoading(false)
      setLoadingMore(false)
    }
  }

  function handleSearchUser() {
    const clean = usernameInput.trim().replace(/^@+/, "")
    setAppliedUsername(clean)
    if (!clean) {
      reqRef.current++
      setGists([])
      setHasMore(false)
      setLoading(false)
      setLoadingMore(false)
      setError(null)
      return
    }
    void loadList("user", clean, 1, true)
  }

  const navTitle =
    mode === "user" && appliedUsername ? `@${appliedUsername} 的 Gist` : "发现公开 Gist"

  return (
    <List
      navigationTitle={navTitle}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => loadList(mode, appliedUsername, 1, true)}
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
        isPresented: selectedGist !== null,
        onChanged: (presented: boolean) => { if (!presented) setSelectedGist(null) },
        content: selectedGist ? (
          <GistDetailPage
            key={`explore:${selectedGist.id}`}
            gistId={selectedGist.id}
            initialGist={selectedGist}
            onForkCreated={onForkCreated}
          />
        ) : <Text />,
      }}
    >
      <Section>
        <FilledSegmentedControl
          value={mode}
          options={[
            { title: "发现公开 Gist", value: "discover" },
            { title: "按用户查看", value: "user" },
          ]}
          onChanged={handleModeChange}
        />
        {mode === "user" ? (
          <HStack alignment="center" spacing={8}>
            <Image systemName="person.crop.circle" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
            <TextField
              title="输入 GitHub 用户名（例如 octocat）"
              value={usernameInput}
              onChanged={setUsernameInput}
              onSubmit={handleSearchUser}
            />
            <Button title="查询" action={handleSearchUser} disabled={!usernameInput.trim()} />
          </HStack>
        ) : null}
      </Section>

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section
        header={
          <Text>
            {mode === "discover"
              ? `全网最新公开 Gist（${gists.length}${hasMore ? "+" : ""}）`
              : appliedUsername
                ? `@${appliedUsername} 的公开 Gist（${gists.length}${hasMore ? "+" : ""}）`
                : "按用户名查询"}
          </Text>
        }
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多 Gist"}
                disabled={loadingMore}
                action={() => void loadList(mode, appliedUsername, page + 1, false)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {loading && gists.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载公开 Gist…</Text>
          </HStack>
        ) : mode === "user" && !appliedUsername ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>输入任意 GitHub 用户名并点击「查询」即可浏览 TA 的公开 Gist。</Text>
        ) : gists.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无公开 Gist</Text>
        ) : (
          gists.map((gist) => {
            const title = gist.files[0]?.filename || gist.description || gist.id.slice(0, 8)
            const lang = gist.files[0]?.language || null
            return (
              <HStack
                key={gist.id}
                alignment="center"
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button
                      title="收藏到列表"
                      tint={SWIPE.normal}
                      action={() => {
                        try {
                          upsertBookmarkedGist(gist)
                        } catch { return showToast("收藏或置顶保存失败，请重试", "error") }
                        onBookmarked?.()
                        showToast("已收藏到你的 Gist 列表", "success")
                      }}
                    />,
                    <Button
                      title="复制链接"
                      tint={SWIPE.alternate}
                      action={async () => {
                        await Pasteboard.setString(gist.htmlUrl)
                        showToast("已复制链接", "success")
                      }}
                    />,
                  ],
                }}
              >
                <Button
                  buttonStyle="plain"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => setSelectedGist(gist)}
                >
                  <HStack
                    alignment="center"
                    spacing={10}
                    padding={{ vertical: 4 }}
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    contentShape={{ kind: "interaction", shape: "rect" }}
                  >
                    <AvatarView url={gist.owner?.avatarUrl} size={34} />
                    <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {title}
                      </Text>
                      {gist.description && gist.description !== title ? (
                        <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                          {gist.description}
                        </Text>
                      ) : null}
                      <HStack alignment="center" spacing={8}>
                        {gist.owner?.login ? (
                          <Text font={11} foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                            @{gist.owner.login}
                          </Text>
                        ) : null}
                        {lang ? <LanguageDot language={lang} fontSize={11} dotSize={7} /> : null}
                        <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                          {gist.files.length} 文件
                        </Text>
                        {gist.comments > 0 ? (
                          <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                            · {gist.comments} 评论
                          </Text>
                        ) : null}
                        <Spacer minLength={4} />
                        {gist.updatedAt ? (
                          <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL}>
                            {relativeTime(gist.updatedAt)}
                          </Text>
                        ) : null}
                      </HStack>
                    </VStack>
                    <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_TERTIARY_LABEL} />
                  </HStack>
                </Button>
              </HStack>
            )
          })
        )}
      </Section>
    </List>
  )
}
