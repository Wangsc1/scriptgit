/**
 * pages/RemoteCommitsPage.tsx - 远端提交历史页（v2.0）
 *
 * 按分支分页拉取 GitHub 远端提交、支持关键词/作者/SHA 筛选与 CI 检查状态展示，
 * 点击进入 CommitDetailPage 查看逐文件 Diff。
 */

import {
  Button,
  HStack,
  Image,
  List,
  NavigationLink,
  Picker,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  getCommitCheckStatuses,
  getRepoCommitsCount,
  listRepoBranches,
  listRepoCommits,
} from "../api/githubApi"
import { getRepoSnapshot } from "../services/detailCache"
import type {
  CommitCheckState,
  CommitCheckStatusMap,
  GitHubCommitSummary,
} from "../types/github"
import { AvatarView } from "../components/AvatarView"
import { CommitDetailPage } from "./CommitDetailPage"
import { commitBody, commitTitle, relativeTime, shortOid } from "../utils/format"
import { resolvedGitAuthorAvatarUrl } from "../utils/github"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function checkIcon(state: CommitCheckState): { icon: string; color: any } {
  switch (state) {
    case "success": return { icon: "checkmark.circle.fill", color: COLOR_GREEN }
    case "failure": return { icon: "xmark.circle.fill", color: COLOR_RED }
    case "pending": return { icon: "arrow.triangle.2.circlepath", color: COLOR_ORANGE }
    case "queued": return { icon: "clock", color: COLOR_ORANGE }
  }
}

