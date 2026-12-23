/**
 * pages/RepoMorePages.tsx - 仓库「更多」扩展只读子页
 *
 * 包含：
 * - RepoContributorsPage：仓库贡献者列表（含提交次数，点选可看用户资料与仓库）
 * - RepoWatchersPage：仓库关注者（Watchers / Subscribers）列表
 * - RepoLicensePage：仓库开源许可协议名称与完整 LICENSE 正文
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
  SVG,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import type { GitHubRepo } from "../types/git"
import type {
  GitHubContributionDay,
  GitHubContributor,
  GitHubRepoLicense,
  GitHubUserEvent,
  GitHubUserShowcase,
} from "../types/github"
import {
  followUser,
  getGitHubProfile,
  getRepoLicense,
  getUserProfileShowcase,
  isFollowingUser,
  listAccountRepos,
  listAllMyRepos,
  listRepoContributors,
  listRepoStargazers,
  listRepoWatchers,
  listUserEvents,
  listUserFollowers,
  listUserFollowing,
  searchRepositories,
  unfollowUser,
  type GitHubAccountSummary,
  type GitHubProfile,
} from "../api/githubApi"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { AvatarView } from "../components/AvatarView"
import { LanguageDot } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { relativeTime } from "../utils/format"
import { CARD_BORDER, SOFT_BG, formatCompactCount, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

type RepoDestinationBuilder = (repo: GitHubRepo) => any

function openExternalUrl(url: string) {
  if (!url) return
  if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
    void Safari.openURL(url)
  } else if (typeof Safari !== "undefined" && typeof Safari.present === "function") {
    void Safari.present(url)
  }
}

/** 用户的粉丝 / 关注列表页（点击任意用户继续进入其主页与全部仓库） */
export function UserRelationsPage({
  login,
  mode,
  renderRepoDestination,
}: {
  login: string
  mode: "followers" | "following"
  renderRepoDestination?: RepoDestinationBuilder
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [items, setItems] = useState<GitHubAccountSummary[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)

  const title = mode === "followers" ? "粉丝" : "关注"

  async function loadPage(targetPage: number, append: boolean) {
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const res =
        mode === "followers"
          ? await listUserFollowers(login, targetPage, 30)
          : await listUserFollowing(login, targetPage, 30)
      if (!aliveRef.current) return
      setItems((prev) =>
        append
          ? prev.concat(res.items.filter((a) => !prev.some((p) => p.login === a.login)))
          : res.items
      )
      setPage(targetPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (!aliveRef.current) return
      if (append) showToast("加载更多失败：" + String(e?.message || e), "error")
      else setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [login, mode])

  return (
    <List
      navigationTitle={`${login} · ${title}`}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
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
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section>
        {loading && items.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              正在加载{title}…
            </Text>
          </HStack>
        ) : items.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
            {mode === "followers" ? "暂无粉丝" : "暂未关注任何人"}
          </Text>
        ) : (
          items.map((account) => (
            <NavigationLink
              key={account.login}
              destination={
                <MemberProfilePage
                  login={account.login}
                  kind={account.type === "Organization" ? "org" : "user"}
                  initialAvatarUrl={account.avatarUrl}
                  renderRepoDestination={renderRepoDestination}
                />
              }
            >
              <HStack alignment="center" spacing={10} padding={{ vertical: 3 }}>
                <AvatarView url={account.avatarUrl} size={34} />
                <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                  {account.login}
                </Text>
                <Spacer />
              </HStack>
            </NavigationLink>
          ))
        )}

        {hasMore ? (
          <Button
            title={loadingMore ? "加载中…" : "加载更多"}
            action={() => void loadPage(page + 1, true)}
            disabled={loadingMore}
          />
        ) : null}
      </Section>
    </List>
  )
}

const HEATMAP_LIGHT = ["#eeeeee", "#cdcdcd", "#959595", "#585858", "#151515"] as const
const HEATMAP_DARK = ["#2b2b2b", "#545454", "#858585", "#bababa", "#f6f6f6"] as const

