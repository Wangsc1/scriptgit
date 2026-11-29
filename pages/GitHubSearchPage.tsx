/**
 * pages/GitHubSearchPage.tsx - GitHub 全局搜索页（参考官方客户端）
 *
 * - 支持按关键词搜索：仓库、人员、组织（三项分类入口，点击进入分页结果页）
 * - 点击仓库直达 RepoDetailPage，点击人员/组织进入主页查看资料与公开仓库列表
 * - 支持搜索历史记录；输入 owner/repo 时额外提供直接跳转快捷入口
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Menu,
  NavigationLink,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { GitHubRepo } from "../types/git"
import {
  getGitHubProfile,
  listAccountRepos,
  searchAccounts,
  searchRepositories,
  type GitHubAccountSummary,
  type GitHubProfile,
} from "../api/githubApi"
import {
  addSearchHistory,
  clearSearchHistory,
  readSearchHistory,
  togglePinnedRepo,
  upsertBookmarkedRepo,
} from "../services/remoteStore"
import { AvatarView } from "../components/AvatarView"
import { LanguageDot } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { RepoDetailPage } from "./RepoDetailPage"
import { relativeTime } from "../utils/format"
import { SOFT_BG, formatCompactCount } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

const BADGE_BG = SOFT_BG

function parseDirectRepoInput(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "")
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned) ? cleaned : null
}

function SearchRepoRow({ repo }: { repo: GitHubRepo }) {
  const updated = repo.pushedAt || repo.updatedAt ? relativeTime(repo.pushedAt || repo.updatedAt) : ""

  return (
    <HStack alignment="top" spacing={11} padding={{ vertical: 5 }}>
      <AvatarView url={repo.ownerAvatarUrl} size={34} />
      <VStack alignment="leading" spacing={4} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
          {repo.fullName}
        </Text>
        {repo.description ? (
          <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
            {repo.description}
          </Text>
        ) : null}
        <HStack alignment="center" spacing={10}>
          {repo.language ? <LanguageDot language={repo.language} fontSize={11} dotSize={7} /> : null}
          {repo.stargazersCount > 0 ? (
            <HStack alignment="center" spacing={3} fixedSize>
              <Image systemName="star.fill" font={10} foregroundStyle={COLOR_ORANGE} />
              <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                {formatCompactCount(repo.stargazersCount)}
              </Text>
            </HStack>
          ) : null}
          <Spacer minLength={4} />
          {updated ? (
            <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
              {updated}
            </Text>
          ) : null}
        </HStack>
      </VStack>
    </HStack>
  )
}

/** 人员 / 组织公开主页（展示资料与公开仓库列表） */
export function GitHubProfilePage({
  login,
  kind,
  initialAvatarUrl,
}: {
  login: string
  kind: "user" | "org"
  initialAvatarUrl?: string
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [profile, setProfile] = useState<GitHubProfile | null>(null)
  const [repos, setRepos] = useState<GitHubRepo[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)

  async function loadInitial() {
    setLoading(true)
    setError(null)
    try {
      const [profRes, reposRes] = await Promise.allSettled([
        getGitHubProfile(login),
        listAccountRepos(login, kind, 1, 30),
      ])
      if (!aliveRef.current) return
      if (profRes.status === "fulfilled") setProfile(profRes.value)
      else throw profRes.reason
      if (reposRes.status === "fulfilled") {
        setRepos(reposRes.value.repos)
        setPage(1)
        setHasMore(reposRes.value.hasMore)
      }
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  async function loadMore() {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const nextPage = page + 1
      const res = await listAccountRepos(login, kind, nextPage, 30)
      if (!aliveRef.current) return
      setRepos((prev) => prev.concat(res.repos.filter((r) => !prev.some((p) => p.fullName === r.fullName))))
      setPage(nextPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (aliveRef.current) showToast("加载更多失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setLoadingMore(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadInitial()
    return () => { aliveRef.current = false }
  }, [login, kind])

  const webUrl = profile?.htmlUrl || `https://github.com/${login}`
  const isOrg = profile?.type === "Organization" || kind === "org"

  return (
    <List
      navigationTitle={login}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={loadInitial}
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
          <Menu title="更多" systemImage="ellipsis.circle">
            <Button
              title="复制主页链接"
              systemImage="link"
              action={async () => {
                await Pasteboard.setString(webUrl)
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
        ),
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section>
        <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
          <HStack alignment="center" spacing={12}>
            <AvatarView url={profile?.avatarUrl || initialAvatarUrl} size={46} />
            <VStack alignment="leading" spacing={2}>
              <Text font={18} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                {profile?.name || login}
              </Text>
              <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                @{profile?.login || login}
              </Text>
            </VStack>
            <Spacer />
            <ZStack
              alignment="center"
              background={<Capsule fill={isOrg ? BADGE_BG.purple : BADGE_BG.blue} />}
              fixedSize
            >
              <Text
                font={11}
                fontWeight="medium"
                foregroundStyle={isOrg ? COLOR_PURPLE : COLOR_ACCENT}
                padding={{ horizontal: 8, vertical: 3 }}
              >
                {isOrg ? "组织" : "人员"}
              </Text>
            </ZStack>
          </HStack>

          {profile?.bio ? (
            <Text font={14} foregroundStyle={COLOR_LABEL}>
              {profile.bio}
            </Text>
          ) : null}

          {profile?.company || profile?.location ? (
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
              {[profile.company, profile.location].filter(Boolean).join(" · ")}
            </Text>
          ) : null}

          {profile ? (
            <HStack alignment="center" spacing={14}>
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                公开仓库 {formatCompactCount(profile.publicRepos)}
              </Text>
              {!isOrg ? (
                <>
                  <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                    粉丝 {formatCompactCount(profile.followers)}
                  </Text>
                  <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                    关注 {formatCompactCount(profile.following)}
                  </Text>
                </>
              ) : null}
            </HStack>
          ) : null}
        </VStack>
      </Section>

      <Section
        header={<Text>公开仓库（{repos.length}）</Text>}
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: Infinity }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多仓库"}
                disabled={loadingMore}
                action={() => void loadMore()}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {loading && repos.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载仓库…</Text>
          </HStack>
        ) : repos.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无公开仓库</Text>
        ) : (
          repos.map((repo) => (
            <NavigationLink
              key={repo.fullName}
              destination={<RepoDetailPage fullName={repo.fullName} initialRepo={repo} />}
            >
              <SearchRepoRow repo={repo} />
            </NavigationLink>
          ))
        )}
      </Section>
    </List>
  )
}

/** 仓库搜索结果页 */
function SearchReposResultPage({ query }: { query: string }) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [repos, setRepos] = useState<GitHubRepo[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)

  async function loadPage(targetPage: number, append: boolean) {
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const res = await searchRepositories(query, targetPage, 30)
      if (!aliveRef.current) return
      setRepos((prev) =>
        append
          ? prev.concat(res.repos.filter((r) => !prev.some((p) => p.fullName === r.fullName)))
          : res.repos
      )
      setTotal(res.total)
      setPage(targetPage)
      setHasMore(res.hasMore)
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
    addSearchHistory(query)
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [query])

  return (
    <List
      navigationTitle={`仓库：${query}`}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => loadPage(1, false)}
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
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>搜索失败：{error}</Text>
        </Section>
      ) : null}

      <Section
        header={
          <HStack alignment="center">
            <Text>匹配仓库</Text>
            <Spacer />
            {!loading ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                共 {formatCompactCount(total)} 个
              </Text>
            ) : null}
          </HStack>
        }
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: Infinity }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多"}
                disabled={loadingMore}
                action={() => void loadPage(page + 1, true)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在搜索仓库…</Text>
          </HStack>
        ) : repos.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>未找到包含「{query}」的仓库</Text>
        ) : (
          repos.map((repo) => (
            <HStack
              key={repo.fullName}
              alignment="center"
              trailingSwipeActions={{
                allowsFullSwipe: false,
                actions: [
                  <Button
                    title="加入列表"
                    tint="systemBlue"
                    action={() => {
                      upsertBookmarkedRepo(repo)
                      showToast(`已将 ${repo.fullName} 加入首页`, "success")
                    }}
                  />,
                  <Button
                    title="置顶"
                    tint="systemOrange"
                    action={() => {
                      upsertBookmarkedRepo(repo)
                      togglePinnedRepo(repo.fullName)
                      showToast(`已置顶 ${repo.name}`, "success")
                    }}
                  />,
                ],
              }}
            >
              <NavigationLink
                destination={<RepoDetailPage fullName={repo.fullName} initialRepo={repo} />}
              >
                <SearchRepoRow repo={repo} />
              </NavigationLink>
            </HStack>
          ))
        )}
      </Section>
    </List>
  )
}

