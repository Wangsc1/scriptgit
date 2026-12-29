/**
 * pages/ActionsPage.tsx - GitHub Actions 工作流运行列表与管理页（v2.61）
 *
 * - 支持按工作流、分支与运行状态（成功/失败/进行中/排队中/已取消）组合筛选与分页加载
 * - 运行中/排队中左滑支持取消运行；已结束运行左滑支持重新运行全部或仅失败 Job、删除运行
 * - 手动触发工作流自动读取对应 YAML 解析 workflow_dispatch.inputs 动态参数表单（支持 choice/boolean/string）
 * - 支持禁用/启用工作流与一键查看工作流 YAML 源码
 */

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
  Toggle,
  Toolbar,
  ToolbarItem,
  VStack,
  useEffect,
  useRef,
  useState,
  type ShapeStyle,
} from "scripting"
import { groupedNavigation } from "../constants/theme"
import type { ActionRun, ActionWorkflow } from "../types/github"
import {
  cancelWorkflowRun,
  deleteWorkflowRun,
  disableWorkflow,
  dispatchWorkflow,
  enableWorkflow,
  getRepo,
  listRepoBranches,
  listWorkflowRuns,
  listWorkflows,
  loadRepoTextFile,
  rerunFailedJobs,
  rerunWorkflowRun,
} from "../api/githubApi"
import type { RemoteTextFile } from "../services/githubFileSession"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { parseWorkflowDispatchInputs, type WorkflowDispatchInputSpec } from "../utils/workflowDispatch"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay, useFileBusy } from "../components/BusyOverlay"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { useObservableField } from "../hooks/useObservableField"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { useRunArtifactCounts } from "../hooks/useRunArtifactCounts"
import { ActionRunDetailPage } from "./ActionRunDetailPage"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { relativeTime } from "../utils/format"
import {
  optimisticRerunRun,
  rerunAvailability,
  rerunModeLabel,
  type RerunMode,
} from "../utils/actionsRerun"
import {
  SWIPE,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const PAGE_SIZE = 30

const STATUS_FILTER_OPTIONS = [
  { tag: "all", label: "全部状态" },
  { tag: "in_progress", label: "进行中" },
  { tag: "queued", label: "排队中" },
  { tag: "success", label: "成功" },
  { tag: "failure", label: "失败" },
  { tag: "cancelled", label: "已取消" },
] as const

function runStatusVisual(run: ActionRun): { icon: string; color: ShapeStyle; label: string } {
  if (run.status === "in_progress") {
    return { icon: "arrow.triangle.2.circlepath", color: COLOR_ORANGE, label: "进行中" }
  }
  if (run.status === "queued") {
    return { icon: "clock", color: COLOR_ORANGE, label: "排队中" }
  }
  switch (run.conclusion) {
    case "success":
      return { icon: "checkmark.circle.fill", color: COLOR_GREEN, label: "成功" }
    case "failure":
    case "startup_failure":
      return { icon: "xmark.circle.fill", color: COLOR_RED, label: run.conclusion === "startup_failure" ? "启动失败" : "失败" }
    case "cancelled":
      return { icon: "minus.circle.fill", color: COLOR_SECONDARY_LABEL, label: "已取消" }
    case "skipped":
      return { icon: "forward.circle.fill", color: COLOR_SECONDARY_LABEL, label: "已跳过" }
    case "timed_out":
      return { icon: "exclamationmark.triangle.fill", color: COLOR_RED, label: "超时" }
    default:
      return { icon: "circle.fill", color: COLOR_SECONDARY_LABEL, label: run.conclusion || "完成" }
  }
}

function ActionRunRow({
  run,
  artifactCount,
  canWrite = true,
  onSelect,
  onDelete,
  onRerun,
  onCancel,
}: {
  run: ActionRun
  artifactCount: number
  canWrite?: boolean
  onSelect: () => void
  onDelete: () => void
  onRerun: () => void
  onCancel: () => void
}) {
  const { icon, color, label } = runStatusVisual(run)
  const isActive = run.status === "queued" || run.status === "in_progress"
  const swipeActions: any[] = []
  if (isActive) {
    swipeActions.push(
      <Button
        title="取消运行"
        systemImage="stop.circle"
        tint={SWIPE.alternate}
        action={onCancel}
      />
    )
  } else if (rerunAvailability(run).canRerunAll) {
    swipeActions.push(
      <Button
        title="重新运行"
        systemImage="arrow.clockwise"
        tint={SWIPE.normal}
        action={onRerun}
      />
    )
  }
  if (!isActive) {
    swipeActions.push(
      <Button
        title="删除"
        systemImage="trash"
        tint={SWIPE.destructive}
        action={onDelete}
      />
    )
  }
  return (
    <Button
      action={onSelect}
      buttonStyle="plain"
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      trailingSwipeActions={
        canWrite
          ? {
              allowsFullSwipe: false,
              actions: swipeActions,
            }
          : undefined
      }
    >
      <HStack alignment="center" spacing={10} frame={{ maxWidth: "infinity" }}>
        <Image systemName={icon} font={16} foregroundStyle={color} />
        <VStack
          alignment="leading"
          spacing={3}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          <Text font={15} foregroundStyle={COLOR_LABEL} lineLimit={2}>
            {run.displayTitle || run.name}
          </Text>
          <HStack alignment="center" spacing={6}>
            <Text font={12} foregroundStyle={color}>{label}</Text>
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {run.workflowName}
            </Text>
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>·</Text>
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {run.headBranch}
            </Text>
          </HStack>
          <HStack alignment="center" spacing={6}>
            <AvatarView url={run.actorAvatarUrl} size={14} />
            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
              {run.actorLogin} · {run.event} · {relativeTime(run.updatedAt)}
            </Text>
            {run.headShaShort ? (
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                · {run.headShaShort}
              </Text>
            ) : null}
          </HStack>
        </VStack>
        {artifactCount > 0 ? (
          <HStack alignment="center" spacing={2}>
            <Image
              systemName="tray.full"
              font={13}
              imageScale="small"
              foregroundStyle={COLOR_SECONDARY_LABEL}
            />
            <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
              {String(artifactCount)}
            </Text>
          </HStack>
        ) : null}
        <Image systemName="chevron.right" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
      </HStack>
    </Button>
  )
}

function DispatchTextInputRow({
  spec,
  initialValue,
  valueStoreRef,
}: {
  spec: WorkflowDispatchInputSpec
  initialValue: string
  valueStoreRef: { current: Record<string, string> }
}) {
  const field = useObservableField(initialValue)
  useEffect(() => {
    valueStoreRef.current[spec.name] = initialValue
    if (typeof field.obs.subscribe !== "function") return
    const listener = (val: string) => {
      valueStoreRef.current[spec.name] = String(val ?? "")
    }
    field.obs.subscribe(listener)
    return () => {
      if (typeof field.obs.unsubscribe === "function") field.obs.unsubscribe(listener)
    }
  }, [spec.name, initialValue])
  return (
    <FormRow
      label={spec.required ? `${spec.name}*` : spec.name}
      labelWidth={96}
      observable={field.obs}
      prompt={spec.description || (spec.required ? "必填" : "可选")}
    />
  )
}

function DispatchWorkflowSheet({
  workflow,
  branches,
  initialRef,
  onRefChange,
  specsReady,
  loadingSpecs,
  specs,
  initialValues,
  submitting,
  error,
  onCancel,
  onConfirm,
}: {
  workflow: ActionWorkflow
  branches: string[]
  initialRef: string
  onRefChange: (ref: string) => void
  specsReady: boolean
  loadingSpecs: boolean
  specs: WorkflowDispatchInputSpec[]
  initialValues: Record<string, string>
  submitting: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (ref: string, values: Record<string, string>) => void
}) {
  const [selectedRef, setSelectedRef] = useState(initialRef)
  useEffect(() => {
    if (branches.length || selectedRef.trim() === initialRef || submitting) return
    const timer = setTimeout(() => onRefChange(selectedRef.trim()), 350)
    return () => clearTimeout(timer)
  }, [selectedRef, initialRef, branches.length, submitting])
  const [choiceBoolValues, setChoiceBoolValues] = useState<Record<string, string>>(initialValues)
  const textValueStoreRef = useRef<Record<string, string>>({ ...initialValues })

  useEffect(() => {
    setChoiceBoolValues(initialValues)
    textValueStoreRef.current = { ...initialValues }
  }, [initialValues])

  const effectiveRef = selectedRef.trim()
  const ready = specsReady && !!effectiveRef && effectiveRef === initialRef && !loadingSpecs

  return (
    <FormSheet
      navigationTitle={`触发 ${workflow.displayName}`}
      confirmTitle={submitting ? "触发中…" : "运行工作流"}
      confirmDisabled={submitting || !ready}
      interactiveDismissDisabled={submitting}
      error={error}
      onCancel={onCancel}
      onConfirm={() => {
        if (!ready || submitting) return
        const merged: Record<string, string> = { ...textValueStoreRef.current, ...choiceBoolValues }
        for (const s of specs) {
          if (s.type !== "boolean" && s.type !== "choice") {
            merged[s.name] = textValueStoreRef.current[s.name] ?? ""
          }
        }
        onConfirm(effectiveRef, merged)
      }}
    >
      <Section header={<Text>目标分支</Text>}>
        {branches.length > 0 ? (
          <Picker title="运行分支" value={selectedRef} disabled={submitting} onChanged={(ref: string) => {
            setSelectedRef(ref)
            onRefChange(ref)
          }}>
            {branches.map((b) => (
              <Text key={b} tag={b}>{b}</Text>
            ))}
          </Picker>
        ) : (
          <FormRow label="分支" value={selectedRef} onChanged={setSelectedRef} prompt="例如 main" />
        )}
      </Section>
      {loadingSpecs ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在解析工作流参数…</Text>
          </HStack>
        </Section>
      ) : !ready ? (
        <Section>
          <Button title="重新读取目标分支参数" disabled={!effectiveRef || submitting} action={() => onRefChange(effectiveRef)} />
        </Section>
      ) : specs.length > 0 ? (
        <Section header={<Text>工作流参数（workflow_dispatch inputs）</Text>}>
          {specs.map((spec) => {
            const val = choiceBoolValues[spec.name] ?? ""
            const setVal = (next: string) =>
              setChoiceBoolValues((prev) => ({ ...prev, [spec.name]: next }))
            if (spec.type === "boolean") {
              return (
                <Toggle
                  key={spec.name}
                  title={spec.description ? `${spec.name}（${spec.description}）` : spec.name}
                  value={val === "true"}
                  onChanged={(checked) => setVal(checked ? "true" : "false")}
                />
              )
            }
            if (spec.type === "choice" && spec.options.length > 0) {
              return (
                <Picker
                  key={spec.name}
                  title={spec.name}
                  value={val || spec.options[0]}
                  onChanged={setVal}
                >
                  {spec.options.map((opt) => (
                    <Text key={opt} tag={opt}>{opt}</Text>
                  ))}
                </Picker>
              )
            }
            return (
              <DispatchTextInputRow
                key={spec.name}
                spec={spec}
                initialValue={initialValues[spec.name] ?? ""}
                valueStoreRef={textValueStoreRef}
              />
            )
          })}
        </Section>
      ) : (
        <Section>
          <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
            该工作流无需额外参数，可直接触发运行。
          </Text>
        </Section>
      )}
    </FormSheet>
  )
}

