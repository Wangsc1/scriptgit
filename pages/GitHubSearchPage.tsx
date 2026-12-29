/**
 * pages/GitHubSearchPage.tsx - GitHub 全局搜索页（参考官方客户端）
 *
 * - 支持按关键词搜索：仓库、人员、组织（三项分类入口，点击进入分页结果页）
 * - 点击仓库直达 RepoDetailPage，点击人员/组织进入主页查看资料与公开仓库列表
 * - 支持搜索历史记录；输入 owner/repo 时额外提供直接跳转快捷入口
 */

import {
  Button,
  HStack,
  Image,
  List,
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
import { ListBackdrop } from "../components/ListBackdrop"
import type { GitHubRepo } from "../types/git"
import {
  searchAccounts,
  searchRepositories,
  type GitHubAccountSummary,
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
import { MemberProfilePage } from "./RepoMorePages"
import { relativeTime } from "../utils/format"
import { BRANCH, SOFT_BG, formatCompactCount, paperNavigation } from "../constants/theme"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_ORANGE,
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
      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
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

/** 人员 / 组织公开主页（统一复用 MemberProfilePage：精确仓库总数 + 可点击查看粉丝/关注） */
export function GitHubProfilePage({
  login,
  kind,
  initialAvatarUrl,
}: {
  login: string
  kind: "user" | "org"
  initialAvatarUrl?: string
}) {
  return (
    <MemberProfilePage
      login={login}
      kind={kind}
      initialAvatarUrl={initialAvatarUrl}
      renderRepoDestination={(repo) => (
        <RepoDetailPage key={repo.fullName} fullName={repo.fullName} initialRepo={repo} />
      )}
    />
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
      const res = await searchRepositories(query, targetPage, 25)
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
    try { addSearchHistory(query) } catch { /* 历史记录失败不影响搜索 */ }
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [query])

  return (
    <List
      tint={BRANCH.accent}
      scrollContentBackground="hidden"
      background={<ListBackdrop />}
      navigationTitle={`仓库：${query}`}
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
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
            <HStack frame={{ maxWidth: "infinity" }}>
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
                    tint={SWIPE.normal}
                    action={() => {
                      try {
                        upsertBookmarkedRepo(repo)
                      } catch { return showToast("收藏或置顶保存失败，请重试", "error") }
                      showToast(`已将 ${repo.fullName} 加入首页`, "success")
                    }}
                  />,
                  <Button
                    title="置顶"
                    tint={SWIPE.alternate}
                    action={() => {
                      try {
                        upsertBookmarkedRepo(repo)
                        togglePinnedRepo(repo.fullName)
                      } catch { return showToast("收藏或置顶保存失败，请重试", "error") }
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
      const res = await searchAccounts(query, kind, targetPage, 25)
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
    try { addSearchHistory(query) } catch { /* 历史记录失败不影响搜索 */ }
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [query, kind])

  return (
    <List
      tint={BRANCH.accent}
      scrollContentBackground="hidden"
      background={<ListBackdrop />}
      navigationTitle={`${kindLabel}：${query}`}
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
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
            <HStack frame={{ maxWidth: "infinity" }}>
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
export function GitHubSearchPage({
  initialQuery = "",
  onClose,
  sessionId = 0,
  departedForSearch,
}: {
  initialQuery?: string
  onClose?: () => void
  sessionId?: number
  departedForSearch?: Observable<number>
} = {}) {
  const [query, setQuery] = useState(initialQuery)
  const [history, setHistory] = useState<string[]>(() => readSearchHistory())

  // 两个页面的出现、消失回调不保证先后；不要在导航快照仍然可见时弹出键盘。
  const [focusSession, setFocusSession] = useState<number | null>(null)
  const visibleSession = useRef<number | null>(null)
  const handledSession = useRef<number | null>(null)

  function requestFocus() {
    if (initialQuery || visibleSession.current !== sessionId || handledSession.current === sessionId) return
    if (departedForSearch && departedForSearch.value !== sessionId) return
    setFocusSession(sessionId)
  }

  useEffect(() => {
    if (!departedForSearch) return
    departedForSearch.subscribe(requestFocus)
    requestFocus()
    return () => { departedForSearch.unsubscribe(requestFocus) }
  }, [departedForSearch, sessionId, initialQuery])

  function handleAppear() {
    visibleSession.current = sessionId
    setHistory(readSearchHistory())
    requestFocus()
  }

  function finishAutofocus() {
    handledSession.current = sessionId
  }

  function updateQuery(value: string) {
    finishAutofocus()
    setQuery(value)
  }

  const trimmed = query.trim()
  const directRepo = trimmed ? parseDirectRepoInput(trimmed) : null

  return (
    <List
      tint={BRANCH.accent}
      scrollContentBackground="hidden"
      background={<ListBackdrop behindKeyboard />}
      navigationTitle="搜索 GitHub"
      navigationBarTitleDisplayMode="inline"
      {...paperNavigation}
      tabBarVisibility="hidden"
      onAppear={handleAppear}
      onDisappear={() => {
        if (visibleSession.current === sessionId) visibleSession.current = null
        finishAutofocus()
      }}
      scrollDismissesKeyboard="interactively"
      toolbar={
        onClose
          ? {
              topBarLeading: (
                <Button action={onClose}>
                  <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
                </Button>
              ),
            }
          : undefined
      }
    >
      <Section>
        <HStack alignment="center" spacing={9} padding={{ vertical: 4 }} listRowBackground={<RoundedRectangle cornerRadius={15} fill={BRANCH.surface} />}>
          <Image systemName="magnifyingglass" font={17} foregroundStyle={BRANCH.accent} />
          <TextField
            title="搜索仓库、人员或组织"
            key={`search-${sessionId}-${focusSession === sessionId ? "active" : "initial"}`}
            autofocus={focusSession === sessionId && handledSession.current !== sessionId}
            onFocus={finishAutofocus}
            value={query}
            onChanged={updateQuery}
          />
          {query ? (
            <Button buttonStyle="plain" action={() => updateQuery("")}>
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
              action={() => updateQuery(term)}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              <HStack
                alignment="center"
                spacing={10}
                padding={{ vertical: 2 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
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
          <VStack alignment="center" spacing={10} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: "infinity" }}>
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