export function buildContributionHeatmapSvg(
  weeks: GitHubContributionDay[][],
  palette: readonly string[]
): { svg: string; width: number; height: number } {
  const cell = 11
  const gap = 3
  const step = cell + gap
  const cols = Math.max(1, weeks.length)
  const width = cols * step - gap
  const height = 7 * step - gap
  const rects: string[] = []
  for (let col = 0; col < weeks.length; col++) {
    const days = weeks[col] || []
    for (let row = 0; row < days.length && row < 7; row++) {
      const level = days[row]?.level ?? 0
      const fill = palette[level] || palette[0]
      rects.push(
        `<rect x="${col * step}" y="${row * step}" width="${cell}" height="${cell}" rx="2.5" ry="2.5" fill="${fill}"/>`
      )
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${rects.join("")}</svg>`
  return { svg, width, height }
}

function ContributionHeatmapCard({
  showcase,
}: {
  showcase: GitHubUserShowcase
}) {
  const { lightSvg, darkSvg, width, height } = useMemo(() => {
    const light = buildContributionHeatmapSvg(showcase.weeks, HEATMAP_LIGHT)
    const dark = buildContributionHeatmapSvg(showcase.weeks, HEATMAP_DARK)
    return { lightSvg: light.svg, darkSvg: dark.svg, width: light.width, height: light.height }
  }, [showcase.weeks])

  return (
    <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
      <HStack alignment="center">
        <Text font={13} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
          过去一年共 {showcase.totalContributions} 次贡献
        </Text>
        <Spacer />
        <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>近 20 周</Text>
      </HStack>
      <SVG
        code={{ light: lightSvg, dark: darkSvg }}
        resizable
        aspectRatio={{ value: width / Math.max(1, height), contentMode: "fit" }}
        frame={{ maxWidth: "infinity", height: 96 }}
      />
    </VStack>
  )
}

/** 用户公开动态时间线页（Events / Activity） */
export function UserEventsPage({
  login,
  renderRepoDestination,
}: {
  login: string
  renderRepoDestination?: RepoDestinationBuilder
}) {
  const [events, setEvents] = useState<GitHubUserEvent[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)

  async function load(reset = true) {
    if (reset) {
      setLoading(true)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const next = reset ? 1 : page + 1
      const res = await listUserEvents(login, next, 30)
      if (!aliveRef.current) return
      setEvents((prev) => {
        if (reset) return res.events
        const seen = new Set(prev.map((e) => e.id))
        return prev.concat(res.events.filter((e) => !seen.has(e.id)))
      })
      setPage(next)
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
    void load(true)
    return () => { aliveRef.current = false }
  }, [login])

  function eventIcon(type: string): { icon: string; color: any } {
    switch (type) {
      case "WatchEvent": return { icon: "star.fill", color: COLOR_ORANGE }
      case "PushEvent": return { icon: "arrow.up.circle.fill", color: COLOR_ACCENT }
      case "PullRequestEvent": return { icon: "arrow.triangle.merge", color: COLOR_PURPLE }
      case "ReleaseEvent": return { icon: "tag.fill", color: COLOR_RED }
      case "ForkEvent": return { icon: "arrow.triangle.branch", color: COLOR_ACCENT }
      default: return { icon: "bolt.fill", color: COLOR_SECONDARY_LABEL }
    }
  }

  return (
    <List
      navigationTitle={`${login} 的动态`}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load(true)}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载最近动态…</Text>
          </HStack>
        </Section>
      ) : (
        <Section
          header={<Text>最近公开活动（{events.length}）</Text>}
          footer={
            hasMore ? (
              <HStack frame={{ maxWidth: "infinity" }}>
                <Spacer />
                <Button action={() => void load(false)} disabled={loadingMore}>
                  <Text font={14} foregroundStyle={COLOR_ACCENT}>
                    {loadingMore ? "加载中…" : "加载更多动态"}
                  </Text>
                </Button>
                <Spacer />
              </HStack>
            ) : undefined
          }
        >
          {events.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无近期公开动态</Text>
          ) : (
            events.map((ev) => {
              const badge = eventIcon(ev.type)
              const repoObj: GitHubRepo = {
                name: ev.repoFullName.split("/")[1] || ev.repoFullName,
                fullName: ev.repoFullName,
                ownerLogin: ev.repoFullName.split("/")[0] || "",
                url: `https://github.com/${ev.repoFullName}.git`,
                htmlUrl: `https://github.com/${ev.repoFullName}`,
                private: false,
                description: null,
                defaultBranch: "main",
                updatedAt: ev.createdAt,
                stargazersCount: 0,
                fork: false,
              }
              const row = (
                <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                  <Image systemName={badge.icon} font={14} foregroundStyle={badge.color} />
                  <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={2}>{ev.summary}</Text>
                    <HStack alignment="center" spacing={6}>
                      <Text font={12} fontWeight="medium" foregroundStyle={COLOR_ACCENT} lineLimit={1}>
                        {ev.repoFullName}
                      </Text>
                      <Spacer />
                      <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL}>
                        {relativeTime(ev.createdAt)}
                      </Text>
                    </HStack>
                  </VStack>
                </HStack>
              )
              return renderRepoDestination && ev.repoFullName.includes("/") ? (
                <NavigationLink key={ev.id} destination={renderRepoDestination(repoObj)}>
                  {row}
                </NavigationLink>
              ) : ev.repoFullName.includes("/") ? (
                <Button
                  key={ev.id}
                  buttonStyle="plain"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => openExternalUrl(`https://github.com/${ev.repoFullName}`)}
                >
                  {row}
                </Button>
              ) : (
                <VStack key={ev.id} alignment="leading">{row}</VStack>
              )
            })
          )}
        </Section>
      )}
    </List>
  )
}

