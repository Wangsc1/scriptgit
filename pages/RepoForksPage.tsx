/**
 * pages/RepoForksPage.tsx - 仓库 Forks 列表页（v2.61）
 *
 * 按星标倒序分页展示所有 Fork 了本仓库的派生仓库，点击直接进入对应的仓库详情页。
 */

import {
  Button,
  HStack,
  Image,
  List,
  NavigationLink,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
  type VirtualNode,
} from "scripting"
import { groupedNavigation } from "../constants/theme"
import { listRepoForks } from "../api/githubApi"
import type { GitHubRepo } from "../types/git"
import { AvatarView } from "../components/AvatarView"
import { LanguageDot } from "../components/LanguageBadge"
import { formatCompactCount, relativeTime } from "../utils/format"
import {
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

export function RepoForksPage({
  fullName,
  renderRepoDestination,
}: {
  fullName: string
  renderRepoDestination: (repo: GitHubRepo) => VirtualNode
}) {
  const [forks, setForks] = useState<GitHubRepo[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)
  const reqSeqRef = useRef(0)

  async function load(targetPage = 1, append = false) {
    const seq = ++reqSeqRef.current
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const res = await listRepoForks(fullName, targetPage, 30)
      if (!aliveRef.current || seq !== reqSeqRef.current) return
      setForks((prev) =>
        append
          ? prev.concat(res.repos.filter((r) => !prev.some((p) => p.fullName === r.fullName)))
          : res.repos
      )
      setPage(targetPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (aliveRef.current && seq === reqSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqSeqRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load(1, false)
    return () => {
      aliveRef.current = false
      reqSeqRef.current++
    }
  }, [fullName])

  return (
    <List
      navigationTitle="Fork 列表"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load(1, false)}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 Forks…</Text>
          </HStack>
        </Section>
      ) : forks.length === 0 ? (
        <Section>
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无公开 Fork</Text>
        </Section>
      ) : (
        <Section
          header={<Text>派生仓库（按星标排序，共 {forks.length}{hasMore ? "+" : ""}）</Text>}
          footer={
            hasMore ? (
              <HStack frame={{ maxWidth: "infinity" }}>
                <Spacer />
                <Button
                  title={loadingMore ? "加载中…" : "加载更多"}
                  disabled={loadingMore}
                  action={() => void load(page + 1, true)}
                />
                <Spacer />
              </HStack>
            ) : undefined
          }
        >
          {forks.map((repo) => (
            <NavigationLink key={repo.fullName} destination={renderRepoDestination(repo)}>
              <VStack alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                <HStack alignment="center" spacing={8}>
                  <AvatarView url={repo.ownerAvatarUrl} size={20} />
                  <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {repo.fullName}
                  </Text>
                </HStack>
                {repo.description ? (
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                    {repo.description}
                  </Text>
                ) : null}
                <HStack alignment="center" spacing={10}>
                  {repo.language ? <LanguageDot language={repo.language} /> : null}
                  <HStack alignment="center" spacing={3}>
                    <Image systemName="star.fill" font={11} foregroundStyle={COLOR_ORANGE} />
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {formatCompactCount(repo.stargazersCount)}
                    </Text>
                  </HStack>
                  <Spacer />
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    更新于 {relativeTime(repo.pushedAt || repo.updatedAt)}
                  </Text>
                </HStack>
              </VStack>
            </NavigationLink>
          ))}
        </Section>
      )}
    </List>
  )
}

export default RepoForksPage
