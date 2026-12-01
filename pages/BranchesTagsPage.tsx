/**
 * pages/BranchesTagsPage.tsx - 仓库分支与标签管理页（v2.61）
 *
 * - 分支：查看列表/默认/保护标记、浏览代码与文件、查看保护规则详情、提交历史、新建/删除分支、设为默认分支
 * - 标签：分页查看、新建/删除 Tag、浏览 Tag 只读代码快照、查看对应提交、下载源码 ZIP
 * - 对比：支持任意两个分支/Tag 对比（RefComparePage）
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
  Toolbar,
  ToolbarItem,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  createRepoBranch,
  createRepoTag,
  deleteRepoBranch,
  deleteRepoTag,
  getBranchProtection,
  getRepo,
  listRepoBranchDetails,
  listRepoTags,
  resolveRepoArchiveDownload,
  updateRepoSettings,
} from "../api/githubApi"
import type { GitHubBranch, GitHubTag } from "../types/github"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { downloadAndPresentFile } from "../services/fileDownloader"
import { canAdminRepo, canWriteRepo } from "../utils/github"
import { shortOid } from "../utils/format"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { RemoteCommitsPage } from "./RemoteCommitsPage"
import { CommitDetailPage } from "./CommitDetailPage"
import { GitHubFilesPage } from "./GitHubFilesPage"
import { RefComparePage } from "./RefComparePage"
import { SOFT_BG } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type NavTarget =
  | { kind: "commits"; branch: string }
  | { kind: "commit"; sha: string }
  | { kind: "files"; ref: string; isTag?: boolean }
  | { kind: "compare"; base: string; head: string }

export function BranchesTagsPage({
  fullName,
  defaultBranch: initialDefaultBranch,
  canWrite: initialCanWrite,
  canAdmin: initialCanAdmin,
  initialTab = "branches",
  onDefaultBranchChanged,
  onClose,
}: {
  fullName: string
  defaultBranch?: string
  canWrite?: boolean
  canAdmin?: boolean
  initialTab?: "branches" | "tags"
  onDefaultBranchChanged?: (nextDefault: string) => void
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [tab, setTab] = useState<"branches" | "tags">(initialTab)
  const [defaultBranch, setDefaultBranch] = useState(initialDefaultBranch || "")
  const [canWrite, setCanWrite] = useState(initialCanWrite ?? false)
  const [canAdmin, setCanAdmin] = useState(initialCanAdmin ?? false)
  const [branches, setBranches] = useState<GitHubBranch[]>([])
  const [tags, setTags] = useState<GitHubTag[]>([])
  const [tagsPage, setTagsPage] = useState(1)
  const [tagsHasMore, setTagsHasMore] = useState(false)
  const [loadingMoreTags, setLoadingMoreTags] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [navTarget, setNavTarget] = useState<NavTarget | null>(null)

  const [sheetKind, setSheetKind] = useState<"branch" | "tag" | null>(null)
  const [newBranchName, setNewBranchName] = useState("")
  const [newTagName, setNewTagName] = useState("")
  const [sourceBranch, setSourceBranch] = useState("")
  const [createSaving, setCreateSaving] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const aliveRef = useRef(true)

  const allCompareRefs = useMemo(() => {
    const list: string[] = []
    const seen = new Set<string>()
    for (const b of branches) {
      if (!seen.has(b.name)) { seen.add(b.name); list.push(b.name) }
    }
    for (const t of tags) {
      if (!seen.has(t.name)) { seen.add(t.name); list.push(t.name) }
    }
    return list
  }, [branches, tags])

  async function loadAll() {
    setLoading(true)
    setError(null)
    try {
      const needRepoMeta =
        !initialDefaultBranch || initialCanWrite === undefined || initialCanAdmin === undefined
      const [branchList, tagPage, repoMeta] = await Promise.all([
        listRepoBranchDetails(fullName),
        listRepoTags(fullName, 1, 50),
        needRepoMeta ? getRepo(fullName).catch(() => null) : Promise.resolve(null),
      ])
      if (!aliveRef.current) return
      let resolvedDef = initialDefaultBranch || defaultBranch
      if (repoMeta) {
        if (!initialDefaultBranch) {
          resolvedDef = repoMeta.defaultBranch || branchList[0]?.name || ""
          setDefaultBranch(resolvedDef)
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

  function openCreateBranchSheet() {
    setNewBranchName("")
    setCreateError(null)
    const fallback = branches.some((b) => b.name === defaultBranch)
      ? defaultBranch
      : branches[0]?.name || defaultBranch
    setSourceBranch(fallback)
    setSheetKind("branch")
  }

  function openCreateTagSheet() {
    setNewTagName("")
    setCreateError(null)
    const fallback = branches.some((b) => b.name === defaultBranch)
      ? defaultBranch
      : branches[0]?.name || defaultBranch
    setSourceBranch(fallback)
    setSheetKind("tag")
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
      setSheetKind(null)
      showToast(`已创建分支 ${cleanName}`, "success")
      await loadAll()
    } catch (e: any) {
      if (aliveRef.current) setCreateError("创建分支失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreateSaving(false)
    }
  }

  async function handleCreateTag() {
    if (createSaving) return
    const cleanTag = newTagName.trim()
    if (!cleanTag) {
      setCreateError("请输入 Tag 名称（例如 v1.0.0）")
      return
    }
    const baseObj = branches.find((b) => b.name === sourceBranch)
    if (!baseObj?.sha) {
      setCreateError("未能获取目标分支的最新提交 SHA，请刷新重试")
      return
    }
    setCreateSaving(true)
    setCreateError(null)
    try {
      await createRepoTag(fullName, cleanTag, baseObj.sha)
      if (!aliveRef.current) return
      setSheetKind(null)
      showToast(`已创建标签 ${cleanTag}`, "success")
      setTab("tags")
      await loadAll()
    } catch (e: any) {
      if (aliveRef.current) setCreateError("创建标签失败：" + String(e?.message || e))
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

  async function handleDeleteTag(tagName: string) {
    const ok = await Dialog.confirm({
      title: `删除标签「${tagName}」？`,
      message: "将直接删除 GitHub 上的该 Git Tag 引用（不会删除关联提交）。",
      confirmLabel: "删除标签",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除标签 ${tagName}…`)
    try {
      await deleteRepoTag(fullName, tagName)
      if (!aliveRef.current) return
      setTags((prev) => prev.filter((t) => t.name !== tagName))
      showToast(`已删除标签 ${tagName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除标签失败：" + String(e?.message || e), "error")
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
    setBusyMessage("正在切换默认分支…")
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

  async function handleInspectProtection(branchName: string) {
    setBusyMessage("正在查询分支保护规则…")
    try {
      const info = await getBranchProtection(fullName, branchName)
      if (!aliveRef.current) return
      if (!info) {
        await Dialog.alert({
          title: `分支保护：${branchName}`,
          message: "该分支未启用分支保护规则，或当前 Token 无权查看保护详情。",
        })
        return
      }
      const lines = [
        `• 强制管理员遵守：${info.enforceAdmins ? "是" : "否"}`,
        `• 要求 PR 审查：${info.requirePullRequestReviews ? `是（至少 ${info.requiredApprovingReviewCount} 人批准）` : "否"}`,
        `• 要求状态检查：${info.requireStatusChecks ? (info.requiredStatusCheckContexts.length > 0 ? info.requiredStatusCheckContexts.join(", ") : "是") : "否"}`,
        `• 允许强制推送：${info.allowForcePushes ? "允许" : "禁止"}`,
        `• 允许删除分支：${info.allowDeletions ? "允许" : "禁止"}`,
      ]
      await Dialog.alert({
        title: `分支保护：${branchName}`,
        message: lines.join("\n"),
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("查询保护规则失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDownloadTagZip(tagName: string) {
    if (busyMessage) return
    setBusyMessage(`正在准备 ${tagName} 源码包…`)
    try {
      const resolved = await resolveRepoArchiveDownload(fullName, tagName)
      if (!aliveRef.current) return
      await downloadAndPresentFile(resolved.url, {
        filename: resolved.filename,
        headers: resolved.headers,
        onProgress: (p) => {
          if (!aliveRef.current) return
          const pct = Math.round(p * 100)
          setBusyMessage(
            pct > 0 && pct < 100
              ? `正在下载 ${resolved.filename} (${pct}%)…`
              : `正在下载 ${resolved.filename}…`
          )
        },
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("下载源码包失败：" + String(e?.message || e), "error")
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
      toolbar={
        <Toolbar>
          {onClose ? (
            <ToolbarItem placement="topBarLeading">
              <Button action={onClose}>
                <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
              </Button>
            </ToolbarItem>
          ) : null}
          {allCompareRefs.length >= 2 ? (
            <ToolbarItem placement="topBarTrailing">
              <Button
                title="对比"
                systemImage="arrow.left.arrow.right"
                action={() =>
                  setNavTarget({
                    kind: "compare",
                    base: defaultBranch || allCompareRefs[0],
                    head: allCompareRefs.find((r) => r !== (defaultBranch || allCompareRefs[0])) || allCompareRefs[1],
                  })
                }
              />
            </ToolbarItem>
          ) : null}
          {canWrite && hasToken() ? (
            <ToolbarItem placement="topBarTrailing">
              <Menu title="新建" systemImage="plus">
                <Button title="新建分支" systemImage="arrow.triangle.branch" action={openCreateBranchSheet} />
                <Button title="新建标签（Tag）" systemImage="tag" action={openCreateTagSheet} />
              </Menu>
            </ToolbarItem>
          ) : null}
        </Toolbar>
      }
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => { if (!presented) setNavTarget(null) },
        content: navTarget?.kind === "commits" ? (
          <RemoteCommitsPage fullName={fullName} branch={navTarget.branch} />
        ) : navTarget?.kind === "commit" ? (
          <CommitDetailPage fullName={fullName} sha={navTarget.sha} />
        ) : navTarget?.kind === "files" ? (
          <GitHubFilesPage
            fullName={fullName}
            initialBranch={navTarget.ref}
            isTagRef={Boolean(navTarget.isTag)}
            canWrite={canWrite && !navTarget.isTag}
          />
        ) : navTarget?.kind === "compare" ? (
          <RefComparePage
            fullName={fullName}
            refs={allCompareRefs}
            initialBase={navTarget.base}
            initialHead={navTarget.head}
          />
        ) : <Text />,
      }}
      sheet={{
        isPresented: sheetKind !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !createSaving) {
            setSheetKind(null)
            setCreateError(null)
          }
        },
        content: sheetKind === "branch" ? (
          <FormSheet
            navigationTitle="新建分支"
            confirmTitle={createSaving ? "创建中…" : "创建"}
            confirmDisabled={createSaving || !newBranchName.trim() || !sourceBranch}
            error={createError}
            onCancel={() => { setSheetKind(null); setCreateError(null) }}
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
        ) : sheetKind === "tag" ? (
          <FormSheet
            navigationTitle="新建标签（Tag）"
            confirmTitle={createSaving ? "创建中…" : "创建"}
            confirmDisabled={createSaving || !newTagName.trim() || !sourceBranch}
            error={createError}
            onCancel={() => { setSheetKind(null); setCreateError(null) }}
            onConfirm={() => void handleCreateTag()}
          >
            <Section header={<Text>标签设置</Text>}>
              <FormRow
                label="Tag 名称"
                value={newTagName}
                onChanged={setNewTagName}
                prompt="例如 v2.61"
              />
              {branches.length > 0 ? (
                <Picker title="指向分支最新提交" value={sourceBranch} onChanged={setSourceBranch}>
                  {branches.map((b) => (
                    <Text key={b.name} tag={b.name}>
                      {b.name === defaultBranch ? `${b.name}（默认）` : b.name}
                    </Text>
                  ))}
                </Picker>
              ) : null}
            </Section>
          </FormSheet>
        ) : <Text />,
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
                    action={() => setNavTarget({ kind: "files", ref: b.name })}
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
                      title="浏览代码与文件"
                      systemImage="folder"
                      action={() => setNavTarget({ kind: "files", ref: b.name })}
                    />
                    <Button
                      title="查看提交历史"
                      systemImage="clock.arrow.circlepath"
                      action={() => setNavTarget({ kind: "commits", branch: b.name })}
                    />
                    {defaultBranch && !isDef ? (
                      <Button
                        title={`与 ${defaultBranch} 对比`}
                        systemImage="arrow.left.arrow.right"
                        action={() => setNavTarget({ kind: "compare", base: defaultBranch, head: b.name })}
                      />
                    ) : null}
                    {b.protected ? (
                      <Button
                        title="查看分支保护规则"
                        systemImage="shield.lefthalf.filled"
                        action={() => void handleInspectProtection(b.name)}
                      />
                    ) : null}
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
              <HStack key={tag.name} alignment="center" spacing={10} padding={{ vertical: 2 }}>
                <Button
                  buttonStyle="plain"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => setNavTarget({ kind: "files", ref: tag.name, isTag: true })}
                >
                  <HStack alignment="center" spacing={10}>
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
                  </HStack>
                </Button>
                <Menu label={<Image systemName="ellipsis" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 6, vertical: 6 }} />}>
                  <Button
                    title="浏览此 Tag 代码快照"
                    systemImage="folder"
                    action={() => setNavTarget({ kind: "files", ref: tag.name, isTag: true })}
                  />
                  {tag.sha ? (
                    <Button
                      title="查看对应提交"
                      systemImage="doc.text.magnifyingglass"
                      action={() => setNavTarget({ kind: "commit", sha: tag.sha })}
                    />
                  ) : null}
                  {defaultBranch ? (
                    <Button
                      title={`与 ${defaultBranch} 对比`}
                      systemImage="arrow.left.arrow.right"
                      action={() => setNavTarget({ kind: "compare", base: tag.name, head: defaultBranch })}
                    />
                  ) : null}
                  <Button
                    title="下载源码 ZIP"
                    systemImage="doc.zipper"
                    action={() => void handleDownloadTagZip(tag.name)}
                  />
                  {canWrite && hasToken() ? (
                    <Button
                      title="删除标签"
                      systemImage="trash"
                      role="destructive"
                      action={() => void handleDeleteTag(tag.name)}
                    />
                  ) : null}
                </Menu>
              </HStack>
            ))
          )}
        </Section>
      )}
    </List>
  )
}

export default BranchesTagsPage
