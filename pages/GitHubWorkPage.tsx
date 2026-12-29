import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { groupedNavigation } from "../constants/theme"
import type {
  GitHubBranchCompare,
  GitHubIssueFilter,
  GitHubIssueItem,
  GitHubLabel,
  GitHubMilestone,
} from "../types/github"
import {
  compareRepoBranches,
  createIssue,
  createPullRequest,
  getRepo,
  listIssuesOrPulls,
  listRepoBranches,
  listRepoLabels,
  listRepoMilestones,
  loadRepoIssueTemplate,
  updateIssueItem,
} from "../api/githubApi"
import { getVerifiedUser, guardAccount, hasToken } from "../services/authStore"
import { deleteRepoSnapshot, getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { CreateIssueSheet } from "../components/CreateIssueSheet"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { useObservableField } from "../hooks/useObservableField"
import { AvatarView } from "../components/AvatarView"
import { GitHubLabelPills } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubItemDetailPage } from "./GitHubItemDetailPage"
import { MilestonesPage } from "./MilestonesPage"
import { relativeTime } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type ItemKind = 0 | 1 | 2

type FilterTab = 0 | 1 | 2
const FILTER_VALUES: Record<FilterTab, GitHubIssueFilter> = {
  0: "open",
  1: "closed",
  2: "all",
}
const PAGE_SIZE = 25

function GitHubItemRow({
  item,
  onSelect,
}: {
  item: GitHubIssueItem
  onSelect: () => void
}) {
  const statusColor = item.merged
    ? COLOR_PURPLE
    : item.state === "open"
      ? item.draft
        ? COLOR_SECONDARY_LABEL
        : COLOR_GREEN
      : COLOR_SECONDARY_LABEL
  const statusIcon = item.merged
    ? "arrow.triangle.merge"
    : item.state === "open"
      ? item.isPullRequest
        ? "arrow.triangle.merge"
        : "circle.circle"
      : "checkmark.circle.fill"

  return (
    <Button
      action={onSelect}
      buttonStyle="plain"
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      <HStack alignment="center" spacing={10} frame={{ maxWidth: "infinity" }}>
        <Image systemName={statusIcon} font={16} foregroundStyle={statusColor} />
        <VStack
          alignment="leading"
          spacing={3}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={2}>
            {item.draft ? `[草稿] ${item.title}` : item.title}
          </Text>
          <HStack alignment="center" spacing={6}>
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              #{item.number} ·
            </Text>
            <AvatarView url={item.author.avatarUrl} size={16} />
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {item.author.login} · {relativeTime(item.updatedAt)}
            </Text>
            {item.comments > 0 ? (
              <HStack spacing={2}>
                <Image systemName="bubble.left" font={11} foregroundStyle={COLOR_SECONDARY_LABEL} />
                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>{item.comments}</Text>
              </HStack>
            ) : null}
          </HStack>
          {item.labels.length > 0 ? (
            <GitHubLabelPills labels={item.labels} maxVisible={4} compact />
          ) : null}
        </VStack>
        <Image systemName="chevron.right" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
      </HStack>
    </Button>
  )
}