/** 人员 / 组织公开主页与全部仓库列表（含贡献热力图、Pinned 置顶仓库、粉丝/关注与公开动态流） */
export function MemberProfilePage({
  login,
  kind,
  initialAvatarUrl,
  renderRepoDestination,
  onClose,
}: {
  login: string
  kind?: "user" | "org"
  initialAvatarUrl?: string
  renderRepoDestination?: RepoDestinationBuilder
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [profile, setProfile] = useState<GitHubProfile | null>(null)
  const [resolvedKind, setResolvedKind] = useState<"user" | "org">(kind ?? "user")
  const [repos, setRepos] = useState<GitHubRepo[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openRelation, setOpenRelation] = useState<"followers" | "following" | "events" | null>(null)
  const [following, setFollowing] = useState(false)
  const [followBusy, setFollowBusy] = useState(false)
  const [showcase, setShowcase] = useState<GitHubUserShowcase | null>(null)
  const aliveRef = useRef(true)
  const reqSeqRef = useRef(0)

  const currentLogin = getVerifiedUser()?.login || ""
  const isSelf = Boolean(hasToken() && currentLogin && currentLogin.toLowerCase() === login.toLowerCase())

  async function loadInitial() {
    const seq = ++reqSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const [prof, followRes] = await Promise.all([
        getGitHubProfile(login),
        !isSelf && hasToken() ? isFollowingUser(login).catch(() => false) : Promise.resolve(false),
      ])
      if (!aliveRef.current || seq !== reqSeqRef.current) return
      setProfile(prof)
      setFollowing(Boolean(followRes))
      const nextKind: "user" | "org" =
        kind ?? (prof.type === "Organization" ? "org" : "user")
      setResolvedKind(nextKind)
      if (nextKind === "user" && hasToken()) {
        void getUserProfileShowcase(prof.login || login)
          .then((sc) => {
            if (aliveRef.current && seq === reqSeqRef.current) setShowcase(sc)
          })
          .catch(() => {})
      } else {
        setShowcase(null)
      }

      if (isSelf) {
        const mine = await listAllMyRepos()
        if (!aliveRef.current || seq !== reqSeqRef.current) return
        const ownRepos = mine.filter(
          (r) => (r.ownerLogin || r.fullName.split("/")[0] || "").toLowerCase() === login.toLowerCase()
        )
        setRepos(ownRepos)
        setPage(1)
        setHasMore(false)
      } else {
        const res = await listAccountRepos(login, nextKind, 1, 100)
        if (!aliveRef.current || seq !== reqSeqRef.current) return
        setRepos(res.repos)
        setPage(1)
        setHasMore(res.hasMore)
      }
    } catch (e: any) {
      if (aliveRef.current && seq === reqSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqSeqRef.current) setLoading(false)
    }
  }

  async function loadMore() {
    if (loadingMore || !hasMore || isSelf) return
    setLoadingMore(true)
    try {
      const nextPage = page + 1
      const res = await listAccountRepos(login, resolvedKind, nextPage, 100)
      if (!aliveRef.current) return
      setRepos((prev) =>
        prev.concat(res.repos.filter((r) => !prev.some((p) => p.fullName === r.fullName)))
      )
      setPage(nextPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (aliveRef.current) showToast("加载更多失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setLoadingMore(false)
    }
  }

  async function handleToggleFollow() {
    if (followBusy || loading || isSelf || isOrg) return
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token", "warning")
      return
    }
    const target = !following
    setFollowBusy(true)
    try {
      if (target) await followUser(profile?.login || login)
      else await unfollowUser(profile?.login || login)
      if (!aliveRef.current) return
      setFollowing(target)
      setProfile((prev) =>
        prev
          ? { ...prev, followers: Math.max(0, prev.followers + (target ? 1 : -1)) }
          : prev
      )
      showToast(target ? `已关注 @${profile?.login || login}` : `已取消关注 @${profile?.login || login}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setFollowBusy(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    setShowcase(null)
    setFollowing(false)
    void loadInitial()
    return () => {
      aliveRef.current = false
      reqSeqRef.current++
    }
  }, [login, kind])

  const webUrl = profile?.htmlUrl || `https://github.com/${login}`
  const isOrg = profile ? profile.type === "Organization" : resolvedKind === "org"
  const exactRepoTotal = isSelf
    ? repos.length
    : profile != null
      ? Math.max(profile.publicRepos, repos.length)
      : repos.length

  return (
    <List
      navigationTitle={profile?.login || login}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={loadInitial}
      navigationDestination={{
        isPresented: openRelation !== null,
        onChanged: (presented: boolean) => { if (!presented) setOpenRelation(null) },
        content: openRelation === "events" ? (
          <UserEventsPage
            key={`${login}-events`}
            login={profile?.login || login}
            renderRepoDestination={renderRepoDestination}
          />
        ) : openRelation ? (
          <UserRelationsPage
            key={`${login}-${openRelation}`}
            login={profile?.login || login}
            mode={openRelation}
            renderRepoDestination={renderRepoDestination}
          />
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
        topBarTrailing: (
          <Menu title="更多" systemImage="ellipsis.circle">
            <Button
              title="复制 GitHub 链接"
              systemImage="link"
              action={async () => {
                await Pasteboard.setString(webUrl)
                showToast("已复制链接", "success")
              }}
            />
            <Button
              title="在浏览器中打开"
              systemImage="safari"
              action={() => openExternalUrl(webUrl)}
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
        <VStack alignment="leading" spacing={10} padding={{ vertical: 5 }}>
          <HStack alignment="center" spacing={12}>
            <AvatarView url={profile?.avatarUrl || initialAvatarUrl} size={48} />
            <VStack alignment="leading" spacing={2}>
              <Text font={18} fontWeight="bold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                {profile?.name || profile?.login || login}
              </Text>
              <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                @{profile?.login || login}
              </Text>
            </VStack>
            <Spacer />
            {!isOrg && !isSelf && hasToken() ? (
              <Button
                buttonStyle="plain"
                disabled={followBusy || loading}
                action={() => void handleToggleFollow()}
              >
                <HStack
                  alignment="center"
                  spacing={4}
                  padding={{ horizontal: 11, vertical: 6 }}
                  background={
                    <RoundedRectangle
                      cornerRadius={9}
                      fill={following ? SOFT_BG.pillIdle : SOFT_BG.blue}
                    />
                  }
                  overlay={
                    <RoundedRectangle
                      cornerRadius={9}
                      stroke={{
                        shapeStyle: following
                          ? CARD_BORDER.pillIdle
                          : CARD_BORDER.pillStar,
                        strokeStyle: { lineWidth: 1 },
                      }}
                    />
                  }
                  fixedSize
                >
                  <Image
                    systemName={following ? "checkmark" : "person.badge.plus"}
                    font={11}
                    fontWeight="semibold"
                    foregroundStyle={following ? COLOR_LABEL : COLOR_ACCENT}
                  />
                  <Text
                    font={12}
                    fontWeight="semibold"
                    foregroundStyle={following ? COLOR_LABEL : COLOR_ACCENT}
                    lineLimit={1}
                  >
                    {followBusy ? "处理中…" : following ? "已关注" : "关注"}
                  </Text>
                </HStack>
              </Button>
            ) : (
              <ZStack
                alignment="center"
                background={<Capsule fill={isOrg ? SOFT_BG.purple : SOFT_BG.blue} />}
                fixedSize
              >
                <Text
                  font={11}
                  fontWeight="semibold"
                  foregroundStyle={isOrg ? COLOR_PURPLE : COLOR_ACCENT}
                  padding={{ horizontal: 8, vertical: 3 }}
                >
                  {isOrg ? "组织" : "人员"}
                </Text>
              </ZStack>
            )}
          </HStack>

          {profile?.bio ? (
            <Text font={14} foregroundStyle={COLOR_LABEL}>{profile.bio}</Text>
          ) : null}

          {profile?.company || profile?.location ? (
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
              {[profile.company, profile.location].filter(Boolean).join(" · ")}
            </Text>
          ) : null}

          {profile ? (
            <HStack alignment="center" spacing={8}>
              <HStack
                alignment="center"
                spacing={4}
                padding={{ horizontal: 9, vertical: 5 }}
                background={<RoundedRectangle cornerRadius={8} fill={SOFT_BG.tile} />}
                fixedSize
              >
                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {isSelf ? "仓库" : "公开仓库"}
                </Text>
                <Text font={12} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                  {String(exactRepoTotal)}
                </Text>
              </HStack>

              {!isOrg ? (
                <Button
                  buttonStyle="plain"
                  action={() => setOpenRelation("followers")}
                >
                  <HStack
                    alignment="center"
                    spacing={4}
                    padding={{ horizontal: 9, vertical: 5 }}
                    background={<RoundedRectangle cornerRadius={8} fill={SOFT_BG.pillIdle} />}
                    overlay={
                      <RoundedRectangle
                        cornerRadius={8}
                        stroke={{ shapeStyle: CARD_BORDER.pillIdle, strokeStyle: { lineWidth: 0.8 } }}
                      />
                    }
                    fixedSize
                  >
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>粉丝</Text>
                    <Text font={12} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                      {String(profile.followers)}
                    </Text>
                    <Image systemName="chevron.right" font={9} fontWeight="semibold" foregroundStyle={COLOR_TERTIARY_LABEL} />
                  </HStack>
                </Button>
              ) : null}

              {!isOrg ? (
                <Button
                  buttonStyle="plain"
                  action={() => setOpenRelation("following")}
                >
                  <HStack
                    alignment="center"
                    spacing={4}
                    padding={{ horizontal: 9, vertical: 5 }}
                    background={<RoundedRectangle cornerRadius={8} fill={SOFT_BG.pillIdle} />}
                    overlay={
                      <RoundedRectangle
                        cornerRadius={8}
                        stroke={{ shapeStyle: CARD_BORDER.pillIdle, strokeStyle: { lineWidth: 0.8 } }}
                      />
                    }
                    fixedSize
                  >
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>关注</Text>
                    <Text font={12} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                      {String(profile.following)}
                    </Text>
                    <Image systemName="chevron.right" font={9} fontWeight="semibold" foregroundStyle={COLOR_TERTIARY_LABEL} />
                  </HStack>
                </Button>
              ) : null}
              {!isOrg ? (
                <Button
                  buttonStyle="plain"
                  action={() => setOpenRelation("events")}
                >
                  <HStack
                    alignment="center"
                    spacing={4}
                    padding={{ horizontal: 9, vertical: 5 }}
                    background={<RoundedRectangle cornerRadius={8} fill={SOFT_BG.pillIdle} />}
                    overlay={
                      <RoundedRectangle
                        cornerRadius={8}
                        stroke={{ shapeStyle: CARD_BORDER.pillIdle, strokeStyle: { lineWidth: 0.8 } }}
                      />
                    }
                    fixedSize
                  >
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>动态</Text>
                    <Image systemName="chevron.right" font={9} fontWeight="semibold" foregroundStyle={COLOR_TERTIARY_LABEL} />
                  </HStack>
                </Button>
              ) : null}
            </HStack>
          ) : null}
        </VStack>
      </Section>

      {!isOrg && showcase && showcase.weeks.length > 0 ? (
        <Section header={<Text>贡献热力图</Text>}>
          <ContributionHeatmapCard showcase={showcase} />
        </Section>
      ) : null}

      {!isOrg && showcase && showcase.pinnedRepos.length > 0 ? (
        <Section header={<Text>置顶仓库（Pinned）</Text>}>
          {showcase.pinnedRepos.map((pin) => {
            const pinnedRepoObj: GitHubRepo = {
              name: pin.name,
              fullName: pin.fullName,
              ownerLogin: pin.fullName.split("/")[0] || login,
              url: `https://github.com/${pin.fullName}.git`,
              htmlUrl: `https://github.com/${pin.fullName}`,
              private: pin.private,
              description: pin.description,
              defaultBranch: "main",
              updatedAt: "",
              stargazersCount: pin.stargazersCount,
              forksCount: pin.forksCount,
              language: pin.language,
              fork: false,
            }
            const pinRow = (
              <VStack alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                <HStack alignment="center" spacing={6}>
                  <Image systemName="pin.fill" font={11} foregroundStyle={COLOR_ACCENT} />
                  <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {pin.name}
                  </Text>
                </HStack>
                {pin.description ? (
                  <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                    {pin.description}
                  </Text>
                ) : null}
                <HStack alignment="center" spacing={10}>
                  {pin.language ? (
                    <LanguageDot language={pin.language} fontSize={11} dotSize={7} />
                  ) : null}
                  {pin.stargazersCount > 0 ? (
                    <HStack alignment="center" spacing={3} fixedSize>
                      <Image systemName="star.fill" font={10} foregroundStyle={COLOR_ORANGE} />
                      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {formatCompactCount(pin.stargazersCount)}
                      </Text>
                    </HStack>
                  ) : null}
                </HStack>
              </VStack>
            )
            return renderRepoDestination ? (
              <NavigationLink key={pin.fullName} destination={renderRepoDestination(pinnedRepoObj)}>
                {pinRow}
              </NavigationLink>
            ) : (
              <Button
                key={pin.fullName}
                buttonStyle="plain"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => openExternalUrl(`https://github.com/${pin.fullName}`)}
              >
                {pinRow}
              </Button>
            )
          })}
        </Section>
      ) : null}

      <Section
        header={
          <HStack alignment="center">
            <Text>{isSelf ? "全部仓库" : "全部公开仓库"}</Text>
            <Spacer />
            {exactRepoTotal > 0 || !loading ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {String(exactRepoTotal)}
              </Text>
            ) : null}
          </HStack>
        }
      >
        {loading && repos.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载仓库…</Text>
          </HStack>
        ) : repos.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无仓库</Text>
        ) : (
          repos.map((repo) => {
            const row = (
              <VStack alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                  {repo.name}
                </Text>
                {repo.description ? (
                  <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                    {repo.description}
                  </Text>
                ) : null}
                <HStack alignment="center" spacing={10}>
                  {repo.language ? (
                    <LanguageDot language={repo.language} fontSize={11} dotSize={7} />
                  ) : null}
                  {repo.stargazersCount > 0 ? (
                    <HStack alignment="center" spacing={3} fixedSize>
                      <Image systemName="star.fill" font={10} foregroundStyle={COLOR_ORANGE} />
                      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {formatCompactCount(repo.stargazersCount)}
                      </Text>
                    </HStack>
                  ) : null}
                  <Spacer />
                  {repo.updatedAt ? (
                    <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL}>
                      {relativeTime(repo.updatedAt)}
                    </Text>
                  ) : null}
                </HStack>
              </VStack>
            )
            return renderRepoDestination ? (
              <NavigationLink key={repo.fullName} destination={renderRepoDestination(repo)}>
                {row}
              </NavigationLink>
            ) : (
              <Button
                key={repo.fullName}
                buttonStyle="plain"
                action={() => openExternalUrl(repo.htmlUrl || `https://github.com/${repo.fullName}`)}
              >
                {row}
              </Button>
            )
          })
        )}

        {hasMore ? (
          <Button
            title={loadingMore ? "加载中…" : "加载更多仓库"}
            action={() => void loadMore()}
            disabled={loadingMore}
          />
        ) : null}
      </Section>
    </List>
  )
}

/** 仓库贡献者列表页 */
export function RepoContributorsPage({
  fullName,
  renderRepoDestination,
}: {
  fullName: string
  renderRepoDestination?: RepoDestinationBuilder
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [items, setItems] = useState<GitHubContributor[]>([])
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
      const res = await listRepoContributors(fullName, targetPage, 30)
      if (!aliveRef.current) return
      setItems((prev) =>
        append
          ? prev.concat(res.items.filter((c) => !prev.some((p) => p.login === c.login)))
          : res.items
      )
      setPage(targetPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (!aliveRef.current) return
      if (append) showToast("加载更多失败：" + String(e?.message || e), "error")
      else setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [fullName])

  return (
    <List
      navigationTitle="贡献者"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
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
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section>
        {loading && items.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载贡献者…</Text>
          </HStack>
        ) : items.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无贡献者记录</Text>
        ) : (
          items.map((c) => (
            <NavigationLink
              key={c.login}
              destination={
                <MemberProfilePage
                  login={c.login}
                  kind={c.type === "Organization" ? "org" : "user"}
                  initialAvatarUrl={c.avatarUrl}
                  renderRepoDestination={renderRepoDestination}
                />
              }
            >
              <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                <AvatarView url={c.avatarUrl} size={34} />
                <VStack alignment="leading" spacing={2}>
                  <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {c.login}
                  </Text>
                  <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                    {c.contributions} 次提交
                  </Text>
                </VStack>
                <Spacer />
              </HStack>
            </NavigationLink>
          ))
        )}

        {hasMore ? (
          <Button
            title={loadingMore ? "加载中…" : "加载更多"}
            action={() => void loadPage(page + 1, true)}
            disabled={loadingMore}
          />
        ) : null}
      </Section>
    </List>
  )
}

/** 仓库关注者（Watchers / Subscribers）列表页 */
export function RepoWatchersPage({
  fullName,
  renderRepoDestination,
}: {
  fullName: string
  renderRepoDestination?: RepoDestinationBuilder
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [items, setItems] = useState<GitHubAccountSummary[]>([])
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
      const res = await listRepoWatchers(fullName, targetPage, 30)
      if (!aliveRef.current) return
      setItems((prev) =>
        append
          ? prev.concat(res.items.filter((a) => !prev.some((p) => p.login === a.login)))
          : res.items
      )
      setPage(targetPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (!aliveRef.current) return
      if (append) showToast("加载更多失败：" + String(e?.message || e), "error")
      else setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [fullName])

  return (
    <List
      navigationTitle="关注者"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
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
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section>
        {loading && items.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载关注者…</Text>
          </HStack>
        ) : items.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无关注者</Text>
        ) : (
          items.map((account) => (
            <NavigationLink
              key={account.login}
              destination={
                <MemberProfilePage
                  login={account.login}
                  kind={account.type === "Organization" ? "org" : "user"}
                  initialAvatarUrl={account.avatarUrl}
                  renderRepoDestination={renderRepoDestination}
                />
              }
            >
              <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                <AvatarView url={account.avatarUrl} size={34} />
                <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                  {account.login}
                </Text>
                <Spacer />
              </HStack>
            </NavigationLink>
          ))
        )}

        {hasMore ? (
          <Button
            title={loadingMore ? "加载中…" : "加载更多"}
            action={() => void loadPage(page + 1, true)}
            disabled={loadingMore}
          />
        ) : null}
      </Section>
    </List>
  )
}

/** 仓库开源许可协议全文页 */
export function RepoLicensePage({
  fullName,
  initialTitle,
}: {
  fullName: string
  initialTitle?: string
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [license, setLicense] = useState<GitHubRepoLicense | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const next = await getRepoLicense(fullName)
      if (aliveRef.current) setLicense(next)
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
  }, [fullName])

  return (
    <List
      navigationTitle={initialTitle || "许可"}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load()}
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
        topBarTrailing: license ? (
          <Menu title="更多" systemImage="ellipsis.circle">
            {license.content ? (
              <Button
                title="复制协议全文"
                systemImage="doc.on.doc"
                action={async () => {
                  await Pasteboard.setString(license.content)
                  showToast("已复制许可协议文本", "success")
                }}
              />
            ) : null}
            {license.htmlUrl ? (
              <Button
                title="在浏览器中打开"
                systemImage="safari"
                action={() => openExternalUrl(license.htmlUrl)}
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
      ) : null}

      {loading && !license ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在读取许可协议…</Text>
          </HStack>
        </Section>
      ) : !license ? (
        <Section>
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该仓库未设置开源许可协议</Text>
        </Section>
      ) : (
        <>
          <Section header={<Text>协议信息</Text>}>
            <HStack>
              <Text foregroundStyle={COLOR_LABEL}>名称</Text>
              <Spacer />
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>{license.name}</Text>
            </HStack>
            {license.spdxId && license.spdxId !== "NOASSERTION" ? (
              <HStack>
                <Text foregroundStyle={COLOR_LABEL}>SPDX 标识</Text>
                <Spacer />
                <Text foregroundStyle={COLOR_ACCENT}>{license.spdxId}</Text>
              </HStack>
            ) : null}
            <HStack>
              <Text foregroundStyle={COLOR_LABEL}>文件</Text>
              <Spacer />
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>{license.path}</Text>
            </HStack>
          </Section>

          {license.content ? (
            <Section header={<Text textCase={null}>{license.path}</Text>}>
              <Text font={{ name: "Menlo", size: 12 }} foregroundStyle={COLOR_LABEL}>
                {license.content}
              </Text>
            </Section>
          ) : null}
        </>
      )}
    </List>
  )
}