export function ActionsPage({
  fullName,
  canWrite,
  onClose,
}: {
  fullName: string
  canWrite?: boolean
  onClose?: () => void
}) {
  const [resolvedCanWrite, setResolvedCanWrite] = useState<boolean>(() => {
    if (canWrite !== undefined) return canWrite
    if (!hasToken()) return false
    const snap = getRepoSnapshot(fullName)
    if (snap) return canWriteRepo(snap.repo, fullName, getVerifiedUser()?.login || "")
    const me = (getVerifiedUser()?.login || "").toLowerCase()
    const owner = (fullName.split("/")[0] || "").toLowerCase()
    return Boolean(me && me === owner)
  })
  const allowWrite = canWrite !== undefined ? canWrite : resolvedCanWrite
  const defaultBranch = getRepoSnapshot(fullName)?.repo.defaultBranch || "main"

  const [runs, setRuns] = useState<ActionRun[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const { busyMessage, setBusyMessage, showFileOpening, openingFile } = useFileBusy()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()

  const [navTarget, setNavTarget] = useState<
    | { kind: "run"; runId: number }
    | { kind: "yaml"; file: RemoteTextFile; branch: string }
    | null
  >(null)

  const [workflows, setWorkflows] = useState<ActionWorkflow[]>([])
  const [branches, setBranches] = useState<string[]>([])
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<number | null>(null)
  const [selectedBranch, setSelectedBranch] = useState<string>("")
  const [selectedStatus, setSelectedStatus] = useState<string>("all")
  const [rerunning, setRerunning] = useState(false)

  // 动态 workflow_dispatch 触发表单状态
  const [dispatchWorkflowObj, setDispatchWorkflowObj] = useState<ActionWorkflow | null>(null)
  const [dispatchRef, setDispatchRef] = useState(defaultBranch)
  const [dispatchSpecs, setDispatchSpecs] = useState<WorkflowDispatchInputSpec[]>([])
  const [dispatchValues, setDispatchValues] = useState<Record<string, string>>({})
  const [dispatchLoadingSpecs, setDispatchLoadingSpecs] = useState(false)
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false)
  const [dispatchError, setDispatchError] = useState<string | null>(null)

  const requestRef = useRef(0)
  const dispatchReqRef = useRef(0)
  const readyDispatchRef = useRef("")
  const loadRef = useRef<(reset?: boolean) => Promise<void>>(async () => {})
  const visibleRef = useRef(true)
  const aliveRef = useRef(true)
  const detailMutatedRef = useRef(false)
  const delayedTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())
  const artifactCounts = useRunArtifactCounts(fullName, runs)

  useEffect(() => () => {
    aliveRef.current = false
    dispatchReqRef.current++
    for (const timer of delayedTimersRef.current) clearTimeout(timer)
    delayedTimersRef.current.clear()
  }, [])

  useEffect(() => {
    if (canWrite !== undefined || !hasToken()) return
    const snap = getRepoSnapshot(fullName)
    if (snap) return
    void getRepo(fullName)
      .then((repo) => {
        if (aliveRef.current) {
          setResolvedCanWrite(canWriteRepo(repo, fullName, getVerifiedUser()?.login || ""))
        }
      })
      .catch(() => {})
  }, [fullName, canWrite])

  async function load(reset = true) {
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
      const result = await listWorkflowRuns(
        fullName,
        nextPage,
        PAGE_SIZE,
        selectedWorkflowId || undefined,
        {
          branch: selectedBranch || undefined,
          status: selectedStatus !== "all" ? selectedStatus : undefined,
        }
      )
      if (!aliveRef.current || request !== requestRef.current) return
      setRuns((current) =>
        reset
          ? result.runs
          : [
              ...current,
              ...result.runs.filter((r) => !current.some((c) => c.id === r.id)),
            ]
      )
      setPage(nextPage)
      setHasMore(result.hasMore)
    } catch (e: any) {
      if (aliveRef.current && request === requestRef.current && visibleRef.current) {
        showToast("加载失败：" + String(e?.message || e), "error")
      }
    } finally {
      if (aliveRef.current && request === requestRef.current) {
        if (reset) setLoading(false)
        setLoadingMore(false)
      }
    }
  }
  loadRef.current = load

  async function loadMeta() {
    const [wfRes, brRes] = await Promise.allSettled([
      listWorkflows(fullName),
      listRepoBranches(fullName),
    ])
    if (!aliveRef.current) return
    if (wfRes.status === "fulfilled") setWorkflows(wfRes.value)
    if (brRes.status === "fulfilled") setBranches(brRes.value)
  }

  useEffect(() => {
    setRuns([])
    void load(true)
  }, [fullName, selectedWorkflowId, selectedBranch, selectedStatus])

  useEffect(() => {
    void loadMeta()
  }, [fullName])

  async function handleRefresh() {
    await Promise.all([load(true), loadMeta()])
  }

  function openDispatchSheet(wf: ActionWorkflow) {
    const initialBranch = branches.includes(defaultBranch) ? defaultBranch : branches[0] || defaultBranch
    setDispatchWorkflowObj(wf)
    void loadDispatchSpecs(wf, initialBranch)
  }

  async function loadDispatchSpecs(wf: ActionWorkflow, ref: string) {
    const dSeq = ++dispatchReqRef.current
    readyDispatchRef.current = ""
    setDispatchRef(ref)
    setDispatchSpecs([])
    setDispatchValues({})
    setDispatchError(null)
    setDispatchLoadingSpecs(true)
    try {
      if (!wf.path || !ref) throw new Error("请核对工作流路径及目标分支")
      const file = await loadRepoTextFile(fullName, ref, wf.path)
      if (!aliveRef.current || dSeq !== dispatchReqRef.current) return
      if (!file.text) throw new Error(file.readOnlyReason || "工作流内容为空")
      const specs = parseWorkflowDispatchInputs(file.text)
      const defaults: Record<string, string> = {}
      for (const s of specs) {
        if (s.type === "boolean") {
          defaults[s.name] = s.defaultValue.toLowerCase() === "true" ? "true" : "false"
        } else if (s.type === "choice") {
          defaults[s.name] = s.defaultValue || s.options[0] || ""
        } else {
          defaults[s.name] = s.defaultValue || ""
        }
      }
      setDispatchSpecs(specs)
      setDispatchValues(defaults)
      readyDispatchRef.current = ref
    } catch (e: any) {
      if (aliveRef.current && dSeq === dispatchReqRef.current) setDispatchError(`读取参数失败：${e?.message || e}`)
    } finally {
      if (aliveRef.current && dSeq === dispatchReqRef.current) setDispatchLoadingSpecs(false)
    }
  }

  async function handleConfirmDispatch(submittedRef: string, submittedValues: Record<string, string>) {
    if (!dispatchWorkflowObj || dispatchSubmitting) return
    const ref = submittedRef.trim()
    if (!ref || ref !== readyDispatchRef.current || ref !== dispatchRef || dispatchLoadingSpecs) return
    for (const spec of dispatchSpecs) {
      if (spec.required && !(submittedValues[spec.name] || "").trim()) {
        setDispatchError(`必填参数「${spec.name}」不能为空`)
        return
      }
    }
    setDispatchSubmitting(true)
    setDispatchError(null)
    try {
      const inputs: Record<string, string> = {}
      for (const spec of dispatchSpecs) {
        const v = submittedValues[spec.name]
        if (v !== undefined && v !== "") inputs[spec.name] = v
      }
      await dispatchWorkflow(fullName, dispatchWorkflowObj.id, {
        ref,
        inputs: Object.keys(inputs).length > 0 ? inputs : undefined,
      })
      if (!aliveRef.current) return
      const name = dispatchWorkflowObj.displayName
      setDispatchWorkflowObj(null)
      showToast(`已触发 ${name}（${ref}）`, "success")
      const timer = setTimeout(() => {
        delayedTimersRef.current.delete(timer)
        if (aliveRef.current) void loadRef.current(true)
      }, 2000)
      delayedTimersRef.current.add(timer)
    } catch (e: any) {
      if (aliveRef.current) setDispatchError("触发失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setDispatchSubmitting(false)
    }
  }

  async function handleToggleWorkflowState(wf: ActionWorkflow) {
    const isActive = wf.state === "active"
    setBusyMessage(isActive ? `正在禁用 ${wf.displayName}…` : `正在启用 ${wf.displayName}…`)
    try {
      if (isActive) await disableWorkflow(fullName, wf.id)
      else await enableWorkflow(fullName, wf.id)
      if (!aliveRef.current) return
      setWorkflows((prev) =>
        prev.map((w) =>
          w.id === wf.id ? { ...w, state: isActive ? "disabled_manually" : "active" } : w
        )
      )
      showToast(isActive ? `已禁用 ${wf.displayName}` : `已启用 ${wf.displayName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("切换工作流状态失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleOpenWorkflowYaml(wf: ActionWorkflow) {
    if (!wf.path) return
    const targetBranch = branches.includes(defaultBranch) ? defaultBranch : branches[0] || defaultBranch
    if (!showFileOpening(`正在读取 ${wf.name}…`)) return
    try {
      const loaded = await loadRepoTextFile(fullName, targetBranch, wf.path)
      if (!aliveRef.current) return
      setNavTarget({ kind: "yaml", file: loaded, branch: targetBranch })
    } catch (e: any) {
      if (aliveRef.current) showToast("读取工作流 YAML 失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleCancelRun(run: ActionRun) {
    const ok = await Dialog.confirm({
      title: `取消运行 #${run.id}？`,
      message: `将中止「${run.displayTitle || run.name}」的当前执行。`,
      confirmLabel: "取消运行",
    })
    if (ok !== true) return
    setBusyMessage(`正在取消运行 #${run.id}…`)
    try {
      await cancelWorkflowRun(fullName, run.id)
      if (!aliveRef.current) return
      setRuns((prev) =>
        prev.map((r) => (r.id === run.id ? { ...r, status: "completed", conclusion: "cancelled" } : r))
      )
      showToast(`已请求取消运行 #${run.id}`, "success")
      const timer = setTimeout(() => {
        delayedTimersRef.current.delete(timer)
        if (aliveRef.current) void loadRef.current(true)
      }, 2000)
      delayedTimersRef.current.add(timer)
    } catch (e: any) {
      if (aliveRef.current) showToast("取消失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteRun(run: ActionRun) {
    const result = await Dialog.actionSheet({
      title: "删除工作流运行",
      message: `确认删除运行 #${run.id}（${run.displayTitle || run.name}）？\n此操作不可恢复，会删除全部记录、日志与工件。`,
      cancelButton: false,
      actions: [
        { label: "取消" },
        { label: "删除", destructive: true },
      ],
    })
    if (result !== 1) return
    try {
      await deleteWorkflowRun(fullName, run.id)
      if (!aliveRef.current) return
      setRuns((current) => current.filter((r) => r.id !== run.id))
      showToast("已删除运行 #" + run.id, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    }
  }

  async function handleRerunRun(run: ActionRun) {
    if (rerunning) return
    const avail = rerunAvailability(run)
    if (!avail.canRerunAll) {
      showToast(avail.reason || "当前运行不可重跑", "warning")
      return
    }
    let mode: RerunMode = "all"
    if (avail.canRerunFailed) {
      const result = await Dialog.actionSheet({
        title: "重新运行",
        message: `#${run.id}（${run.displayTitle || run.name}）`,
        cancelButton: false,
        actions: [
          { label: "取消" },
          { label: rerunModeLabel("failed") },
          { label: rerunModeLabel("all") },
        ],
      })
      if (result === 1) mode = "failed"
      else if (result === 2) mode = "all"
      else return
    } else {
      const confirmed = await Dialog.confirm({
        title: rerunModeLabel("all"),
        message: `确认重新运行 #${run.id}（${run.displayTitle || run.name}）的全部 Job？`,
        confirmLabel: "重新运行",
      })
      if (confirmed !== true) return
    }
    setRerunning(true)
    try {
      if (mode === "all") await rerunWorkflowRun(fullName, run.id)
      else await rerunFailedJobs(fullName, run.id)
      if (!aliveRef.current) return
      setRuns((current) =>
        current.map((r) => (r.id === run.id ? optimisticRerunRun(r) : r))
      )
      showToast("已发起" + rerunModeLabel(mode), "success")
      const timer = setTimeout(() => {
        delayedTimersRef.current.delete(timer)
        if (aliveRef.current) void loadRef.current(true)
      }, 2000)
      delayedTimersRef.current.add(timer)
    } catch (e: any) {
      if (aliveRef.current) {
        showToast("重新运行失败：" + String(e?.message || e), "error")
        void loadRef.current(true)
      }
    } finally {
      if (aliveRef.current) setRerunning(false)
    }
  }

  const selectedWorkflowObj =
    selectedWorkflowId != null ? workflows.find((w) => w.id === selectedWorkflowId) || null : null

  return (
    <List
      navigationTitle={fullName}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={handleRefresh}
      overlay={busyMessage ? { alignment: "center", content: <BusyOverlay title={busyMessage} dimBackground={!openingFile} /> } : undefined}
      onAppear={() => {
        visibleRef.current = true
        if (detailMutatedRef.current) {
          detailMutatedRef.current = false
          void load(true)
        }
      }}
      onDisappear={() => { visibleRef.current = false }}
      navigationDestination={{
        isPresented: navTarget !== null,
        onChanged: (presented: boolean) => {
          if (!presented) {
            setNavTarget(null)
            if (detailMutatedRef.current) {
              detailMutatedRef.current = false
              void load(true)
            }
          }
        },
        content:
          navTarget?.kind === "run" ? (
            <ActionRunDetailPage
              key={`${fullName}-${navTarget.runId}`}
              fullName={fullName}
              runId={navTarget.runId}
              canWrite={allowWrite}
              onRunMutated={() => { detailMutatedRef.current = true }}
            />
          ) : navTarget?.kind === "yaml" ? (
            <GitHubFileEditor
              key={`wf-yaml-${navTarget.file.path}-${navTarget.file.sha}`}
              fullName={fullName}
              branch={navTarget.branch}
              file={navTarget.file}
              readOnly={!allowWrite}
              onClose={() => setNavTarget(null)}
              onSaved={() => void loadMeta()}
            />
          ) : (
            <Text>加载中…</Text>
          ),
      }}
      sheet={{
        isPresented: dispatchWorkflowObj !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !dispatchSubmitting) {
            dispatchReqRef.current++
            setDispatchWorkflowObj(null)
            setDispatchError(null)
          }
        },
        content: dispatchWorkflowObj ? (
          <DispatchWorkflowSheet
            key={`dispatch-${dispatchWorkflowObj.id}`}
            workflow={dispatchWorkflowObj}
            branches={branches}
            initialRef={dispatchRef}
            onRefChange={(ref) => void loadDispatchSpecs(dispatchWorkflowObj, ref)}
            specsReady={!!dispatchRef && readyDispatchRef.current === dispatchRef}
            loadingSpecs={dispatchLoadingSpecs}
            specs={dispatchSpecs}
            initialValues={dispatchValues}
            submitting={dispatchSubmitting}
            error={dispatchError}
            onCancel={() => {
              dispatchReqRef.current++
              setDispatchWorkflowObj(null)
              setDispatchError(null)
            }}
            onConfirm={(ref, values) => void handleConfirmDispatch(ref, values)}
          />
        ) : <Text />,
      }}
      toolbar={
        <Toolbar>
          {onClose ? (
            <ToolbarItem placement="topBarLeading">
              <Button action={onClose}>
                <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
              </Button>
            </ToolbarItem>
          ) : null}
          {workflows.length > 0 && allowWrite && hasToken() ? (
            <ToolbarItem placement="topBarTrailing">
              <Menu title="触发" systemImage="play.circle">
                {workflows.map((wf) => (
                  <Button
                    key={`disp-${wf.id}`}
                    title={wf.state === "active" ? wf.displayName : `${wf.displayName}（已禁用）`}
                    systemImage={wf.state === "active" ? "bolt.fill" : "slash.circle"}
                    action={() => void openDispatchSheet(wf)}
                    disabled={wf.state !== "active"}
                  />
                ))}
              </Menu>
            </ToolbarItem>
          ) : null}
          {workflows.length > 0 ? (
            <ToolbarItem placement="topBarTrailing">
              <Menu title="更多" systemImage="ellipsis">
                {selectedWorkflowObj ? (
                  <>
                    {selectedWorkflowObj.path ? (
                      <Button
                        title={`查看 ${selectedWorkflowObj.name} YAML`}
                        systemImage="doc.plaintext"
                        action={() => void handleOpenWorkflowYaml(selectedWorkflowObj)}
                      />
                    ) : null}
                    {allowWrite && hasToken() ? (
                      <Button
                        title={selectedWorkflowObj.state === "active" ? `禁用「${selectedWorkflowObj.displayName}」` : `启用「${selectedWorkflowObj.displayName}」`}
                        systemImage={selectedWorkflowObj.state === "active" ? "pause.circle" : "play.circle"}
                        action={() => void handleToggleWorkflowState(selectedWorkflowObj)}
                      />
                    ) : null}
                  </>
                ) : (
                  workflows.slice(0, 8).map((wf) => (
                    <Button
                      key={`yaml-${wf.id}`}
                      title={`查看 ${wf.displayName} YAML`}
                      systemImage="doc.plaintext"
                      action={() => void handleOpenWorkflowYaml(wf)}
                    />
                  ))
                )}
              </Menu>
            </ToolbarItem>
          ) : null}
        </Toolbar>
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
      <Section header={<Text>筛选</Text>}>
        {workflows.length > 0 ? (
          <Picker
            title="工作流"
            value={selectedWorkflowId != null ? String(selectedWorkflowId) : ""}
            onChanged={(value: string) => setSelectedWorkflowId(value ? Number(value) : null)}
          >
            <Text tag="">全部工作流</Text>
            {workflows.map((wf) => (
              <Text key={wf.id} tag={String(wf.id)}>
                {wf.state === "active" ? wf.displayName : `${wf.displayName}（已禁用）`}
              </Text>
            ))}
          </Picker>
        ) : null}
        {branches.length > 0 ? (
          <Picker
            title="分支"
            value={selectedBranch}
            onChanged={setSelectedBranch}
          >
            <Text tag="">全部分支</Text>
            {branches.map((b) => (
              <Text key={b} tag={b}>{b}</Text>
            ))}
          </Picker>
        ) : null}
        <Picker
          title="状态"
          value={selectedStatus}
          onChanged={setSelectedStatus}
        >
          {STATUS_FILTER_OPTIONS.map((opt) => (
            <Text key={opt.tag} tag={opt.tag}>{opt.label}</Text>
          ))}
        </Picker>
      </Section>

      <Section
        header={<Text>工作流运行（{runs.length}）</Text>}
        footer={hasMore ? (
          <HStack frame={{ maxWidth: "infinity" }}>
            <Spacer />
            <Button action={() => void load(false)} disabled={loadingMore}>
              <HStack spacing={4}>
                <Image systemName={loadingMore ? "hourglass" : "chevron.down"} font={14} />
                <Text font={14}>{loadingMore ? "加载中…" : "加载更多"}</Text>
              </HStack>
            </Button>
            <Spacer />
          </HStack>
        ) : undefined}
      >
        {loading ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>加载中…</Text>
        ) : runs.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>没有符合条件的工作流运行</Text>
        ) : runs.map((run) => (
          <ActionRunRow
            key={run.id}
            run={run}
            artifactCount={artifactCounts[run.id] || 0}
            canWrite={allowWrite}
            onSelect={() => setNavTarget({ kind: "run", runId: run.id })}
            onDelete={() => void handleDeleteRun(run)}
            onRerun={() => void handleRerunRun(run)}
            onCancel={() => void handleCancelRun(run)}
          />
        ))}
      </Section>
    </List>
  )
}

export default ActionsPage
