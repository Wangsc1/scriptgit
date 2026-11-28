/**
 * pages/RepoListPage.tsx - 仓库列表页
 *
 * 展示仓库来源（本地/克隆）、GitHub 仓库公开/私有标识，
 * 与改动/待推送/待拉取/合并冲突摘要。
 * 待处理仓库置顶，待处理组与普通组内分别按名称 A→Z 展示。
 * 状态优先显示上次快照，再由实时查询逐行覆盖；未有快照的行显示加载图标。
 * 移除仓库时会清理 gitdir 缓存与访问书签（见 repoStore.removeRepo）。
 */

import {
  Capsule,
  List,
  ProgressView,
  RoundedRectangle,
  Section,
  Text,
  TextField,
  HStack,
  VStack,
  ZStack,
  Spacer,
  Image,
  Navigation,
  NavigationLink,
  Toolbar,
  ToolbarItem,
  Button,
  Menu,
  useState,
  useMemo,
  useRef,
  useEffect,
} from "scripting"
import type {
  RepoListStatus,
  RepoMeta,
  RepoSnapshot,
} from "../types/git"
import type { GitHubRepoVisibility } from "../types/github"
import {
  listRepos,
  addRepoByPicker,
  sourceLabel,
  updateBranchLastPulledAt,
} from "../services/repoStore"
import { getChanges, prepareRestoreScope, restoreWorktreeScope, type RestoreScopePlan, createStash, getRepoListStatus, initRepo, removeRepo, removeClonedRepository, autoPullFastForward } from "../services/gitService"
import { planCloneRemoval, cloneRemovalAlert, identityOf, type CloneRemovalPlan, type RemovalIdentity } from "../services/cloneRemoval"
import { BusyOverlay } from "../components/BusyOverlay"
import { buildCommitMessage, relativeTime, suggestPushTitle } from "../utils/format"
import { RepoDetailPage } from "./RepoDetailPage"
import { ClonePage } from "./ClonePage"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
} from "../constants/colors"
import { formatRepoListMergeSummary } from "../utils/mergeConflict"
import { githubRepoFromRemoteUrl } from "../utils/github"
import { yieldForUi } from "../utils/remoteProgress"
import { sortReposByGithubUpdated } from "../utils/repoSort"
import { useRepoListStatus, type RepoRefreshState } from "../hooks/useRepoListStatus"
import { getRepoPendingAlert } from "../utils/repoDetailAlerts"
import { useRepoSyncActions } from "../hooks/useRepoSyncActions"
import { useRepoVisibilities } from "../hooks/useRepoVisibilities"

function sameRepoList(a: RepoMeta[], b: RepoMeta[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i]
    if (
      x.bookmarkName !== y.bookmarkName ||
      x.name !== y.name ||
      x.source !== y.source ||
      x.remoteUrl !== y.remoteUrl ||
      x.githubUpdatedAt !== y.githubUpdatedAt ||
      x.lastPulledAt !== y.lastPulledAt
    ) return false
  }
  return true
}