/** 仓库星标用户列表页（Stargazers） */
export function RepoStargazersPage({
  fullName,
  renderRepoDestination,
}: {
  fullName: string
  renderRepoDestination?: RepoDestinationBuilder
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [items, setItems] = useState<GitHubAccountSummary[]>([])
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
      const res = await listRepoStargazers(fullName, targetPage, 30)
      if (!aliveRef.current) return
      setItems((prev) =>
        append
          ? prev.concat(res.items.filter((a) => !prev.some((p) => p.login === a.login)))
          : res.items
      )
      setPage(targetPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (!aliveRef.current) return
      if (append) showToast("加载更多失败：" + String(e?.message || e), "error")
      else setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [fullName])

  return (
    <List
      navigationTitle="星标用户"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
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
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section>
        {loading && items.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载星标用户…</Text>
          </HStack>
        ) : items.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无星标用户</Text>
        ) : (
          items.map((account) => (
            <NavigationLink
              key={account.login}
              destination={
                <MemberProfilePage
                  login={account.login}
                  kind={account.type === "Organization" ? "org" : "user"}
                  initialAvatarUrl={account.avatarUrl}
                  renderRepoDestination={renderRepoDestination}
                />
              }
            >
              <HStack alignment="center" spacing={10} padding={{ vertical: 3 }}>
                <AvatarView url={account.avatarUrl} size={34} />
                <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                  {account.login}
                </Text>
                <Spacer />
              </HStack>
            </NavigationLink>
          ))
        )}

        {hasMore ? (
          <Button
            title={loadingMore ? "加载中…" : "加载更多"}
            action={() => void loadPage(page + 1, true)}
            disabled={loadingMore}
          />
        ) : null}
      </Section>
    </List>
  )
}