function CreatePullRequestSheet({
  fullName,
  branches,
  branchesLoading,
  initialBase,
  initialHead,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  fullName: string
  branches: string[]
  branchesLoading: boolean
  initialBase: string
  initialHead: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (payload: {
    base: string
    head: string
    title: string
    body: string
    draft: boolean
  }) => void
}) {
  const [base, setBase] = useState(initialBase)
  const [head, setHead] = useState(initialHead)
  const [draft, setDraft] = useState(false)
  const [compare, setCompare] = useState<GitHubBranchCompare | null>(null)
  const [comparing, setComparing] = useState(false)
  const titleField = useObservableField("")
  const bodyField = useObservableField("")

  useEffect(() => {
    setBase(initialBase)
    setHead(initialHead)
  }, [initialBase, initialHead])

  useEffect(() => {
    if (!base || !head || base === head) {
      setCompare(null)
      return
    }
    let alive = true
    setComparing(true)
    void compareRepoBranches(fullName, base, head)
      .then((cmp) => {
        if (!alive) return
        setCompare(cmp)
        // 仅当标题输入框仍完全为空时自动填入首条提交标题，绝不覆盖用户手动输入
        if (!titleField.getValue().trim() && cmp.commits.length > 0) {
          const firstLine = (cmp.commits[cmp.commits.length - 1]?.message || "").split("\n")[0].trim()
          if (firstLine) titleField.setValue(firstLine)
        }
      })
      .catch(() => {
        if (alive) setCompare(null)
      })
      .finally(() => {
        if (alive) setComparing(false)
      })
    return () => { alive = false }
  }, [fullName, base, head])

  return (
    <FormSheet
      navigationTitle="新建 Pull Request"
      confirmTitle={busy ? "创建中…" : "创建 PR"}
      confirmDisabled={
        busy ||
        branchesLoading ||
        !titleField.hasValidText ||
        !base ||
        !head ||
        base === head
      }
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm({
          base,
          head,
          title: titleField.getValue().trim(),
          body: bodyField.getValue(),
          draft,
        })
      }
    >
      <Section header={<Text>分支对比（目标 ← 源分支）</Text>}>
        {branchesLoading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载分支列表…</Text>
          </HStack>
        ) : branches.length < 2 ? (
          <Text font={13} foregroundStyle={COLOR_ORANGE}>
            仓库当前仅有 {branches.length} 个分支，至少需要 2 个不同分支才能创建同仓 PR。
          </Text>
        ) : (
          <>
            <Picker title="目标分支（base）" value={base} onChanged={setBase}>
              {branches.map((b) => (
                <Text key={`base-${b}`} tag={b}>{b}</Text>
              ))}
            </Picker>
            <Picker title="源分支（compare）" value={head} onChanged={setHead}>
              {branches.map((b) => (
                <Text key={`head-${b}`} tag={b}>{b}</Text>
              ))}
            </Picker>
            {base === head ? (
              <Text font={12} foregroundStyle={COLOR_ORANGE}>源分支与目标分支相同，请选择不同分支</Text>
            ) : comparing ? (
              <HStack spacing={6}>
                <ProgressView />
                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>正在对比提交差异…</Text>
              </HStack>
            ) : compare ? (
              <HStack alignment="center" spacing={6}>
                <Image
                  systemName={compare.aheadBy > 0 ? "checkmark.circle.fill" : "minus.circle"}
                  font={13}
                  foregroundStyle={compare.aheadBy > 0 ? COLOR_GREEN : COLOR_SECONDARY_LABEL}
                />
                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {compare.aheadBy > 0
                    ? `领先 ${compare.aheadBy} 个提交 · ${compare.filesPartial ? "仅显示已返回的" : "改动"} ${compare.filesCount} 个文件`
                    : "两个分支之间没有可合并的新提交"}
                </Text>
              </HStack>
            ) : null}
          </>
        )}
      </Section>
      <Section header={<Text>PR 信息</Text>}>
        <FormRow label="标题" observable={titleField.obs} prompt="输入 Pull Request 标题" />
        <FormRow label="说明" observable={bodyField.obs} prompt="改动内容与测试说明（支持 Markdown）" multiline />
        <Toggle title="创建为草稿（Draft PR）" value={draft} onChanged={setDraft} />
      </Section>
    </FormSheet>
  )
}