export function RepoListPage() {
  // 关闭 present 的根界面（设置已独立为 Tab）
  const dismiss = Navigation.useDismiss()
  const [repos, setReposRaw] = useState<RepoMeta[]>(() => listRepos())
  function setRepos(next: RepoMeta[] | ((current: RepoMeta[]) => RepoMeta[])) {
    setReposRaw(previous => {
      const resolved = typeof next === "function" ? next(previous) : next
      return sameRepoList(previous, resolved) ? previous : resolved
    })
  }
  const [showClone, setShowClone] = useState(false)
  const [pendingDelete, setPendingDeleteState] = useState<RepoMeta | null>(null)
  // 克隆仓库：确认时已固定的文件夹计划与记录身份；非克隆来源为 null（保持仅移除记录的旧行为）。
  const deletePlan = useRef<{ plan: CloneRemovalPlan; identity: RemovalIdentity } | null>(null)
  const deleting = useRef(false)
  function setPendingDelete(repo: RepoMeta | null) {
    const plan = repo && repo.source === "clone" ? planCloneRemoval(repo.bookmarkName) : null
    deletePlan.current = repo && plan ? { plan, identity: identityOf(repo, plan) } : null
    setPendingDeleteState(repo)
  }
  const [pendingRestore, setPendingRestore] = useState<{ repo: RepoMeta; plan: RestoreScopePlan } | null>(null)
  const [restoringName, setRestoringName] = useState<string | null>(null)
  const restoring = useRef(false)
  const [stagingName, setStagingName] = useState<string | null>(null)
  const [alertState, setAlertState] = useState<{
    title: string
    message: string
  } | null>(null)
  const alertDismissGuard = useRef(false)
  const {
    statusMap, snapshotMap, repoRefreshMap, githubUpdatedProgress, refreshAll, refreshRepo, forgetRepo, appear, disappear,
  } = useRepoListStatus(setRepos)
  // 移除仓库忙态：删 gitdir 缓存对大仓库可能耗时，用全屏遮罩
  const [removingName, setRemovingName] = useState<string | null>(null)
  const [removingWorkdir, setRemovingWorkdir] = useState(false)


  function showAlert(title: string, message: string) {
    setAlertState({ title, message })
  }

  function appendRepo(repo: RepoMeta) {
    setRepos((current) =>
      current.some((item) => item.bookmarkName === repo.bookmarkName)
        ? current
        : [...current, repo]
    )
    refreshRepo(repo)
  }

  async function handleAddLocal() {
    try {
      const repo = await addRepoByPicker()
      if (!repo) return
      // 添加后立刻 init，默认分支 main，避免上传 GitHub 时无分支
      try {
        await initRepo(repo.bookmarkName)
      } catch (initErr: any) {
        // init 失败仍保留列表项，进入详情可再试
        showAlert(
          "已添加，但初始化失败",
          String(initErr?.message || initErr)
        )
      }
      appendRepo(repo)
    } catch (e: any) {
      showAlert("添加失败", String(e?.message || e))
    }
  }

  async function doDelete() {
    const repo = pendingDelete
    const planned = deletePlan.current
    if (!repo || deleting.current) return
    alertDismissGuard.current = true
    setPendingDelete(null)
    if (restoring.current || pushGate.current || pulling.current || singlePull.current || pushForm || pushTarget || stagingName) {
      showAlert("暂时无法删除", "有其他操作正在进行，请稍后再试；未删除任何内容。")
      return
    }
    deleting.current = true
    setRemovingWorkdir(planned?.plan.ok === true)
    setRemovingName(repo.name)
    // 让出一帧，先渲染遮罩再执行可能耗时的删除
    await yieldForUi()
    try {
      if (planned?.plan.ok) {
        // 先删文件夹，成功（或本就不存在）后才清理记录/缓存/书签/快照。
        await removeClonedRepository(planned.identity)
      } else {
        // 非克隆来源，或无法证明属于克隆目录且用户选择「仅移除记录」：工作区文件保持不动。
        await removeRepo(repo.bookmarkName)
      }
      if (alive.current) {
        setRepos((current) => current.filter((item) => item.bookmarkName !== repo.bookmarkName))
        forgetRepo(repo.bookmarkName)
      }
    } catch (e: any) {
      if (alive.current) {
        // 失败后以磁盘/记录的真实状态为准刷新，避免列表与实际不一致。
        setRepos(listRepos())
        showAlert("删除失败", String(e?.message || e))
      }
    } finally {
      deleting.current = false
      if (alive.current) { setRemovingName(null); setRemovingWorkdir(false) }
    }
  }

  async function doDeleteRecordOnly() {
    const repo = pendingDelete
    if (!repo || deleting.current) return
    alertDismissGuard.current = true
    setPendingDelete(null)
    if (restoring.current || pushGate.current || pulling.current || singlePull.current || pushForm || pushTarget || stagingName) {
      showAlert("暂时无法删除", "有其他操作正在进行，请稍后再试；未删除任何内容。")
      return
    }
    deleting.current = true
    setRemovingWorkdir(false)
    setRemovingName(repo.name)
    await yieldForUi()
    try {
      await removeRepo(repo.bookmarkName)
      if (alive.current) {
        setRepos((current) => current.filter((item) => item.bookmarkName !== repo.bookmarkName))
        forgetRepo(repo.bookmarkName)
      }
    } catch (e: any) {
      if (alive.current) {
        setRepos(listRepos())
        showAlert("移除记录失败", String(e?.message || e))
      }
    } finally {
      deleting.current = false
      if (alive.current) { setRemovingName(null); setRemovingWorkdir(false) }
    }
  }

  const pulling = useRef<Promise<void> | null>(null)
  const singlePull = useRef<Promise<void> | null>(null)
  const [pullBusy, setPullBusy] = useState(false)
  const [batchProgress, setBatchProgress] = useState<{ completed: number; total: number; current: string } | null>(null)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const [pushTarget, setPushTarget] = useState<RepoMeta | null>(null)
  // 「推送」先弹出提交说明；确认后才占用 pushGate 并开始：全部暂存 → 提交 → 先拉后推。
  const [pushForm, setPushForm] = useState<{ repo: RepoMeta; error: string | null } | null>(null)
  const [pushTitle, setPushTitle] = useState("")
  const [pushDescription, setPushDescription] = useState("")
  const pushMessage = useRef<string | undefined>(undefined)
  const pushGate = useRef(false)
  const [pushProgress, setPushProgress] = useState<{ title: string; message?: string; onCancel?: () => void; cancelling?: boolean } | null>(null)
  const pushCancellingRef = useRef(false)
  const sync = useRepoSyncActions({
    bookmarkName: pushTarget?.bookmarkName || "",
    displayName: pushTarget?.name || "",
    currentBranch: null,
    hasRemote: false,
    resolvePushContext: async () => {
      if (!pushTarget) throw new Error("未选择仓库")
      const status = await getRepoListStatus(pushTarget.bookmarkName, undefined, { source: "列表推送", force: true })
      if (status.error || !status.workdirOk) throw new Error(status.error || "无法读取仓库")
      if (status.mergeInProgress || status.conflictCount) throw new Error("仓库存在未完成合并，请进入仓库处理")
      return { branch: status.branch || null, hasRemote: status.hasRemote }
    },
    beginOpBusy: async (title, message, onCancel) => {
      pushCancellingRef.current = false
      if (alive.current) setPushProgress({ title, message, onCancel, cancelling: false })
    },
    updateOpBusy: async (title, message) => {
      if (alive.current) {
        setPushProgress(previous =>
          pushCancellingRef.current
            ? previous
            : { title, message, onCancel: previous?.onCancel, cancelling: false }
        )
      }
    },
    endOpBusy: () => {
      pushGate.current = false
      pushCancellingRef.current = false
      if (alive.current) { setPushProgress(null); setPushTarget(null) }
    },
    makeSyncCancel: token => () => {
      token.cancel()
      pushCancellingRef.current = true
      if (alive.current) {
        setPushProgress(previous => previous ? { ...previous, message: "取消中…", cancelling: true } : null)
      }
    },
    setPulledAt: (branch, timestamp) => { if (pushTarget) updateBranchLastPulledAt(pushTarget.bookmarkName, branch, timestamp) },
    refreshSyncState: async () => { if (alive.current && pushTarget) refreshRepo(pushTarget) },
    reloadRepo: async () => { if (alive.current && pushTarget) refreshRepo(pushTarget) },
    showToast: message => { if (alive.current) showAlert("推送结果", message) },
    showConflictNotice: message => { if (alive.current) showAlert("合并冲突", message) },
  })
  useEffect(() => { if (pushTarget) { const message = pushMessage.current; pushMessage.current = undefined; void sync.handlePush(message) } }, [pushTarget])
  async function pushOne(repo: RepoMeta) {
    if (restoring.current || pushGate.current || pulling.current || singlePull.current || pushForm) return
    const uncommitted = statusMap[repo.bookmarkName]?.uncommitted ?? snapshotMap[repo.bookmarkName]?.uncommitted ?? 0
    // 有未提交改动 → 先填提交说明；只有未推送的提交（ahead）→ 直接推送。
    if (uncommitted > 0) {
      // Summary counts do not contain names. Read actual changes, without staging,
      // and guard duplicate taps/unmount before opening the editable prompt.
      pushGate.current = true
      let startedDirectPush = false
      try {
        const changes = await getChanges(repo.bookmarkName)
        if (!alive.current || !listRepos().some(item => item.bookmarkName === repo.bookmarkName)) return
        if (changes.length === 0) {
          startedDirectPush = true
          setPushTarget(repo)
          return
        }
        setPushTitle(suggestPushTitle(changes)); setPushDescription(""); setPushForm({ repo, error: null })
      } catch (e: any) {
        if (alive.current) showAlert("推送检查失败", String(e?.message || e))
      } finally { if (!startedDirectPush) pushGate.current = false }
      return
    }
    pushGate.current = true
    setPushTarget(repo)
  }
  function confirmPushForm(title: string, description: string) {
    const form = pushForm
    if (!form) return
    if (!title.trim()) { setPushForm({ ...form, error: "请填写提交信息（标题）" }); return }
    if (restoring.current || pushGate.current || pulling.current || singlePull.current) { setPushForm({ ...form, error: "有其他操作正在进行，请稍后再试" }); return }
    pushGate.current = true
    pushMessage.current = buildCommitMessage(title, description)
    alertDismissGuard.current = true
    setPushForm(null)
    setPushTarget(form.repo)
  }

  function pullOne(repo: RepoMeta): Promise<void> {
    if (pulling.current) return pulling.current
    if (restoring.current || pushGate.current) return Promise.resolve()
    if (singlePull.current) return singlePull.current
    setPullBusy(true)
    const pending = Promise.resolve().then(async () => {
      try {
        await yieldForUi()
        if (!alive.current || !listRepos().some(item => item.bookmarkName === repo.bookmarkName)) return
        const result = await autoPullFastForward(repo.bookmarkName, { includeAllSources: true, pruneOriginBranches: true })
        if (!alive.current) return
        refreshRepo(repo)
        showAlert(result.status === "skipped" ? "未拉取" : "拉取完成", `${repo.name}：${result.reason}`)
      } catch (e: any) {
        if (alive.current) showAlert("拉取失败", `${repo.name}：${String(e?.message || e)}`)
      }
    }).finally(() => {
      if (singlePull.current === pending) singlePull.current = null
      if (alive.current && !pulling.current) setPullBusy(false)
    })
    singlePull.current = pending
    return pending
  }

  // 下拉刷新显式拉取所有来源，复用在途任务；不先做一次无用的全仓扫描。
  function refreshAndPullAll(): Promise<void> {
    if (pulling.current) return pulling.current
    if (restoring.current || pushGate.current) return Promise.resolve()
    setPullBusy(true)
    setBatchProgress({ completed: 0, total: 1, current: "准备拉取…" })
    const pending = Promise.resolve().then(async () => {
      if (singlePull.current) await singlePull.current
      const targets = listRepos()
      let completed = 0
      if (alive.current) setBatchProgress({ completed, total: targets.length + 1, current: "准备拉取…" })
      const notes: string[] = []
      let updated = 0, unchanged = 0
      for (const repo of targets) {
        if (!alive.current) break
        // 运行期间被移除的仓库不再启动操作。
        if (!listRepos().some(item => item.bookmarkName === repo.bookmarkName)) { completed++; continue }
        setBatchProgress({ completed, total: targets.length + 1, current: `正在拉取 ${repo.name}` })
        await yieldForUi()
        try {
          const result = await autoPullFastForward(repo.bookmarkName, { includeAllSources: true, pruneOriginBranches: true })
          if (result.status === "updated") updated++
          else if (result.status === "unchanged") unchanged++
          else notes.push(`${repo.name}：${result.reason}`)
        } catch (e: any) {
          notes.push(`${repo.name}：拉取失败，${String(e?.message || e)}`)
        } finally {
          completed++
          if (alive.current) setBatchProgress({ completed, total: targets.length + 1, current: `已处理 ${completed}/${targets.length} 个仓库` })
        }
      }
      if (!alive.current) return
      setBatchProgress({ completed: targets.length, total: targets.length + 1, current: "正在刷新仓库状态…" })
      await refreshAll(true)
      if (alive.current && notes.length) showAlert("批量拉取结果", `已更新 ${updated} 个，已是最新或本地领先 ${unchanged} 个。\n${notes.join("\n")}`)
    }).finally(() => {
      if (pulling.current === pending) pulling.current = null
      if (alive.current) { setPullBusy(false); setBatchProgress(null) }
    })
    pulling.current = pending
    return pending
  }

  async function requestRestore(repo: RepoMeta) {
    if (restoring.current || pushGate.current || pulling.current || singlePull.current) return
    restoring.current = true
    setRestoringName(repo.name)
    try {
      const plan = await prepareRestoreScope(repo.bookmarkName)
      if (alive.current) setPendingRestore({ repo, plan })
    } catch (e: any) { if (alive.current) showAlert("还原检查失败", String(e?.message || e)) }
    finally { restoring.current = false; if (alive.current) setRestoringName(null) }
  }

  async function doRestore() {
    const request = pendingRestore
    const repo = request?.repo
    alertDismissGuard.current = true
    setPendingRestore(null)
    if (!repo || restoring.current || pushGate.current || pulling.current || singlePull.current) return
    restoring.current = true
    setRestoringName(repo.name)
    try {
      const summary = await restoreWorktreeScope(repo.bookmarkName, request!.plan)
      if (alive.current && typeof summary === "string" && (summary.includes("已保留") || summary.includes("未删除"))) {
        showAlert("还原完成（部分目录已保留）", summary)
      }
    } catch (e: any) {
      if (alive.current) showAlert("还原失败", String(e?.message || e))
    } finally {
      restoring.current = false
      if (alive.current) { setRestoringName(null); refreshRepo(repo) }
    }
  }

  /** 左滑「暂存」：保存该仓库全部改动到 Stash，不提交、不推送；与还原共用忙态互斥。 */
  async function stageOne(repo: RepoMeta) {
    if (restoring.current || pushGate.current || pulling.current || singlePull.current) return
    restoring.current = true
    setStagingName(repo.name)
    try {
      const status = await getRepoListStatus(repo.bookmarkName, undefined, { source: "列表暂存", force: true })
      if (status.error || !status.workdirOk) throw new Error(status.error || "无法读取仓库")
      if (status.mergeInProgress || status.conflictCount) throw new Error("仓库存在未完成合并，请进入仓库处理")
      await createStash(repo.bookmarkName)
      if (alive.current) showAlert("暂存完成", repo.name)
    } catch (e: any) {
      if (alive.current) showAlert("暂存失败", String(e?.message || e))
    } finally {
      restoring.current = false
      if (alive.current) { setStagingName(null); refreshRepo(repo) }
    }
  }

  const activeAlert =
    pendingRestore != null
      ? { ...getRepoPendingAlert({ type: "restore", filepath: pendingRestore.repo.name, restorePlan: pendingRestore.plan }), isConfirm: true as const }
      : pendingDelete != null
      ? (deletePlan.current
        ? { ...cloneRemovalAlert(pendingDelete.name, deletePlan.current.plan, statusMap[pendingDelete.bookmarkName] ?? snapshotMap[pendingDelete.bookmarkName]), isConfirm: true as const }
        : {
          title: "移除仓库？",
          message: `将从列表移除「${pendingDelete.name}」，并清除本地 Git 缓存；不会删除工作区文件。`,
          confirm: "移除",
          isConfirm: true as const,
        })
      : alertState
        ? {
            title: alertState.title,
            message: alertState.message,
            isConfirm: false as const,
          }
        : null

  const showRemovingOverlay = removingName != null
  // 仅影响展示顺序，持久化的仓库数组仍保持添加顺序
  const sortedRepos = useMemo(() => sortReposByGithubUpdated(repos), [repos])
  // 顶部工作区概览：仅汇总当前内存状态与快照，不触发任何磁盘扫描
  const overview = useMemo(() => {
    let dirtyRepos = 0
    let totalAhead = 0
    let totalBehind = 0
    let conflictRepos = 0
    for (const repo of sortedRepos) {
      const live = statusMap[repo.bookmarkName]
      const snap = snapshotMap[repo.bookmarkName]
      const uncommitted = live?.uncommitted ?? snap?.uncommitted ?? 0
      const newDirs = live?.newDirectories ?? snap?.newDirectories ?? 0
      const ahead = live?.ahead ?? snap?.ahead ?? 0
      const behind = live?.behind ?? snap?.behind ?? 0
      const hasConflict = Boolean(live && ((live.conflictCount ?? 0) > 0 || live.mergeInProgress))
      if (uncommitted > 0 || newDirs > 0 || hasConflict) dirtyRepos++
      if (hasConflict) conflictRepos++
      totalAhead += ahead
      totalBehind += behind
    }
    return { total: sortedRepos.length, dirtyRepos, totalAhead, totalBehind, conflictRepos }
  }, [sortedRepos, statusMap, snapshotMap])
  // GitHub 仓库行显示公开/私有标识（本地无 GitHub 远端的仓库不显示）
  const visibilityTargets = useMemo(() => sortedRepos.map((repo) => ({
    key: repo.bookmarkName,
    fullName: githubRepoFromRemoteUrl(
      statusMap[repo.bookmarkName]?.originUrl ?? repo.remoteUrl
    ),
  })), [sortedRepos, statusMap])
  const visibilities = useRepoVisibilities(visibilityTargets)

  return (
    <List
      navigationTitle="scriptgit"
      navigationBarTitleDisplayMode="large"
      overlay={
        restoringName
          ? { alignment: "center", content: <BusyOverlay title="正在还原改动" message={restoringName} /> }
          : stagingName
          ? { alignment: "center", content: <BusyOverlay title="正在暂存改动" message={stagingName} /> }
          : pushProgress
          ? { alignment: "center", content: <BusyOverlay title={pushProgress.title} message={pushProgress.message} onCancel={pushProgress.onCancel} cancelling={pushProgress.cancelling} /> }
          : showRemovingOverlay
          ? {
              alignment: "center",
              content: (
                <BusyOverlay
                  title="正在移除仓库"
                  message={removingWorkdir ? `正在删除「${removingName}」的文件夹并清理缓存…` : `清理「${removingName}」的 Git 缓存…`}
                />
              ),
            }
          : undefined
      }
      onAppear={appear}
      onDisappear={disappear}
      refreshable={refreshAndPullAll}
      navigationDestination={{
        isPresented: showClone,
        onChanged: setShowClone,
        content: (
          <ClonePage
            onCloned={(repo, keepOpen) => {
              appendRepo(repo)
              if (!keepOpen) setShowClone(false)
            }}
          />
        ),
      }}
      alert={{
        title: pushForm ? "提交并推送" : activeAlert?.title ?? "",
        message: <Text>{pushForm ? pushForm.error || `将暂存「${pushForm.repo.name}」的全部改动并提交，再拉取、推送。` : activeAlert?.message ?? ""}</Text>,
        isPresented: pushForm != null || activeAlert != null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            if (alertDismissGuard.current) {
              alertDismissGuard.current = false
              return
            }
            setPushForm(null)
            setPendingDelete(null)
            setPendingRestore(null)
            setAlertState(null)
          }
        },
        // Official Dialog.prompt supports one string only. Native alert.actions is
        // VirtualNode: compose the documented TextField controls, not a fictional
        // Dialog multi-input overload. /guide/Views/Modal%20presentaions/
        actions: pushForm ? (
          <>
            <TextField title="提交标题（必填）" value={pushTitle} onChanged={setPushTitle} />
            <TextField title="描述（可选）" value={pushDescription} onChanged={setPushDescription} />
            <Button title="取消" role="cancel" action={() => setPushForm(null)} />
            <Button title="推送" disabled={!pushTitle.trim()} action={() => confirmPushForm(pushTitle, pushDescription)} />
          </>
        ) : activeAlert?.isConfirm ? (
          <>
            <Button
              title="取消"
              role="cancel"
              action={() => { setPendingDelete(null); setPendingRestore(null) }}
            />
            {!pendingRestore && pendingDelete && deletePlan.current?.plan.ok ? (
              <Button title="仅移除记录" action={doDeleteRecordOnly} />
            ) : null}
            <Button title={pendingRestore ? "还原" : (activeAlert as any).confirm ?? "移除"} role="destructive" action={pendingRestore ? doRestore : doDelete} />
          </>
        ) : (
          <Button title="好" role="cancel" action={() => setAlertState(null)} />
        ),
      }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarLeading">
            <Button action={dismiss}>
              <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
            </Button>
          </ToolbarItem>
          <ToolbarItem placement="primaryAction">
            <Menu title="添加" fontWeight="semibold" systemImage="plus">
              <Button
                title="本地仓库"
                systemImage="folder.badge.plus"
                action={handleAddLocal}
              />
              <Button
                title="克隆仓库"
                systemImage="square.and.arrow.down"
                action={() => setShowClone(true)}
              />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
    >
      {batchProgress ? <Section>
        <ProgressView value={batchProgress.completed} total={batchProgress.total} progressViewStyle="linear"
          label={<Text font="caption">{batchProgress.current}</Text>} />
      </Section> : null}
      {repos.length > 0 ? (
        <Section>
          <WorkspaceOverviewCard
            total={overview.total}
            dirtyRepos={overview.dirtyRepos}
            totalAhead={overview.totalAhead}
            totalBehind={overview.totalBehind}
            conflictRepos={overview.conflictRepos}
          />
        </Section>
      ) : null}
      {repos.length > 0 && (
        Object.values(repoRefreshMap).some(item => ["slow", "error", "deferred"].includes(item.phase)) ||
        githubUpdatedProgress.failed > 0
      ) ? <Section>
        {Object.values(repoRefreshMap).some(item => ["slow", "error", "deferred"].includes(item.phase)) ? <Text foregroundStyle={COLOR_ORANGE}>部分状态尚未确认，已有仓库和功能入口可继续使用；详情见对应仓库行。</Text> : null}
        {githubUpdatedProgress.failed > 0 ? <Text font="caption" foregroundStyle={COLOR_ORANGE}>部分 GitHub 更新时间未刷新，保留已有时间缓存。{githubUpdatedProgress.error}</Text> : null}
      </Section> : null}
      {repos.length === 0 ? (
        <Section>
          <EmptyReposCard
            onClone={() => setShowClone(true)}
            onAddLocal={handleAddLocal}
          />
        </Section>
      ) : (
        <Section
          header={
            <HStack alignment="center">
              <Text>仓库（{sortedRepos.length}）</Text>
              <Spacer />
              <Text font="caption" foregroundStyle={COLOR_TERTIARY_LABEL || "tertiaryLabel"}>
                下拉拉取同步
              </Text>
            </HStack>
          }
        >
          {sortedRepos.map((repo) => (
            <HStack
              key={repo.bookmarkName}
              alignment="center"
              trailingSwipeActions={{
                allowsFullSwipe: false,
                // SwiftUI orders actions from originating edge (right for trailing/LTR).
                actions: [
                  <Button
                    title="拉取"
                    tint="systemBlue"
                    disabled={pullBusy || pushTarget !== null || restoringName !== null || stagingName !== null}
                    action={() => pullOne(repo)}
                  />,
                  ...(((statusMap[repo.bookmarkName]?.uncommitted ?? snapshotMap[repo.bookmarkName]?.uncommitted ?? 0) > 0
                    || (statusMap[repo.bookmarkName]?.ahead ?? snapshotMap[repo.bookmarkName]?.ahead ?? 0) > 0)
                    ? [<Button title="推送" tint="systemGreen" disabled={pullBusy || pushTarget !== null || restoringName !== null || stagingName !== null} action={() => pushOne(repo)} />] : []),
                  ...(((statusMap[repo.bookmarkName]?.uncommitted ?? snapshotMap[repo.bookmarkName]?.uncommitted ?? 0) > 0
                    || (statusMap[repo.bookmarkName]?.newDirectories ?? snapshotMap[repo.bookmarkName]?.newDirectories ?? 0) > 0)
                    ? [<Button title="还原" tint="systemOrange" disabled={pullBusy || pushTarget !== null || restoringName !== null || stagingName !== null}
                        action={() => void requestRestore(repo)} />] : []),
                  ...(((statusMap[repo.bookmarkName]?.uncommitted ?? snapshotMap[repo.bookmarkName]?.uncommitted ?? 0) > 0)
                    ? [<Button title="暂存" tint="systemPurple" disabled={pullBusy || pushTarget !== null || restoringName !== null || stagingName !== null} action={() => void stageOne(repo)} />] : []),
                  <Button
                    title="删除"
                    tint="systemRed"
                    disabled={pullBusy || pushTarget !== null || restoringName !== null || stagingName !== null}
                    action={() => setPendingDelete(repo)}
                  />,
                ],
              }}
            >
              <NavigationLink
                destination={
                  <RepoDetailPage
                    bookmarkName={repo.bookmarkName}
                    name={repo.name}
                  />
                }
              >
                <RepoRow
                  repo={repo}
                  status={statusMap[repo.bookmarkName]}
                  snapshot={snapshotMap[repo.bookmarkName]}
                  refresh={repoRefreshMap[repo.bookmarkName]}
                  visibility={visibilities[repo.bookmarkName]}
                />
              </NavigationLink>
            </HStack>
          ))}
        </Section>
      )}
    </List>
  )
}