/** 按 Topic 主题探索同类开源仓库 */
export function TopicSearchReposPage({
  topic,
  renderRepoDestination,
  onClose,
}: {
  topic: string
  renderRepoDestination?: RepoDestinationBuilder
  onClose?: () => void
}) {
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
      const res = await searchRepositories(`topic:${topic}`, targetPage, 30)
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
      if (!aliveRef.current) return
      if (append) showToast("加载更多失败：" + String(e?.message || e), "error")
      else setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, false)
    return () => { aliveRef.current = false }
  }, [topic])

  return (
    <List
      navigationTitle={`#${topic}`}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => loadPage(1, false)}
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
            <Text>主题相关仓库</Text>
            <Spacer />
            {total > 0 ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                共 {formatCompactCount(total)} 个
              </Text>
            ) : null}
          </HStack>
        }
      >
        {loading && repos.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在搜索同类仓库…</Text>
          </HStack>
        ) : repos.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无相关仓库</Text>
        ) : (
          repos.map((repo) => {
            const row = (
              <HStack alignment="top" spacing={11} padding={{ vertical: 4 }}>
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
                        <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                          {formatCompactCount(repo.stargazersCount)}
                        </Text>
                      </HStack>
                    ) : null}
                    <Spacer />
                    {repo.updatedAt ? (
                      <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL}>
                        {relativeTime(repo.updatedAt)}
                      </Text>
                    ) : null}
                  </HStack>
                </VStack>
              </HStack>
            )
            return renderRepoDestination ? (
              <NavigationLink key={repo.fullName} destination={renderRepoDestination(repo)}>
                {row}
              </NavigationLink>
            ) : (
              <Button
                key={repo.fullName}
                buttonStyle="plain"
                action={() => openExternalUrl(repo.htmlUrl || `https://github.com/${repo.fullName}`)}
              >
                {row}
              </Button>
            )
          })
        )}

        {hasMore ? (
          <Button
            title={loadingMore ? "加载中…" : "加载更多"}
            action={() => void loadPage(page + 1, true)}
            disabled={loadingMore}
          />
        ) : null}
      </Section>
    </List>
  )
}
