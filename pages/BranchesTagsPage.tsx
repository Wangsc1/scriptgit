/**
 * pages/BranchesTagsPage.tsx - 仓库分支与标签管理页（v2.32）
 *
 * - 分支：查看全部分支及保护标记、新建分支、删除旧分支、设为仓库默认分支、点击查看该分支提交历史
 * - 标签（Tags）：分页浏览全部 Git Tags，点击查看对应提交详情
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
import type { GitHubBranch, GitHubTag } from "../types/github"
import {
  createRepoBranch,
  deleteRepoBranch,
  getRepo,
  listRepoBranchDetails,
  listRepoTags,
  updateRepoSettings,
} from "../api/githubApi"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { canAdminRepo, canWriteRepo } from "../utils/github"
import { BusyOverlay } from "../components/BusyOverlay"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { CommitDetailPage } from "./CommitDetailPage"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { shortOid } from "../utils/format"
import { SOFT_BG } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type TabMode = "branches" | "tags"

export function BranchesTagsPage({
  fullName,
  defaultBranch: initialDefaultBranch,
  initialTab = "branches",
  canWrite: initialCanWrite,
  canAdmin: initialCanAdmin,
  onDefaultBranchChanged,
  onClose,
}: {
  fullName: string
  defaultBranch?: string
  initialTab?: TabMode
  canWrite?: boolean
  canAdmin?: boolean
  onDefaultBranchChanged?: (nextBranch: string) => void
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [tab, setTab] = useState<TabMode>(initialTab)
  const [defaultBranch, setDefaultBranch] = useState(initialDefaultBranch || "")
  const [canWrite, setCanWrite] = useState(() => Boolean(initialCanWrite))
  const [canAdmin, setCanAdmin] = useState(() => Boolean(initialCanAdmin))
  const [branches, setBranches] = useState<GitHubBranch[]>([])
  const [tags, setTags] = useState<GitHubTag[]>([])
  const [tagsPage, setTagsPage] = useState(1)
  const [tagsHasMore, setTagsHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMoreTags, setLoadingMoreTags] = useState(false)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [showCreateBranch, setShowCreateBranch] = useState(false)
  const [newBranchName, setNewBranchName] = useState("")
  const [sourceBranch, setSourceBranch] = useState(initialDefaultBranch || "")
  const [createSaving, setCreateSaving] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [navTarget, setNavTarget] = useState<
    | { kind: "commits"; branch: string }
    | { kind: "commit"; sha: string }
    | null
  >(null)

  const aliveRef = useRef(true)

  async function loadAll() {
    setLoading(true)
    setError(null)
    try {
      const needRepoMeta = !initialDefaultBranch || initialCanWrite === undefined || initialCanAdmin === undefined
      const [branchList, tagPage, repoMeta] = await Promise.all([
        listRepoBranchDetails(fullName),
        listRepoTags(fullName, 1, 50).catch(() => ({ tags: [] as GitHubTag[], hasMore: false })),
        needRepoMeta ? getRepo(fullName).catch(() => null) : Promise.resolve(null),
      ])
      if (!aliveRef.current) return
      let resolvedDef = defaultBranch || initialDefaultBranch || ""
      if (repoMeta) {
        if (repoMeta.defaultBranch) {
          resolvedDef = repoMeta.defaultBranch
          setDefaultBranch(repoMeta.defaultBranch)
        }
        const currentLogin = getVerifiedUser()?.login || ""
        if (initialCanWrite === undefined) {
          setCanWrite(canWriteRepo(repoMeta, fullName, currentLogin))
        }
        if (initialCanAdmin === undefined) {
          setCanAdmin(canAdminRepo(repoMeta, fullName, currentLogin))
        }
      } else if (!resolvedDef && branchList[0]?.name) {
        resolvedDef = branchList[0].name
        setDefaultBranch(resolvedDef)
      }
      setBranches(branchList)
      if (!sourceBranch && branchList[0]?.name) {
        setSourceBranch(
          resolvedDef && branchList.some((b) => b.name === resolvedDef) ? resolvedDef : branchList[0].name
        )
      }
      setTags(tagPage.tags)
      setTagsPage(1)
      setTagsHasMore(tagPage.hasMore)
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadAll()
    return () => { aliveRef.current = false }
  }, [fullName])

  async function loadMoreTags() {
    if (loadingMoreTags || !tagsHasMore) return
    setLoadingMoreTags(true)
    try {
      const next = tagsPage + 1
      const res = await listRepoTags(fullName, next, 50)
      if (!aliveRef.current) return
      setTags((prev) => {
        const seen = new Set(prev.map((t) => t.name))
        return prev.concat(res.tags.filter((t) => !seen.has(t.name)))
      })
      setTagsPage(next)
      setTagsHasMore(res.hasMore)
    } catch (e: any) {
      if (aliveRef.current) showToast("加载更多标签失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setLoadingMoreTags(false)
    }
  }

  function openCreateSheet() {
    setNewBranchName("")
    setCreateError(null)
    const fallback = branches.some((b) => b.name === defaultBranch)
      ? defaultBranch
      : branches[0]?.name || defaultBranch
    setSourceBranch(fallback)
    setShowCreateBranch(true)
  }

  async function handleCreateBranch() {
    if (createSaving) return
    const cleanName = newBranchName.trim()
    if (!cleanName) {
      setCreateError("请输入新分支名称")
      return
    }
    const baseObj = branches.find((b) => b.name === sourceBranch)
    if (!baseObj?.sha) {
      setCreateError("未能获取源分支的最新提交 SHA，请刷新重试")
      return
    }
    setCreateSaving(true)
    setCreateError(null)
    try {
      await createRepoBranch(fullName, cleanName, baseObj.sha)
      if (!aliveRef.current) return
      setShowCreateBranch(false)
      showToast(`已创建分支 ${cleanName}`, "success")
      await loadAll()
    } catch (e: any) {
      if (aliveRef.current) setCreateError("创建分支失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreateSaving(false)
    }
  }

  async function handleDeleteBranch(branchName: string) {
    const ok = await Dialog.confirm({
      title: `删除远端分支「${branchName}」？`,
      message: "将直接从 GitHub 删除该分支引用，请确认重要提交已合并。",
      confirmLabel: "删除分支",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除 ${branchName}…`)
    try {
      await deleteRepoBranch(fullName, branchName)
      if (!aliveRef.current) return
      setBranches((prev) => prev.filter((b) => b.name !== branchName))
      showToast(`已删除分支 ${branchName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除分支失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleSetDefaultBranch(branchName: string) {
    const ok = await Dialog.confirm({
      title: `将「${branchName}」设为默认分支？`,
      message: "仓库默认展示分支、克隆默认检出与新 PR 默认目标都将切换为此分支。",
      confirmLabel: "确认切换",
    })
    if (ok !== true) return
    setBusyMessage(`正在切换默认分支…`)
    try {
      const updated = await updateRepoSettings(fullName, { default_branch: branchName })
      if (!aliveRef.current) return
      const nextDef = updated.defaultBranch || branchName
      setDefaultBranch(nextDef)
      onDefaultBranchChanged?.(nextDef)
      showToast(`默认分支已切换为 ${nextDef}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("切换失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle="分支与标签"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={loadAll}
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
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: canWrite && hasToken() ? (
          <Button title="新建分支" systemImage="plus" action={openCreateSheet} />
        ) : undefined,
      }}
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget?.kind === "commits" ? (
          <RemoteCommitsPage fullName={fullName} branch={navTarget.branch} />
        ) : navTarget?.kind === "commit" ? (
          <CommitDetailPage fullName={fullName} sha={navTarget.sha} />
        ) : <Text />,
      }}
      sheet={{
        isPresented: showCreateBranch,
        onChanged: (presented: boolean) => {
          if (!presented && !createSaving) {
            setShowCreateBranch(false)
            setCreateError(null)
          }
        },
        content: (
          <FormSheet
            navigationTitle="新建分支"
            confirmTitle={createSaving ? "创建中…" : "创建"}
            confirmDisabled={createSaving || !newBranchName.trim() || !sourceBranch}
            error={createError}
            onCancel={() => { setShowCreateBranch(false); setCreateError(null) }}
            onConfirm={() => void handleCreateBranch()}
          >
            <Section header={<Text>分支设置</Text>}>
              <FormRow
                label="新分支名"
                value={newBranchName}
                onChanged={setNewBranchName}
                prompt="例如 feat/new-feature"
              />
              {branches.length > 0 ? (
                <Picker title="基于分支" value={sourceBranch} onChanged={setSourceBranch}>
                  {branches.map((b) => (
                    <Text key={b.name} tag={b.name}>
                      {b.name === defaultBranch ? `${b.name}（默认）` : b.name}
                    </Text>
                  ))}
                </Picker>
              ) : null}
            </Section>
          </FormSheet>
        ),
      }}
    >
      <Section>
        <FilledSegmentedControl
          value={tab}
          options={[
            { value: "branches" as const, title: `分支（${branches.length}）` },
            { value: "tags" as const, title: `标签（${tags.length}${tagsHasMore ? "+" : ""}）` },
          ]}
          onChanged={setTab}
        />
      </Section>

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      {loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载…</Text>
          </HStack>
        </Section>
      ) : tab === "branches" ? (
        <Section header={<Text>全部分支</Text>}>
          {branches.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无分支</Text>
          ) : (
            branches.map((b) => {
              const isDef = b.name === defaultBranch
              return (
                <HStack key={b.name} alignment="center" spacing={10} padding={{ vertical: 2 }}>
                  <Button
                    buttonStyle="plain"
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    action={() => setNavTarget({ kind: "commits", branch: b.name })}
                  >
                    <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <HStack alignment="center" spacing={6}>
                        <Image systemName="arrow.triangle.branch" font={13} foregroundStyle={COLOR_ACCENT} />
                        <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                          {b.name}
                        </Text>
                        {isDef ? (
                          <ZStack alignment="center" background={<Capsule fill={SOFT_BG.blue} />} fixedSize>
                            <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} padding={{ horizontal: 6, vertical: 2 }}>
                              默认
                            </Text>
                          </ZStack>
                        ) : null}
                        {b.protected ? (
                          <ZStack alignment="center" background={<Capsule fill={SOFT_BG.orange} />} fixedSize>
                            <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_ORANGE} padding={{ horizontal: 6, vertical: 2 }}>
                              受保护
                            </Text>
                          </ZStack>
                        ) : null}
                      </HStack>
                      {b.sha ? (
                        <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL}>
                          {shortOid(b.sha)}
                        </Text>
                      ) : null}
                    </VStack>
                  </Button>
                  <Menu label={<Image systemName="ellipsis" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 6, vertical: 6 }} />}>
                    <Button
                      title="查看提交历史"
                      systemImage="clock.arrow.circlepath"
                      action={() => setNavTarget({ kind: "commits", branch: b.name })}
                    />
                    {canAdmin && hasToken() && !isDef ? (
                      <Button
                        title="设为默认分支"
                        systemImage="star"
                        action={() => void handleSetDefaultBranch(b.name)}
                      />
                    ) : null}
                    {canWrite && hasToken() && !isDef && !b.protected ? (
                      <Button
                        title="删除分支"
                        systemImage="trash"
                        role="destructive"
                        action={() => void handleDeleteBranch(b.name)}
                      />
                    ) : null}
                  </Menu>
                </HStack>
              )
            })
          )}
        </Section>
      ) : (
        <Section
          header={<Text>全部 Tags</Text>}
          footer={
            tagsHasMore ? (
              <HStack frame={{ maxWidth: "infinity" }}>
                <Spacer />
                <Button action={() => void loadMoreTags()} disabled={loadingMoreTags}>
                  <Text font={14} foregroundStyle={COLOR_ACCENT}>
                    {loadingMoreTags ? "加载中…" : "加载更多标签"}
                  </Text>
                </Button>
                <Spacer />
              </HStack>
            ) : undefined
          }
        >
          {tags.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该仓库暂无 Tag</Text>
          ) : (
            tags.map((tag) => (
              <Button
                key={tag.name}
                buttonStyle="plain"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => {
                  if (tag.sha) setNavTarget({ kind: "commit", sha: tag.sha })
                }}
              >
                <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
                  <Image systemName="tag.fill" font={13} foregroundStyle={COLOR_GREEN} />
                  <VStack alignment="leading" spacing={2}>
                    <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                      {tag.name}
                    </Text>
                    {tag.sha ? (
                      <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {shortOid(tag.sha)}
                      </Text>
                    ) : null}
                  </VStack>
                  <Spacer />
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