const SOFT_BG = {
  blue: { light: "rgba(0, 122, 255, 0.11)", dark: "rgba(10, 132, 255, 0.20)" },
  gray: { light: "rgba(142, 142, 147, 0.12)", dark: "rgba(142, 142, 147, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  mutedGreen: { light: "rgba(52, 199, 89, 0.08)", dark: "rgba(48, 209, 88, 0.12)" },
  red: { light: "rgba(255, 59, 48, 0.12)", dark: "rgba(255, 69, 58, 0.22)" },
  tile: { light: "rgba(118, 118, 128, 0.08)", dark: "rgba(118, 118, 128, 0.18)" },
} as const

const SOFT_FG_MUTED_GREEN = { light: "#5D8A6B", dark: "#76A885" } as const

function safeRelativeUpdated(iso?: string): string {
  if (!iso) return ""
  if (typeof relativeTime === "function") return relativeTime(iso)
  const d = new Date(iso)
  const ts = d.getTime()
  if (!Number.isFinite(ts)) return ""
  const sec = Math.floor(Math.max(0, Date.now() - ts) / 1000)
  if (sec < 60) return "刚刚"
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天前`
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 顶部紧凑工作区概览卡（与桌面小组件视觉统一，纯内存汇总） */
function WorkspaceOverviewCard({
  total,
  dirtyRepos,
  totalAhead,
  totalBehind,
  conflictRepos,
}: {
  total: number
  dirtyRepos: number
  totalAhead: number
  totalBehind: number
  conflictRepos: number
}) {
  const accent = COLOR_ACCENT || "systemBlue"
  const green = COLOR_GREEN || "systemGreen"
  const orange = COLOR_ORANGE || "systemOrange"
  const red = COLOR_RED || "systemRed"
  const label = COLOR_LABEL || "label"
  const secondary = COLOR_SECONDARY_LABEL || "secondaryLabel"

  const tiles = [
    {
      key: "total",
      icon: "folder.fill",
      value: total,
      title: "全部仓库",
      fg: label,
      iconColor: accent,
      bg: SOFT_BG.tile,
    },
    {
      key: "dirty",
      icon: "pencil.and.list.clipboard",
      value: dirtyRepos,
      title: "有改动",
      fg: dirtyRepos > 0 ? orange : secondary,
      iconColor: dirtyRepos > 0 ? orange : secondary,
      bg: dirtyRepos > 0 ? SOFT_BG.orange : SOFT_BG.tile,
    },
    {
      key: "ahead",
      icon: "arrow.up.circle.fill",
      value: totalAhead,
      title: "待推送",
      fg: totalAhead > 0 ? green : secondary,
      iconColor: totalAhead > 0 ? green : secondary,
      bg: totalAhead > 0 ? SOFT_BG.green : SOFT_BG.tile,
    },
    {
      key: "behind",
      icon: "arrow.down.circle.fill",
      value: totalBehind,
      title: "待拉取",
      fg: totalBehind > 0 ? red : secondary,
      iconColor: totalBehind > 0 ? red : secondary,
      bg: totalBehind > 0 ? SOFT_BG.red : SOFT_BG.tile,
    },
  ]

  return (
    <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
      <HStack alignment="center" spacing={8} frame={{ maxWidth: Infinity }}>
        {tiles.map((item) => (
          <ZStack
            key={item.key}
            alignment="center"
            frame={{ maxWidth: Infinity }}
            background={<RoundedRectangle cornerRadius={12} fill={item.bg} />}
          >
            <VStack
              alignment="center"
              spacing={4}
              padding={{ vertical: 10, horizontal: 4 }}
              frame={{ maxWidth: Infinity }}
            >
              <HStack alignment="center" spacing={4}>
                <Image
                  systemName={item.icon}
                  font={11}
                  foregroundStyle={item.iconColor as any}
                />
                <Text
                  font={18}
                  fontWeight="semibold"
                  foregroundStyle={item.fg as any}
                  lineLimit={1}
                >
                  {String(item.value)}
                </Text>
              </HStack>
              <Text font={11} foregroundStyle={secondary as any} lineLimit={1}>
                {item.title}
              </Text>
            </VStack>
          </ZStack>
        ))}
      </HStack>
      {conflictRepos > 0 ? (
        <ZStack
          alignment="leading"
          frame={{ maxWidth: Infinity, alignment: "leading" }}
          background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.red} />}
        >
          <HStack
            alignment="center"
            spacing={6}
            padding={{ horizontal: 10, vertical: 7 }}
            frame={{ maxWidth: Infinity, alignment: "leading" }}
          >
            <Image
              systemName="exclamationmark.triangle.fill"
              font={12}
              foregroundStyle={red as any}
            />
            <Text font={12} fontWeight="medium" foregroundStyle={red as any}>
              {conflictRepos} 个仓库存在未完成的合并冲突，请进入处理
            </Text>
          </HStack>
        </ZStack>
      ) : null}
    </VStack>
  )
}

/** 无仓库时的空态引导卡片 */
function EmptyReposCard({
  onClone,
  onAddLocal,
}: {
  onClone: () => void
  onAddLocal: () => void
}) {
  const accent = COLOR_ACCENT || "systemBlue"
  const label = COLOR_LABEL || "label"
  const secondary = COLOR_SECONDARY_LABEL || "secondaryLabel"
  return (
    <VStack
      alignment="center"
      spacing={14}
      padding={{ vertical: 24, horizontal: 12 }}
      frame={{ maxWidth: Infinity }}
    >
      <ZStack
        alignment="center"
        frame={{ width: 58, height: 58 }}
        background={SOFT_BG.blue}
        clipShape={{ type: "rect", cornerRadius: 16, style: "continuous" }}
      >
        <Image
          systemName="arrow.triangle.branch"
          font={26}
          fontWeight="semibold"
          foregroundStyle={accent as any}
        />
      </ZStack>
      <VStack alignment="center" spacing={6}>
        <Text font="headline" fontWeight="semibold" foregroundStyle={label as any}>
          还没有仓库
        </Text>
        <Text
          font="subheadline"
          foregroundStyle={secondary as any}
          multilineTextAlignment="center"
        >
          克隆 GitHub 远程仓库或添加本机目录，即可查看差异、暂存与提交同步。
        </Text>
      </VStack>
      <HStack alignment="center" spacing={10} padding={{ top: 4 }}>
        <Button buttonStyle="plain" action={onClone}>
          <ZStack
            alignment="center"
            background={<RoundedRectangle cornerRadius={10} fill={accent as any} />}
          >
            <HStack
              alignment="center"
              spacing={6}
              padding={{ horizontal: 16, vertical: 10 }}
            >
              <Image
                systemName="square.and.arrow.down"
                font={13}
                foregroundStyle="white"
              />
              <Text font={14} fontWeight="semibold" foregroundStyle="white">
                克隆仓库
              </Text>
            </HStack>
          </ZStack>
        </Button>
        <Button buttonStyle="plain" action={onAddLocal}>
          <ZStack
            alignment="center"
            background={<RoundedRectangle cornerRadius={10} fill={SOFT_BG.gray} />}
          >
            <HStack
              alignment="center"
              spacing={6}
              padding={{ horizontal: 16, vertical: 10 }}
            >
              <Image
                systemName="folder.badge.plus"
                font={13}
                foregroundStyle={label as any}
              />
              <Text font={14} fontWeight="medium" foregroundStyle={label as any}>
                本地仓库
              </Text>
            </HStack>
          </ZStack>
        </Button>
      </HStack>
    </VStack>
  )
}

/** 行尾圆角状态胶囊：避免 prop 名与 Scripting 的 background 视图修饰符冲突；无图标时省略一层 HStack 降低节点数 */
function StatusPill({
  text,
  icon,
  fgColor,
  bgColor,
}: {
  text: string
  icon?: string
  fgColor: string | { light: string; dark: string }
  bgColor: { light: string; dark: string }
}) {
  return (
    <ZStack
      alignment="center"
      background={<Capsule fill={bgColor} />}
      fixedSize
    >
      {icon ? (
        <HStack
          alignment="center"
          spacing={4}
          padding={{ horizontal: 10, vertical: 4 }}
          frame={{ minHeight: 24 }}
        >
          <Image systemName={icon} font={10} foregroundStyle={fgColor as any} />
          <Text font={11} fontWeight="medium" foregroundStyle={fgColor as any} lineLimit={1}>
            {text}
          </Text>
        </HStack>
      ) : (
        <Text
          font={11}
          fontWeight="medium"
          foregroundStyle={fgColor as any}
          lineLimit={1}
          padding={{ horizontal: 10, vertical: 4 }}
          frame={{ minHeight: 24 }}
        >
          {text}
        </Text>
      )}
    </ZStack>
  )
}

/** 单行：左侧圆角图标徽章 + 仓库名/分支/可见性/更新时间，右侧彩色状态胶囊 */
function RepoRow({
  repo,
  status,
  snapshot,
  refresh,
  visibility,
}: {
  repo: RepoMeta
  status?: RepoListStatus
  snapshot?: RepoSnapshot
  refresh?: RepoRefreshState
  visibility?: GitHubRepoVisibility
}) {
  const source = sourceLabel(repo)
  const isClone = repo.source === "clone" || Boolean(repo.remoteUrl)
  const uncommitted = status?.uncommitted ?? snapshot?.uncommitted ?? 0
  const newDirectories = status?.newDirectories ?? snapshot?.newDirectories ?? 0
  const ahead = status?.ahead ?? snapshot?.ahead ?? 0
  const behind = status?.behind ?? snapshot?.behind ?? 0
  const branch = status?.branch ?? snapshot?.branch
  const updatedText = safeRelativeUpdated(repo.githubUpdatedAt)

  const accent = COLOR_ACCENT || "systemBlue"
  const green = COLOR_GREEN || "systemGreen"
  const orange = COLOR_ORANGE || "systemOrange"
  const red = COLOR_RED || "systemRed"
  const label = COLOR_LABEL || "label"
  const secondary = COLOR_SECONDARY_LABEL || "secondaryLabel"

  const workdirFailed = status?.workdirOk === false
  const mergeSummary =
    status != null && !workdirFailed
      ? formatRepoListMergeSummary({
          conflictCount: status.conflictCount ?? 0,
          mergeInProgress: status.mergeInProgress ?? false,
        })
      : null
  const hasConflict = Boolean(status && (status.conflictCount ?? 0) > 0)
  const hasLocalWork = uncommitted > 0 || newDirectories > 0

  // 左侧圆角徽章配色与图标随仓库状态自然变化
  let badgeIcon = isClone ? "chevron.left.forwardslash.chevron.right" : "folder.fill"
  let badgeColor: string = isClone ? accent : secondary
  let badgeBg: { light: string; dark: string } = isClone ? SOFT_BG.blue : SOFT_BG.gray
  if (workdirFailed || hasConflict) {
    badgeIcon = "exclamationmark.triangle.fill"
    badgeColor = red
    badgeBg = SOFT_BG.red
  } else if (mergeSummary || hasLocalWork) {
    badgeColor = orange
    badgeBg = SOFT_BG.orange
  } else if (ahead > 0) {
    badgeIcon = "arrow.up.circle.fill"
    badgeColor = green
    badgeBg = SOFT_BG.green
  } else if (behind > 0) {
    badgeIcon = "arrow.down.circle.fill"
    badgeColor = red
    badgeBg = SOFT_BG.red
  }

  // 右侧状态胶囊列表
  const pills: Array<{
    key: string
    text: string
    icon?: string
    color: string | { light: string; dark: string }
    background: { light: string; dark: string }
  }> = []

  if (status != null) {
    if (workdirFailed) {
      pills.push({ key: "err", text: "读取失败", color: red, background: SOFT_BG.red })
    } else if (mergeSummary) {
      pills.push({
        key: "merge",
        text: mergeSummary,
        color: hasConflict ? red : orange,
        background: hasConflict ? SOFT_BG.red : SOFT_BG.orange,
      })
    } else if (hasLocalWork || ahead > 0 || behind > 0) {
      if (hasLocalWork) {
        const localParts: string[] = []
        if (uncommitted > 0) localParts.push(`${uncommitted} 改动`)
        if (newDirectories > 0) localParts.push(`${newDirectories} 新增目录`)
        pills.push({
          key: "local",
          text: localParts.join(" · "),
          color: orange,
          background: SOFT_BG.orange,
        })
      }
      if (ahead > 0) {
        pills.push({
          key: "ahead",
          text: `↑${ahead}`,
          color: green,
          background: SOFT_BG.green,
        })
      }
      if (behind > 0) {
        pills.push({
          key: "behind",
          text: `↓${behind}`,
          color: red,
          background: SOFT_BG.red,
        })
      }
    } else {
      pills.push({
        key: "clean",
        text: "已同步",
        icon: "checkmark.circle.fill",
        color: green,
        background: SOFT_BG.green,
      })
    }
  } else {
    const isUnconfirmed = Boolean(
      refresh && ["slow", "error", "deferred"].includes(refresh.phase)
    )
    if (snapshot) {
      if (hasLocalWork || ahead > 0 || behind > 0) {
        if (hasLocalWork) {
          const snapParts: string[] = []
          if (uncommitted > 0) snapParts.push(`${uncommitted} 改动`)
          if (newDirectories > 0) snapParts.push(`${newDirectories} 新增目录`)
          pills.push({
            key: "snap-local",
            text: snapParts.join(" · "),
            color: orange,
            background: SOFT_BG.orange,
          })
        }
        if (ahead > 0) {
          pills.push({
            key: "snap-ahead",
            text: `↑${ahead}`,
            color: green,
            background: SOFT_BG.green,
          })
        }
        if (behind > 0) {
          pills.push({
            key: "snap-behind",
            text: `↓${behind}`,
            color: red,
            background: SOFT_BG.red,
          })
        }
      } else if (!isUnconfirmed) {
        // 仅有干净磁盘快照时显示更淡的灰绿色「已同步」，与本次实时确认的亮绿区分
        pills.push({
          key: "snap-clean",
          text: "已同步",
          icon: "checkmark.circle",
          color: SOFT_FG_MUTED_GREEN,
          background: SOFT_BG.mutedGreen,
        })
      }
    }
    if (isUnconfirmed && refresh) {
      pills.push({
        key: "unconfirmed",
        text: "状态未确认",
        color: refresh.phase === "error" ? red : orange,
        background: refresh.phase === "error" ? SOFT_BG.red : SOFT_BG.orange,
      })
    }
  }

  return (
    <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
      <ZStack
        alignment="center"
        frame={{ width: 36, height: 36 }}
        background={badgeBg}
        clipShape={{ type: "rect", cornerRadius: 9, style: "continuous" }}
        fixedSize
      >
        <Image
          systemName={badgeIcon}
          font={15}
          fontWeight="semibold"
          foregroundStyle={badgeColor as any}
        />
      </ZStack>

      <VStack alignment="leading" spacing={4}>
        <Text font={16} fontWeight="semibold" foregroundStyle={label as any} lineLimit={1}>
          {repo.name}
        </Text>
        <HStack alignment="center" spacing={4}>
          {branch ? (
            <>
              <Image
                systemName="arrow.triangle.branch"
                font={10}
                foregroundStyle={secondary as any}
              />
              <Text font={12} foregroundStyle={secondary as any} lineLimit={1}>
                {branch}
              </Text>
            </>
          ) : source ? (
            <Text font={12} foregroundStyle={secondary as any} lineLimit={1}>
              {source}
            </Text>
          ) : null}
          {visibility ? (
            <>
              <Image
                systemName={visibility === "private" ? "lock.fill" : "globe"}
                font={10}
                imageScale="small"
                foregroundStyle={secondary as any}
                padding={{ leading: 2 }}
              />
              <Text font={11} foregroundStyle={secondary as any} lineLimit={1}>
                {updatedText
                  ? `${visibility === "private" ? "私有" : "公开"} · ${updatedText}`
                  : visibility === "private"
                    ? "私有"
                    : "公开"}
              </Text>
            </>
          ) : branch && source ? (
            <Text font={11} foregroundStyle={secondary as any} lineLimit={1}>
              {updatedText ? `· ${source} · ${updatedText}` : `· ${source}`}
            </Text>
          ) : updatedText ? (
            <Text font={11} foregroundStyle={secondary as any} lineLimit={1}>
              · {updatedText}
            </Text>
          ) : null}
        </HStack>
        {refresh?.message && ["slow", "error", "deferred"].includes(refresh.phase) ? (
          <Text font="caption" foregroundStyle={(refresh.phase === "error" ? red : orange) as any}>
            {refresh.message}
          </Text>
        ) : null}
      </VStack>

      <Spacer minLength={4} />

      {/* 放在 NavigationLink 自带 > 的左侧，整行垂直居中 */}
      {pills.length === 1 ? (
        <StatusPill
          text={pills[0].text}
          icon={pills[0].icon}
          fgColor={pills[0].color}
          bgColor={pills[0].background}
        />
      ) : pills.length > 1 ? (
        <VStack alignment="trailing" spacing={4} fixedSize>
          <StatusPill
            text={pills[0].text}
            icon={pills[0].icon}
            fgColor={pills[0].color}
            bgColor={pills[0].background}
          />
          <HStack alignment="center" spacing={4}>
            {pills.slice(1).map((pill) => (
              <StatusPill
                key={pill.key}
                text={pill.text}
                icon={pill.icon}
                fgColor={pill.color}
                bgColor={pill.background}
              />
            ))}
          </HStack>
        </VStack>
      ) : null}
    </HStack>
  )
}