export function RemoteCommitsPage({
  fullName,
  branch: initialBranch = "",
  filePath,
}: {
  fullName: string
  branch?: string
  filePath?: string
}) {
  const [branches, setBranches] = useState<string[]>([])
  const [branch, setBranch] = useState(initialBranch)
  const [commits, setCommits] = useState<GitHubCommitSummary[]>([])
  const [totalCount, setTotalCount] = useState<number | null>(() => {
    if (filePath) return null
    const snap = getRepoSnapshot(fullName)
    if (snap && snap.summary?.commitsCount != null && (!initialBranch || snap.branch === initialBranch)) {
      return snap.summary.commitsCount
    }
    return null
  })
  const [checks, setChecks] = useState<CommitCheckStatusMap>({})
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [query, setQuery] = useState("")
  const [authorFilter, setAuthorFilter] = useState("")
  const [appliedAuthor, setAppliedAuthor] = useState("")
  const [error, setError] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const reqRef = useRef(0)
  const commitsRef = useRef<GitHubCommitSummary[]>([])

  useEffect(() => {
    aliveRef.current = true
    void initLoad()
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [fullName, initialBranch, filePath])

  async function initLoad() {
    const seq = ++reqRef.current
    setLoading(true)
    setError(null)
    try {
      const names = await listRepoBranches(fullName).catch(() => [] as string[])
      if (!aliveRef.current || seq !== reqRef.current) return
      if (names.length === 0 && !initialBranch) {
        setBranches([])
        commitsRef.current = []
        setCommits([])
        setTotalCount(0)
        setHasMore(false)
        setLoading(false)
        return
      }
      const target = initialBranch || names[0] || ""
      const nextBranches =
        target && !names.includes(target) ? [target, ...names] : names
      setBranches(nextBranches)
      setBranch(target)
      await fetchPage(target, 1, true, seq)
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) {
        setError(String(e?.message || e))
        setLoading(false)
      }
    }
  }

  async function fetchPage(
    targetBranch: string,
    nextPage: number,
    reset: boolean,
    seqOverride?: number,
    authorOverride?: string
  ) {
    if (!reset && (loading || loadingMore)) return
    const seq = seqOverride ?? (reset ? ++reqRef.current : reqRef.current)
    const effectiveAuthor = (authorOverride !== undefined ? authorOverride : appliedAuthor).trim()
    if (reset) {
      setLoading(true)
      setLoadingMore(false)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const listPromise = listRepoCommits(fullName, {
        sha: targetBranch || undefined,
        path: filePath || undefined,
        author: effectiveAuthor || undefined,
        page: nextPage,
        perPage: 25,
      })
      const countPromise = reset
        ? getRepoCommitsCount(fullName, {
            sha: targetBranch || undefined,
            path: filePath || undefined,
            author: effectiveAuthor || undefined,
          })
        : Promise.resolve(undefined)
      const [res, exactCount] = await Promise.all([listPromise, countPromise])
      if (!aliveRef.current || seq !== reqRef.current) return
      setPage(nextPage)
      setHasMore(res.hasMore)
      const prevCommits = reset ? [] : commitsRef.current
      const seen = new Set(prevCommits.map((c) => c.sha))
      const nextList = reset
        ? res.commits
        : prevCommits.concat(res.commits.filter((c) => !seen.has(c.sha)))
      commitsRef.current = nextList
      setCommits(nextList)
      if (reset) {
        if (!res.hasMore) {
          setTotalCount(nextList.length)
        } else if (typeof exactCount === "number") {
          setTotalCount(exactCount)
        } else {
          setTotalCount(null)
        }
      } else if (!res.hasMore) {
        setTotalCount(nextList.length)
      }
      const shas = res.commits.map((c) => c.sha)
      if (shas.length > 0) {
        void getCommitCheckStatuses(fullName, shas)
          .then((map) => {
            if (aliveRef.current && seq === reqRef.current) {
              setChecks((prev) => (reset ? map : { ...prev, ...map }))
            }
          })
          .catch(() => {})
      }
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) {
        if (e?.status === 409 || /Git Repository is empty/i.test(String(e?.message || ""))) {
          commitsRef.current = []
          setCommits([])
          setTotalCount(0)
          setHasMore(false)
          setError(null)
        } else {
          setError(String(e?.message || e))
        }
      }
    } finally {
      if (aliveRef.current && seq === reqRef.current) {
        if (reset) setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  const visibleCommits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commits
    return commits.filter(
      (c) =>
        c.message.toLowerCase().includes(q) ||
        c.authorName.toLowerCase().includes(q) ||
        (c.authorLogin || "").toLowerCase().includes(q) ||
        c.sha.toLowerCase().startsWith(q)
    )
  }, [commits, query])

  const pageTitle = filePath
    ? `${filePath.split("/").pop() || filePath} · 历史`
    : "提交历史"

  return (
    <List
      navigationTitle={pageTitle}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => fetchPage(branch, 1, true)}
    >
      {filePath ? (
        <Section>
          <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL}>
            {filePath}
          </Text>
        </Section>
      ) : null}
      {branches.length > 0 ? (
        <Section>
          <Picker
            title="分支"
            value={branch}
            onChanged={(next: string) => {
              setBranch(next)
              void fetchPage(next, 1, true)
            }}
          >
            {branches.map((name) => (
              <Text key={name} tag={name}>{name}</Text>
            ))}
          </Picker>
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section
        header={
          <HStack alignment="center">
            <Text>
              {query.trim()
                ? `提交（匹配 ${visibleCommits.length}${totalCount != null ? ` / 共 ${totalCount}` : ""}）`
                : `提交（${totalCount != null ? totalCount : `${commits.length}${hasMore ? "+" : ""}`}）`}
            </Text>
            <Spacer />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {branch || "默认分支"}
            </Text>
          </HStack>
        }
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多提交"}
                disabled={loadingMore}
                action={() => void fetchPage(branch, page + 1, false)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        <HStack alignment="center" spacing={8}>
          <Image systemName="magnifyingglass" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
          <TextField title="本地筛选提交信息 / SHA" value={query} onChanged={setQuery} />
          {query ? (
            <Button buttonStyle="plain" action={() => setQuery("")}>
              <Image systemName="xmark.circle.fill" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
            </Button>
          ) : null}
        </HStack>
        <HStack alignment="center" spacing={8}>
          <Image systemName="person.crop.circle" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
          <TextField
            title="按作者远端检索（用户名或邮箱）"
            value={authorFilter}
            onChanged={setAuthorFilter}
          />
          {authorFilter.trim() !== appliedAuthor ? (
            <Button
              title="查询"
              action={() => {
                const next = authorFilter.trim()
                setAppliedAuthor(next)
                void fetchPage(branch, 1, true, undefined, next)
              }}
            />
          ) : appliedAuthor ? (
            <Button
              buttonStyle="plain"
              action={() => {
                setAuthorFilter("")
                setAppliedAuthor("")
                void fetchPage(branch, 1, true, undefined, "")
              }}
            >
              <Image systemName="xmark.circle.fill" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
            </Button>
          ) : null}
        </HStack>

        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在拉取提交…</Text>
          </HStack>
        ) : visibleCommits.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无匹配的提交</Text>
        ) : (
          visibleCommits.map((item) => {
            const ci = checks[item.sha.toLowerCase()]
            const visual = ci ? checkIcon(ci) : null
            const body = commitBody(item.message)
            return (
              <NavigationLink
                key={item.sha}
                destination={<CommitDetailPage fullName={fullName} sha={item.sha} />}
              >
                <VStack alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                  <HStack alignment="firstTextBaseline" spacing={6}>
                    {visual ? (
                      <Image
                        systemName={visual.icon}
                        font={14}
                        imageScale="small"
                        foregroundStyle={visual.color}
                        fixedSize
                      />
                    ) : null}
                    <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={2}>
                      {commitTitle(item.message) || "(无提交信息)"}
                    </Text>
                  </HStack>
                  {body ? (
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                      {body}
                    </Text>
                  ) : null}
                  <HStack alignment="center" spacing={6}>
                    <AvatarView
                      url={resolvedGitAuthorAvatarUrl(item.authorEmail, item.authorAvatarUrl)}
                      size={17}
                    />
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                      {item.authorLogin || item.authorName}
                      {item.date ? ` · ${relativeTime(item.date)}` : ""}
                    </Text>
                    <Spacer minLength={4} />
                    <ZStack
                      alignment="center"
                      background={<RoundedRectangle cornerRadius={5} fill={SOFT_BG.codeChip} />}
                      fixedSize
                    >
                      <Text
                        font={{ name: "Menlo", size: 11 }}
                        foregroundStyle={COLOR_SECONDARY_LABEL}
                        padding={{ horizontal: 6, vertical: 2 }}
                        lineLimit={1}
                      >
                        {shortOid(item.sha)}
                      </Text>
                    </ZStack>
                  </HStack>
                </VStack>
              </NavigationLink>
            )
          })
        )}
      </Section>
    </List>
  )
}