/** 人员 / 组织搜索结果页 */
function SearchAccountsResultPage({
  query,
  kind,
}: {
  query: string
  kind: "user" | "org"
}) {
  const [items, setItems] = useState<GitHubAccountSummary[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)
  const kindLabel = kind === "org" ? "组织" : "人员"

  async function loadPage(targetPage: number, append: boolean) {
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const res = await searchAccounts(query, kind, targetPage, 30)
      if (!aliveRef.current) return
      setItems((prev) =>
        append
          ? prev.concat(res.items.filter((a) => !prev.some((p) => p.login === a.login)))
          : res.items
      )
      setTotal(res.total)
      setPage(targetPage)
      setHasMore(res.hasMore)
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
    addSearchHistory(query)
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [query, kind])

  return (
    <List
      navigationTitle={`${kindLabel}：${query}`}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => loadPage(1, false)}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>搜索失败：{error}</Text>
        </Section>
      ) : null}

      <Section
        header={
          <HStack alignment="center">
            <Text>匹配{kindLabel}</Text>
            <Spacer />
            {!loading ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                共 {formatCompactCount(total)} 个
              </Text>
            ) : null}
          </HStack>
        }
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: Infinity }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多"}
                disabled={loadingMore}
                action={() => void loadPage(page + 1, true)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在搜索{kindLabel}…</Text>
          </HStack>
        ) : items.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>未找到包含「{query}」的{kindLabel}</Text>
        ) : (
          items.map((account) => (
            <NavigationLink
              key={account.login}
              destination={
                <GitHubProfilePage
                  login={account.login}
                  kind={kind}
                  initialAvatarUrl={account.avatarUrl}
                />
              }
            >
              <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
                <AvatarView url={account.avatarUrl} size={34} />
                <VStack alignment="leading" spacing={2}>
                  <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {account.login}
                  </Text>
                  <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                    {kind === "org" ? "GitHub 组织" : "GitHub 用户"}
                  </Text>
                </VStack>
                <Spacer />
              </HStack>
            </NavigationLink>
          ))
        )}
      </Section>
    </List>
  )
}