export function GitHubWorkPage({
  fullName,
  initialKind = 0,
  canWrite,
  initialCreateIssue = null,
  onClose,
}: {
  fullName: string
  initialKind?: number
  canWrite?: boolean
  initialCreateIssue?: { template?: string; title?: string; body?: string; labels?: string[] } | null
  onClose?: () => void
}) {
  const snapRepo = getRepoSnapshot(fullName)?.repo
  const [isRepoArchived, setIsRepoArchived] = useState<boolean>(() => Boolean(snapRepo?.archived))
  const [resolvedCanWrite, setResolvedCanWrite] = useState<boolean>(() =>
    canWrite !== undefined
      ? canWrite
      : canWriteRepo(snapRepo, fullName, getVerifiedUser()?.login || "")
  )
  const effectiveCanWrite = canWrite !== undefined ? canWrite : resolvedCanWrite
  const [kind] = useState<ItemKind>(initialKind as ItemKind)
  const [filter, setFilter] = useState<FilterTab>(0)
  const [sortBy, setSortBy] = useState<"updated" | "created" | "comments">("updated")
  const [searchInput, setSearchInput] = useState("")
  const [appliedQuery, setAppliedQuery] = useState("")
  const [selectedLabel, setSelectedLabel] = useState<string>("")
  const [selectedMilestone, setSelectedMilestone] = useState<string>("")
  const [repoLabels, setRepoLabels] = useState<GitHubLabel[]>([])
  const [repoMilestones, setRepoMilestones] = useState<GitHubMilestone[]>([])
  const [items, setItems] = useState<GitHubIssueItem[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [creating, setCreating] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [issuePreset, setIssuePreset] = useState<{
    navTitle: string
    title: string
    body: string
    guideText?: string
    labels?: string[]
  }>({ navTitle: "新建 Issue", title: "", body: "" })
  const [createError, setCreateError] = useState<string | null>(null)
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null)
  const [showMilestones, setShowMilestones] = useState(false)

  // 新建 Pull Request 表单状态
  const [showCreatePr, setShowCreatePr] = useState(false)
  const [prBranches, setPrBranches] = useState<string[]>([])
  const [prBase, setPrBase] = useState("")
  const [prHead, setPrHead] = useState("")
  const [prBranchesLoading, setPrBranchesLoading] = useState(false)
  const [prCreateError, setPrCreateError] = useState<string | null>(null)

  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const requestRef = useRef(0)
  const pendingCreatedRef = useRef<GitHubIssueItem[]>([])
  const pushDetailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handledInitCreateRef = useRef(false)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      if (pushDetailTimerRef.current) clearTimeout(pushDetailTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!initialCreateIssue || handledInitCreateRef.current) return
    handledInitCreateRef.current = true
    if (!hasToken()) {
      showToast("请先在设置页配置 GitHub Token 后新建 Issue", "warning")
      return
    }
    let cancelled = false
    void (async () => {
      let navTitle = "新建 Issue"
      let title = initialCreateIssue.title || ""
      let body = initialCreateIssue.body || ""
      let guideText: string | undefined
      const presetLabels = Array.isArray(initialCreateIssue.labels)
        ? initialCreateIssue.labels.map((s) => String(s || "").trim()).filter(Boolean)
        : undefined
      if (initialCreateIssue.template) {
        try {
          const parsedTpl = await loadRepoIssueTemplate(fullName, initialCreateIssue.template)
          if (cancelled) return
          if (parsedTpl) {
            navTitle = parsedTpl.name || navTitle
            if (!title && parsedTpl.title) title = parsedTpl.title
            if (!body && parsedTpl.body) body = parsedTpl.body
            guideText = parsedTpl.guideText
          }
        } catch {
          // 模板不存在时回退空白新建 Issue
        }
      }
      if (cancelled || !aliveRef.current) return
      setCreateError(null)
      setIssuePreset({ navTitle, title, body, guideText, labels: presetLabels })
      setShowCreate(true)
    })()
    return () => { cancelled = true }
  }, [fullName, initialCreateIssue])

  function mergePending(
    list: GitHubIssueItem[],
    targetKind: ItemKind,
    targetFilter: FilterTab,
    targetLabel: string,
    targetQuery: string,
    targetMilestone: string
  ): GitHubIssueItem[] {
    if (
      pendingCreatedRef.current.length === 0 ||
      targetFilter === 1 ||
      targetLabel ||
      targetQuery ||
      targetMilestone
    ) {
      return list
    }
    const matchedKind = pendingCreatedRef.current.filter((p) =>
      targetKind === 1 ? p.isPullRequest : !p.isPullRequest
    )
    if (matchedKind.length === 0) return list
    pendingCreatedRef.current = pendingCreatedRef.current.filter(
      (p) => !list.some((it) => it.number === p.number)
    )
    const extras = pendingCreatedRef.current.filter((p) =>
      targetKind === 1 ? p.isPullRequest : !p.isPullRequest
    )
    return extras.length > 0 ? [...extras, ...list] : list
  }

  async function load(
    reset = true,
    targetFilter: FilterTab = filter,
    targetKind: ItemKind = kind,
    targetLabel: string = selectedLabel,
    targetQuery: string = appliedQuery,
    targetSort: "updated" | "created" | "comments" = sortBy,
    targetMilestone: string = selectedMilestone
  ) {
    if (!reset && (loading || loadingMore)) return
    const request = reset ? ++requestRef.current : requestRef.current
    const nextPage = reset ? 1 : page + 1
    if (reset) {
      setLoading(true)
      setLoadingMore(false)
    } else {
      setLoadingMore(true)
    }
    try {
      const result = await listIssuesOrPulls(
        fullName,
        targetKind === 1 ? "pr" : "issue",
        FILTER_VALUES[targetFilter],
        nextPage,
        PAGE_SIZE,
        targetLabel || undefined,
        {
          query: targetQuery || undefined,
          sort: targetSort,
          milestone: targetMilestone || undefined,
        }
      )
      if (!aliveRef.current || request !== requestRef.current) return
      setItems((current) =>
        reset
          ? mergePending(result.items, targetKind, targetFilter, targetLabel, targetQuery, targetMilestone)
          : [
              ...current,
              ...result.items.filter((it) => !current.some((c) => c.number === it.number)),
            ]
      )
      setPage(nextPage)
      setHasMore(result.hasMore)
    } catch (e: any) {
      if (aliveRef.current && request === requestRef.current) showToast("加载失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current && request === requestRef.current) {
        if (reset) setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  function refreshMilestones() {
    void listRepoMilestones(fullName, "open")
      .then((list) => {
        if (aliveRef.current) setRepoMilestones(list)
      })
      .catch(() => {})
  }

  useEffect(() => {
    let alive = true
    const cached = getRepoSnapshot(fullName)?.repo
    setIsRepoArchived(Boolean(cached?.archived))
    if (canWrite === undefined) {
      setResolvedCanWrite(canWriteRepo(cached, fullName, getVerifiedUser()?.login || ""))
    }
    void Promise.allSettled([
      listRepoLabels(fullName),
      listRepoMilestones(fullName, "open"),
      !cached && hasToken() ? getRepo(fullName) : Promise.resolve(null),
    ]).then(([lblRes, msRes, repoRes]) => {
      if (!alive) return
      if (lblRes.status === "fulfilled") setRepoLabels(lblRes.value)
      if (msRes.status === "fulfilled") setRepoMilestones(msRes.value)
      if (repoRes.status === "fulfilled" && repoRes.value) {
        setIsRepoArchived(Boolean(repoRes.value.archived))
        if (canWrite === undefined) {
          setResolvedCanWrite(canWriteRepo(repoRes.value, fullName, getVerifiedUser()?.login || ""))
        }
      }
    })
    return () => { alive = false }
  }, [fullName, canWrite])

  useEffect(() => {
    setItems([])
    void load(true)
    return () => {
      requestRef.current++
    }
  }, [fullName, filter, kind, selectedLabel, appliedQuery, sortBy, selectedMilestone])

  async function openCreatePrSheet() {
    setPrCreateError(null)
    setShowCreatePr(true)
    setPrBranchesLoading(true)
    try {
      const names = await listRepoBranches(fullName)
      if (!aliveRef.current) return
      setPrBranches(names)
      const snap = getRepoSnapshot(fullName)
      const def = snap?.repo?.defaultBranch && names.includes(snap.repo.defaultBranch)
        ? snap.repo.defaultBranch
        : names[0] || ""
      const other = names.find((n) => n !== def) || def
      setPrBase(def)
      setPrHead(other)
    } catch (e: any) {
      if (aliveRef.current) setPrCreateError("读取分支列表失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setPrBranchesLoading(false)
    }
  }

  async function handleCreate(title: string, body: string) {
    if (creating) return
    setCreating(true)
    setCreateError(null)
    try {
      const checkAccount = guardAccount()
      let created = await createIssue(fullName, { title, body })
      if (!aliveRef.current) return
      try { checkAccount() } catch {
        setShowCreate(false)
        showToast("Issue 已创建，账号已变化，未继续修改标签", "warning")
        return
      }
      if (issuePreset.labels && issuePreset.labels.length > 0) {
        try {
          created = await updateIssueItem(fullName, created.number, { labels: issuePreset.labels })
        } catch {
          // 非写权限用户无法附带标签，保留已创建 Issue
        }
      }
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      pendingCreatedRef.current = [created, ...pendingCreatedRef.current]
      setShowCreate(false)
      const hadActiveFilter = Boolean(filter !== 0 || selectedLabel || selectedMilestone || appliedQuery)
      if (hadActiveFilter) {
        setFilter(0)
        setSelectedLabel("")
        setSelectedMilestone("")
        setSearchInput("")
        setAppliedQuery("")
      } else {
        await load(true, 0, 0, "", "", sortBy, "")
      }
      showToast("Issue 已创建：#" + created.number, "success")
      if (pushDetailTimerRef.current) clearTimeout(pushDetailTimerRef.current)
      pushDetailTimerRef.current = setTimeout(() => {
        if (aliveRef.current) setSelectedNumber(created.number)
      }, 320)
    } catch (e: any) {
      if (aliveRef.current) setCreateError("创建 Issue 失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreating(false)
    }
  }

  async function handleCreatePr(payload: {
    base: string
    head: string
    title: string
    body: string
    draft: boolean
  }) {
    if (creating) return
    if (!payload.title.trim()) {
      setPrCreateError("请输入 Pull Request 标题")
      return
    }
    if (!payload.base || !payload.head || payload.base === payload.head) {
      setPrCreateError("请选择两个不同的分支进行对比合并")
      return
    }
    setCreating(true)
    setPrCreateError(null)
    try {
      const created = await createPullRequest(fullName, {
        title: payload.title.trim(),
        body: payload.body,
        base: payload.base,
        head: payload.head,
        draft: payload.draft,
      })
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      pendingCreatedRef.current = [created, ...pendingCreatedRef.current]
      setShowCreatePr(false)
      const hadActiveFilter = Boolean(filter !== 0 || selectedLabel || selectedMilestone || appliedQuery)
      if (hadActiveFilter) {
        setFilter(0)
        setSelectedLabel("")
        setSelectedMilestone("")
        setSearchInput("")
        setAppliedQuery("")
      } else {
        await load(true, 0, 1, "", "", sortBy, "")
      }
      showToast("Pull Request 已创建：#" + created.number, "success")
      if (pushDetailTimerRef.current) clearTimeout(pushDetailTimerRef.current)
      pushDetailTimerRef.current = setTimeout(() => {
        if (aliveRef.current) setSelectedNumber(created.number)
      }, 320)
    } catch (e: any) {
      if (aliveRef.current) setPrCreateError("创建 PR 失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreating(false)
    }
  }

  const visibleItems = items
  const sectionTitle = kind === 1 ? "Pull Requests" : "Issues"
  const activeSheet = showCreate ? "issue" : showCreatePr ? "pr" : null

  return (
    <List
      navigationTitle={fullName}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load(true)}
      toolbar={
        <Toolbar>
          {onClose ? (
            <ToolbarItem placement="topBarLeading">
              <Button action={onClose}>
                <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
              </Button>
            </ToolbarItem>
          ) : null}
          <ToolbarItem placement="topBarTrailing">
            <Menu title="更多" systemImage="ellipsis">
              <Button
                title="管理里程碑"
                systemImage="flag"
                action={() => setShowMilestones(true)}
              />
              <Button
                title="按最近更新排序"
                systemImage={sortBy === "updated" ? "checkmark" : "clock"}
                action={() => setSortBy("updated")}
              />
              <Button
                title="按最新创建排序"
                systemImage={sortBy === "created" ? "checkmark" : "calendar"}
                action={() => setSortBy("created")}
              />
              <Button
                title="按最多评论排序"
                systemImage={sortBy === "comments" ? "checkmark" : "bubble.left.and.bubble.right"}
                action={() => setSortBy("comments")}
              />
            </Menu>
          </ToolbarItem>
          {hasToken() && !isRepoArchived ? (
            kind === 0 ? (
              <ToolbarItem placement="topBarTrailing">
                <Button
                  title="新建 Issue"
                  systemImage="plus"
                  action={() => {
                    setCreateError(null)
                    setIssuePreset({ navTitle: "新建 Issue", title: "", body: "" })
                    setShowCreate(true)
                  }}
                  disabled={creating}
                />
              </ToolbarItem>
            ) : kind === 1 && effectiveCanWrite ? (
              <ToolbarItem placement="topBarTrailing">
                <Button
                  title="新建 PR"
                  systemImage="plus"
                  action={() => void openCreatePrSheet()}
                  disabled={creating}
                />
              </ToolbarItem>
            ) : null
          ) : null}
        </Toolbar>
      }
      navigationDestination={{
        isPresented: selectedNumber != null || showMilestones,
        onChanged: (presented: boolean) => {
          if (!presented) {
            const wasMilestones = showMilestones
            setSelectedNumber(null)
            setShowMilestones(false)
            if (wasMilestones) {
              refreshMilestones()
            }
          }
        },
        content: showMilestones ? (
          <MilestonesPage key={`ms-${fullName}`} fullName={fullName} canWrite={effectiveCanWrite} />
        ) : selectedNumber != null ? (
          <GitHubItemDetailPage
            key={`${fullName}-${selectedNumber}`}
            fullName={fullName}
            number={selectedNumber}
            canWrite={effectiveCanWrite}
            onItemChanged={(updated) => {
              setItems((prev) => {
                const filterState = FILTER_VALUES[filter]
                const mismatchState =
                  (filterState === "open" && updated.state !== "open") ||
                  (filterState === "closed" && updated.state !== "closed")
                if (mismatchState) {
                  return prev.filter((it) => it.number !== updated.number)
                }
                const exists = prev.some((it) => it.number === updated.number)
                if (!exists) return prev
                return prev.map((it) => (it.number === updated.number ? { ...it, ...updated } : it))
              })
            }}
          />
        ) : <Text>加载中…</Text>,
      }}
      sheet={{
        isPresented: activeSheet !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !creating) {
            setShowCreate(false)
            setShowCreatePr(false)
            setCreateError(null)
            setPrCreateError(null)
          }
        },
        content: activeSheet === "issue" ? (
          <CreateIssueSheet
            key={`${fullName}-${issuePreset.navTitle}-${issuePreset.title}`}
            navigationTitle={issuePreset.navTitle}
            initialTitle={issuePreset.title}
            initialBody={issuePreset.body}
            guideText={issuePreset.guideText}
            busy={creating}
            error={createError}
            onCancel={() => setShowCreate(false)}
            onConfirm={handleCreate}
          />
        ) : activeSheet === "pr" ? (
          <CreatePullRequestSheet
            key={`pr-create-${fullName}`}
            fullName={fullName}
            branches={prBranches}
            branchesLoading={prBranchesLoading}
            initialBase={prBase}
            initialHead={prHead}
            busy={creating}
            error={prCreateError}
            onCancel={() => setShowCreatePr(false)}
            onConfirm={(payload) => void handleCreatePr(payload)}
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
    >
      <Section>
        <HStack alignment="center" spacing={8}>
          <Image systemName="magnifyingglass" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
          <TextField
            title={`搜索 ${sectionTitle}（支持关键词或 author:xxx）`}
            value={searchInput}
            onChanged={setSearchInput}
            onSubmit={() => setAppliedQuery(searchInput.trim())}
          />
          {searchInput || appliedQuery ? (
            <Button
              title="清除"
              action={() => {
                setSearchInput("")
                setAppliedQuery("")
              }}
            />
          ) : null}
          {searchInput.trim() && searchInput.trim() !== appliedQuery ? (
            <Button title="搜索" action={() => setAppliedQuery(searchInput.trim())} />
          ) : null}
        </HStack>
        <Picker
          title="状态"
          value={filter}
          onChanged={(value: number) => setFilter(value as FilterTab)}
        >
          <Text tag={0}>开放</Text>
          <Text tag={1}>已关闭</Text>
          <Text tag={2}>全部</Text>
        </Picker>
        {repoLabels.length > 0 ? (
          <Picker
            title="标签筛选"
            value={selectedLabel}
            onChanged={(value: string) => setSelectedLabel(value)}
          >
            <Text tag="">全部标签</Text>
            {repoLabels.map((lbl) => (
              <Text key={lbl.name} tag={lbl.name}>{lbl.name}</Text>
            ))}
          </Picker>
        ) : null}
        {repoMilestones.length > 0 ? (
          <Picker
            title="里程碑筛选"
            value={selectedMilestone}
            onChanged={(value: string) => setSelectedMilestone(value)}
          >
            <Text tag="">全部里程碑</Text>
            {repoMilestones.map((m) => (
              <Text key={m.number} tag={m.title}>{m.title}</Text>
            ))}
          </Picker>
        ) : null}
      </Section>

      <Section
        header={
          <HStack alignment="center">
            <Text>{sectionTitle}（{visibleItems.length}）</Text>
            {selectedLabel ? (
              <>
                <Spacer />
                <Button title={`清除「${selectedLabel}」`} action={() => setSelectedLabel("")} />
              </>
            ) : null}
          </HStack>
        }
        footer={hasMore ? (
          <HStack frame={{ maxWidth: "infinity" }}>
            <Spacer />
            <Button action={() => void load(false)} disabled={loadingMore}>
              <HStack spacing={4}>
                <Image systemName={loadingMore ? "hourglass" : "chevron.down"} font={14} foregroundStyle={COLOR_ACCENT} />
                <Text font={14} foregroundStyle={COLOR_ACCENT}>{loadingMore ? "加载中…" : "加载更多"}</Text>
              </HStack>
            </Button>
            <Spacer />
          </HStack>
        ) : undefined}
      >
        {loading ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>加载中…</Text>
        ) : visibleItems.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
            当前筛选下没有 {sectionTitle}
          </Text>
        ) : visibleItems.map((item) => (
          <GitHubItemRow
            key={item.number}
            item={item}
            onSelect={() => setSelectedNumber(item.number)}
          />
        ))}
      </Section>
    </List>
  )
}

export default GitHubWorkPage