/** 搜索主页面（参考 GitHub 官方 App：输入关键词后呈现 仓库 / 人员 / 组织 三项入口） */
export function GitHubSearchPage() {
  const [query, setQuery] = useState("")
  const [history, setHistory] = useState<string[]>(() => readSearchHistory())

  const trimmed = query.trim()
  const directRepo = trimmed ? parseDirectRepoInput(trimmed) : null

  return (
    <List
      navigationTitle="搜索 GitHub"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      onAppear={() => setHistory(readSearchHistory())}
      scrollDismissesKeyboard="interactively"
    >
      <Section>
        <HStack alignment="center" spacing={8} padding={{ vertical: 2 }}>
          <Image systemName="magnifyingglass" font={15} foregroundStyle={COLOR_SECONDARY_LABEL} />
          <TextField
            title="搜索仓库、人员或组织"
            value={query}
            onChanged={setQuery}
          />
          {query ? (
            <Button buttonStyle="plain" action={() => setQuery("")}>
              <Image systemName="xmark.circle.fill" font={16} foregroundStyle={COLOR_SECONDARY_LABEL} />
            </Button>
          ) : null}
        </HStack>
      </Section>

      {trimmed ? (
        <Section>
          <NavigationLink destination={<SearchReposResultPage query={trimmed} />}>
            <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
              <Image systemName="book.closed" font={16} foregroundStyle={COLOR_SECONDARY_LABEL} frame={{ width: 22 }} />
              <Text font={16} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                包含 &quot;{trimmed}&quot; 的仓库
              </Text>
              <Spacer />
            </HStack>
          </NavigationLink>

          <NavigationLink destination={<SearchAccountsResultPage query={trimmed} kind="user" />}>
            <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
              <Image systemName="person" font={16} foregroundStyle={COLOR_SECONDARY_LABEL} frame={{ width: 22 }} />
              <Text font={16} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                包含 &quot;{trimmed}&quot; 的人员
              </Text>
              <Spacer />
            </HStack>
          </NavigationLink>

          <NavigationLink destination={<SearchAccountsResultPage query={trimmed} kind="org" />}>
            <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
              <Image systemName="building.2" font={16} foregroundStyle={COLOR_SECONDARY_LABEL} frame={{ width: 22 }} />
              <Text font={16} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                包含 &quot;{trimmed}&quot; 的组织
              </Text>
              <Spacer />
            </HStack>
          </NavigationLink>

          {directRepo ? (
            <NavigationLink destination={<RepoDetailPage fullName={directRepo} />}>
              <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
                <Image systemName="arrow.right" font={16} foregroundStyle={COLOR_ACCENT} frame={{ width: 22 }} />
                <Text font={16} foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                  跳转到 &quot;{directRepo}&quot;
                </Text>
                <Spacer />
              </HStack>
            </NavigationLink>
          ) : null}
        </Section>
      ) : history.length > 0 ? (
        <Section
          header={
            <HStack alignment="center">
              <Text>最近搜索</Text>
              <Spacer />
              <Button
                title="清空"
                action={() => {
                  clearSearchHistory()
                  setHistory([])
                }}
              />
            </HStack>
          }
        >
          {history.map((term) => (
            <Button
              key={term}
              action={() => setQuery(term)}
              frame={{ maxWidth: Infinity, alignment: "leading" }}
            >
              <HStack
                alignment="center"
                spacing={10}
                padding={{ vertical: 2 }}
                frame={{ maxWidth: Infinity, alignment: "leading" }}
                contentShape={{ kind: "interaction", shape: "rect" }}
              >
                <Image systemName="clock" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                  {term}
                </Text>
                <Spacer />
              </HStack>
            </Button>
          ))}
        </Section>
      ) : (
        <Section>
          <VStack alignment="center" spacing={10} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: Infinity }}>
            <ZStack
              alignment="center"
              frame={{ width: 52, height: 52 }}
              background={<RoundedRectangle cornerRadius={14} fill={BADGE_BG.blue} />}
            >
              <Image systemName="magnifyingglass" font={22} foregroundStyle={COLOR_ACCENT} />
            </ZStack>
            <Text font="headline" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
              搜索 GitHub
            </Text>
            <Text font="subheadline" foregroundStyle={COLOR_SECONDARY_LABEL} multilineTextAlignment="center">
              输入关键词即可搜索 GitHub 上的仓库、人员与组织，也支持直接输入 owner/repo 跳转。
            </Text>
          </VStack>
        </Section>
      )}
    </List>
  )
}
