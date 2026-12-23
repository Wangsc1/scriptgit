/**
 * pages/ActionRunDetailPage.tsx - 工作流运行详情页
 *
 * 展示单个运行的概要信息、Job 列表与步骤状态。
 * 点击 Job 展开步骤与日志摘要，提供「查看完整日志」入口进入富文本查看器。
 */

import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  ProgressView,
  Section,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
  type ShapeStyle,
} from "scripting"
import { groupedNavigation } from "../constants/theme"
import type { ActionAnnotation, ActionArtifact, ActionJob, ActionRun, ActionStep } from "../types/github"
import {
  cancelWorkflowRun,
  getWorkflowRun,
  listWorkflowJobs,
  getJobLog,
  getJobAnnotations,
  listArtifacts,
  resolveArtifactDownload,
  rerunWorkflowRun,
  rerunFailedJobs,
} from "../api/githubApi"
import { AvatarView } from "../components/AvatarView"
import { ActionLogViewer } from "../components/ActionLogViewer"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { formatByteSize, relativeTime } from "../utils/format"
import { formatStepDuration } from "../utils/actionsLog"
import { rerunAvailability, rerunModeLabel, type RerunMode } from "../utils/actionsRerun"
import {
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_ACCENT,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

/** 运行/Job 状态对应的图标与颜色（与 ActionsPage 一致） */
function statusVisual(
  status: string,
  conclusion: string | null
): { icon: string; color: ShapeStyle; label: string } {
  if (status === "in_progress") {
    return { icon: "arrow.triangle.2.circlepath", color: COLOR_ORANGE, label: "进行中" }
  }
  if (status === "queued") {
    return { icon: "clock", color: COLOR_ORANGE, label: "排队中" }
  }
  switch (conclusion) {
    case "success":
      return { icon: "checkmark.circle.fill", color: COLOR_GREEN, label: "成功" }
    case "failure":
      return { icon: "xmark.circle.fill", color: COLOR_RED, label: "失败" }
    case "cancelled":
      return { icon: "minus.circle.fill", color: COLOR_SECONDARY_LABEL, label: "已取消" }
    case "skipped":
      return { icon: "forward.circle.fill", color: COLOR_SECONDARY_LABEL, label: "已跳过" }
    case "timed_out":
      return { icon: "exclamationmark.triangle.fill", color: COLOR_RED, label: "超时" }
    default:
      return { icon: "circle.fill", color: COLOR_SECONDARY_LABEL, label: conclusion || "完成" }
  }
}

/** 步骤状态图标 */
function stepIcon(
  status: string,
  conclusion: string | null
): { icon: string; color: ShapeStyle } {
  if (status === "in_progress") {
    return { icon: "arrow.triangle.2.circlepath", color: COLOR_ORANGE }
  }
  if (status === "queued") {
    return { icon: "clock", color: COLOR_ORANGE }
  }
  const v = statusVisual(status, conclusion)
  return { icon: v.icon, color: v.color }
}

export function ActionRunDetailPage({
  fullName,
  runId,
  canWrite,
  onRunMutated,
}: {
  fullName: string
  runId: number
  canWrite?: boolean
  onRunMutated?: () => void
}) {
  const allowWrite = Boolean(
    hasToken() &&
      !getRepoSnapshot(fullName)?.repo?.archived &&
      (canWrite !== undefined
        ? canWrite
        : (() => {
            const snap = getRepoSnapshot(fullName)
            const me = getVerifiedUser()?.login || ""
            if (snap) return canWriteRepo(snap.repo, fullName, me)
            const owner = (fullName.split("/")[0] || "").toLowerCase()
            return Boolean(me && me.toLowerCase() === owner)
          })())
  )
  const [run, setRun] = useState<ActionRun | null>(null)
  const [jobs, setJobs] = useState<ActionJob[]>([])
  const [error, setError] = useState<string | null>(null)
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  // 当前展开查看日志的 Job ID
  const [expandedJobId, setExpandedJobId] = useState<number | null>(null)
  const [logText, setLogText] = useState<string | null>(null)
  const [logLoading, setLogLoading] = useState(false)
  const [logError, setLogError] = useState<string | null>(null)
  // 进入富文本日志查看器的 Job（名称用于标题、步骤列表与预选步骤）
  const [viewerJob, setViewerJob] = useState<{
    id?: number
    name: string
    log: string
    steps?: ActionStep[]
    initialStepNumber?: number
  } | null>(null)
  const aliveRef = useRef(true)
  const loadReqRef = useRef(0)
  const logRequestRef = useRef(0)
  const rerunTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    aliveRef.current = false
    loadReqRef.current++
    logRequestRef.current++
    if (rerunTimerRef.current !== null) clearTimeout(rerunTimerRef.current)
  }, [])
  // 工件列表
  const [artifacts, setArtifacts] = useState<ActionArtifact[]>([])
  // 注解列表（所有 Job 的注解合并）
  const [annotations, setAnnotations] = useState<ActionAnnotation[]>([])
  // 工件下载
  const [downloadingId, setDownloadingId] = useState<number | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<number>(0)
  // 下载结果常驻在工件行内：下载可能在已推入的子页（日志查看器）打开时完成，toast 会被遮住
  const [downloadResult, setDownloadResult] = useState<{
    id: number
    message: string
    ok: boolean
  } | null>(null)
  // 是否正在发起重跑（防重复提交）
  const [rerunning, setRerunning] = useState(false)

  async function load() {
    const req = ++loadReqRef.current
    setError(null)
    try {
      const [runData, jobsData, artifactsData] = await Promise.all([
        getWorkflowRun(fullName, runId),
        listWorkflowJobs(fullName, runId),
        listArtifacts(fullName, runId),
      ])
      if (!aliveRef.current || req !== loadReqRef.current) return
      setRun(runData)
      setJobs(jobsData)
      setArtifacts(artifactsData)
      // 后台获取注解（不阻塞首屏渲染）
      void loadAnnotations(jobsData, req)
    } catch (e: any) {
      if (aliveRef.current && req === loadReqRef.current) {
        setError(String(e?.message || e))
      }
    }
  }

  /** 获取所有 Job 的注解并合并 */
  async function loadAnnotations(jobsData: ActionJob[], expectedReq: number) {
    const checkRunIds = jobsData
      .map((j) => j.checkRunId)
      .filter((id): id is number => id != null)
    if (checkRunIds.length === 0) {
      if (aliveRef.current && expectedReq === loadReqRef.current) {
        setAnnotations([])
      }
      return
    }
    try {
      const results = await Promise.all(
        checkRunIds.map((id) => getJobAnnotations(fullName, id))
      )
      if (!aliveRef.current || expectedReq !== loadReqRef.current) return
      const merged = results.flat()
      setAnnotations(merged)
    } catch {
      // 注解加载失败不阻塞页面
      if (aliveRef.current && expectedReq === loadReqRef.current) {
        setAnnotations([])
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => {
      loadReqRef.current++
    }
  }, [fullName, runId])

  /**
   * 发起重新运行：先确认，成功后延迟重拉详情
   * （GitHub 需几秒才会把新的 queued 状态反映到接口）。
   */
  async function handleRerun(mode: RerunMode) {
    if (rerunning || !run) return
    const label = rerunModeLabel(mode)
    const confirmed = await Dialog.confirm({
      title: label,
      message:
        mode === "all"
          ? `确认重新运行 #${run.id} 的全部 Job？`
          : `确认重新运行 #${run.id} 中失败的 Job（含依赖它们的 Job）？`,
      confirmLabel: "重新运行",
    })
    if (confirmed !== true) return
    setRerunning(true)
    try {
      if (mode === "all") await rerunWorkflowRun(fullName, run.id)
      else await rerunFailedJobs(fullName, run.id)
      if (!aliveRef.current) return
      onRunMutated?.()
      showToast("已发起" + label, "success")
      if (rerunTimerRef.current !== null) clearTimeout(rerunTimerRef.current)
      rerunTimerRef.current = setTimeout(() => {
        rerunTimerRef.current = null
        if (aliveRef.current) void load()
      }, 2000)
    } catch (e: any) {
      if (aliveRef.current) showToast("重新运行失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setRerunning(false)
    }
  }

  async function toggleJobLog(job: ActionJob) {
    // 再次点击同一 Job 则折叠
    if (expandedJobId === job.id) {
      logRequestRef.current++
      setExpandedJobId(null)
      setLogText(null)
      setLogError(null)
      setLogLoading(false)
      return
    }
    const req = ++logRequestRef.current
    setExpandedJobId(job.id)
    setLogText(null)
    setLogError(null)
    setLogLoading(true)
    try {
      const text = await getJobLog(fullName, job.id)
      if (aliveRef.current && req === logRequestRef.current) setLogText(text)
    } catch (e: any) {
      if (aliveRef.current && req === logRequestRef.current) setLogError(String(e?.message || e))
    } finally {
      if (aliveRef.current && req === logRequestRef.current) setLogLoading(false)
    }
  }

  /** 点击步骤：确保日志已加载后打开查看器并预选该步骤 */
  async function handleStepClick(job: ActionJob, step: ActionStep) {
    // 日志已在当前展开 Job 中加载过
    if (expandedJobId === job.id && logText) {
      setViewerJob({
        id: job.id,
        name: job.name,
        log: logText,
        steps: job.steps,
        initialStepNumber: step.number,
      })
      return
    }
    // 日志未加载：先展开 Job 并加载日志
    const req = ++logRequestRef.current
    setExpandedJobId(job.id)
    setLogText(null)
    setLogError(null)
    setLogLoading(true)
    try {
      const text = await getJobLog(fullName, job.id)
      if (!aliveRef.current || req !== logRequestRef.current) return
      setLogText(text)
      // 加载成功后直接打开查看器
      setViewerJob({
        id: job.id,
        name: job.name,
        log: text,
        steps: job.steps,
        initialStepNumber: step.number,
      })
    } catch (e: any) {
      if (aliveRef.current && req === logRequestRef.current) {
        setLogError(String(e?.message || e))
        showToast("日志加载失败：" + String(e?.message || e), "error")
      }
    } finally {
      if (aliveRef.current && req === logRequestRef.current) setLogLoading(false)
    }
  }

  async function handleDownload(artifact: ActionArtifact) {
    if (downloadingId != null) return
    setDownloadingId(artifact.id)
    setDownloadProgress(0)
    setDownloadResult(null)
    const tmpDir = FileManager.temporaryDirectory
    const cleanedName = artifact.name
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 100) || "artifact"
    const filepath = `${tmpDir}/${Math.floor(artifact.id)}-${cleanedName}.zip`
    try {
      const { url, headers } = await resolveArtifactDownload(fullName, artifact.id)
      // 使用 BackgroundURLSession 下载，支持进度回调
      const task = BackgroundURLSession.startDownload({
        url,
        destination: filepath,
        headers,
      })
      task.onProgress = (details: { totalBytesExpectedToWrite: number; totalBytesWritten: number; progress: number }) => {
        if (!aliveRef.current) return
        if (details.totalBytesExpectedToWrite > 0) {
          setDownloadProgress(details.totalBytesWritten / details.totalBytesExpectedToWrite)
        } else {
          setDownloadProgress(details.progress)
        }
      }
      await new Promise<void>((resolve, reject) => {
        task.onFinishDownload = (error: unknown, details?: any) => {
          if (error) {
            reject(error)
            return
          }
          const statusCode = Number(details?.response?.statusCode ?? details?.statusCode ?? 0)
          if (statusCode >= 400) {
            reject(new Error(`HTTP ${statusCode}`))
            return
          }
          resolve()
        }
        task.resume()
      })
      if (!aliveRef.current) return
      // 弹出分享面板供用户保存
      await ShareSheet.present([filepath])
      if (aliveRef.current) {
        setDownloadResult({ id: artifact.id, message: "已下载", ok: true })
      }
    } catch (e: any) {
      if (aliveRef.current) {
        setDownloadResult({
          id: artifact.id,
          message: "下载失败：" + String(e?.message || e),
          ok: false,
        })
      }
    } finally {
      // 无论成功、失败或取消，都清理临时文件
      try {
        if (FileManager.existsSync(filepath)) {
          FileManager.removeSync(filepath)
        }
      } catch (_e) {
        // 清理失败不影响主流程
      }
      if (aliveRef.current) {
        setDownloadingId(null)
        setDownloadProgress(0)
      }
    }
  }


  const runVisual = run
    ? statusVisual(run.status, run.conclusion)
    : null

  async function handleCancelCurrentRun() {
    if (rerunning || !run) return
    const confirmed = await Dialog.confirm({
      title: `取消运行 #${run.id}？`,
      message: `将中止「${run.displayTitle || run.name}」的当前执行。`,
      confirmLabel: "取消运行",
    })
    if (confirmed !== true) return
    setRerunning(true)
    try {
      await cancelWorkflowRun(fullName, run.id)
      if (!aliveRef.current) return
      setRun((prev) => (prev ? { ...prev, status: "completed", conclusion: "cancelled" } : prev))
      onRunMutated?.()
      showToast("已请求取消运行", "success")
      if (rerunTimerRef.current !== null) clearTimeout(rerunTimerRef.current)
      rerunTimerRef.current = setTimeout(() => {
        rerunTimerRef.current = null
        if (aliveRef.current) void load()
      }, 2000)
    } catch (e: any) {
      if (aliveRef.current) showToast("取消失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setRerunning(false)
    }
  }

  /** 右上角菜单：有写权限时提供取消运行 / 重新运行 + 在 GitHub 打开 */
  function renderMenu(current: ActionRun) {
    const rerun = rerunAvailability(current)
    const isActive = current.status === "queued" || current.status === "in_progress"
    return (
      <Menu title="更多" systemImage={rerunning ? "hourglass" : "ellipsis.circle"}>
        {allowWrite && isActive ? (
          <Button
            title="取消运行"
            systemImage="stop.circle"
            role="destructive"
            action={() => void handleCancelCurrentRun()}
            disabled={rerunning}
          />
        ) : null}
        {allowWrite && !isActive ? (
          rerun.canRerunAll ? (
            <Button
              title={rerunModeLabel("all")}
              systemImage="arrow.clockwise"
              action={() => handleRerun("all")}
              disabled={rerunning}
            />
          ) : (
            <Button
              title={rerun.reason || "当前不可重新运行"}
              systemImage="clock"
              action={() => {}}
              disabled
            />
          )
        ) : null}
        {allowWrite && rerun.canRerunFailed ? (
          <Button
            title={rerunModeLabel("failed")}
            systemImage="arrow.clockwise.circle"
            action={() => handleRerun("failed")}
            disabled={rerunning}
          />
        ) : null}
        <Button
          title="在 GitHub 打开"
          systemImage="safari"
          disabled={!/^https?:\/\//i.test(current.htmlUrl)}
          action={() => {
            if (/^https?:\/\//i.test(current.htmlUrl)) {
              if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                void Safari.openURL(current.htmlUrl)
              } else if (typeof Safari !== "undefined" && typeof Safari.present === "function") {
                Safari.present(current.htmlUrl)
              }
            }
          }}
        />
      </Menu>
    )
  }

  return (
    <List
      navigationTitle={run ? `#${run.id}` : "加载中…"}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={load}
      navigationDestination={{
        isPresented: viewerJob != null,
        onChanged: (presented: boolean) => {
          if (!presented) setViewerJob(null)
        },
        content: viewerJob != null ? (
          <ActionLogViewer
            key={`${viewerJob.id ?? viewerJob.name}:${viewerJob.initialStepNumber ?? "all"}`}
            logText={viewerJob.log}
            jobName={viewerJob.name}
            steps={viewerJob.steps}
            initialStepNumber={viewerJob.initialStepNumber}
          />
        ) : (
          <Text>加载中…</Text>
        ),
      }}
      toolbar={{
        topBarTrailing: run ? renderMenu(run) : undefined,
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
      {error ? (
        <Section footer={<Text>{error}</Text>}>
          <Button title="重试" systemImage="arrow.clockwise" action={load} />
        </Section>
      ) : !run ? (
        <Section>
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>加载中…</Text>
        </Section>
      ) : (
        <>
          {/* 运行概要 */}
          <Section header={<Text>运行概要</Text>}>
            <Text font={16} foregroundStyle={COLOR_LABEL} lineLimit={3}>
              {run.displayTitle || run.name}
            </Text>
            <HStack alignment="center" spacing={8}>
              <Image
                systemName={runVisual!.icon}
                font={14}
                foregroundStyle={runVisual!.color}
              />
              <Text font={13} foregroundStyle={runVisual!.color}>{runVisual!.label}</Text>
              <AvatarView url={run.actorAvatarUrl} size={16} />
              <Text font={13} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {run.actorLogin} · {relativeTime(run.createdAt)}
              </Text>
            </HStack>
            <HStack alignment="center" spacing={6}>
              <Image systemName="flowchart.fill" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                {run.workflowName}
              </Text>
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>·</Text>
              <Image systemName="arrow.triangle.branch" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>{run.headBranch}</Text>
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>·</Text>
              <Image systemName="bolt.fill" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>{run.event}</Text>
            </HStack>
            {run.headShaShort ? (
              <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                提交：{run.headShaShort}
              </Text>
            ) : null}
          </Section>

          {/* 注解（类似 GitHub 网页 Annotations）：加载中不占位，有内容才显示 */}
          {annotations.length > 0 ? (
            <Section header={<Text>注解（{annotations.length}）</Text>}>
              {annotations.map((ann, idx) => {
                const isFailure = ann.level === "failure"
                const isWarning = ann.level === "warning"
                const icon = isFailure ? "xmark.octagon.fill" : isWarning ? "exclamationmark.triangle.fill" : "info.circle.fill"
                const color = isFailure ? COLOR_RED : isWarning ? COLOR_ORANGE : COLOR_ACCENT
                return (
                  <VStack key={idx} alignment="leading" spacing={4}>
                    {/* 图标与文本紧贴：图标自然尺寸 + 零间距，消除 SF Symbol 内边距造成的视觉空隙 */}
                    <HStack alignment="center" spacing={0} frame={{ maxWidth: "infinity" }}>
                      <Image systemName={icon} font={17} foregroundStyle={color} />
                      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }} padding={{ leading: 6 }}>
                        {ann.title ? (
                          <Text font={13} foregroundStyle={COLOR_LABEL} lineLimit={2}>
                            {ann.title}
                          </Text>
                        ) : null}
                        <Text font={12} foregroundStyle={isFailure ? COLOR_RED : COLOR_SECONDARY_LABEL} lineLimit={4}>
                          {ann.message}
                        </Text>
                        {ann.path ? (
                          <HStack alignment="center" spacing={4}>
                            <Image systemName="doc.text" font={10} foregroundStyle={COLOR_TERTIARY_LABEL} />
                            <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
                              {ann.path}{ann.startLine ? `:${ann.startLine}` : ""}
                            </Text>
                          </HStack>
                        ) : null}
                      </VStack>
                    </HStack>
                  </VStack>
                )
              })}
            </Section>
          ) : null}

          {/* Jobs */}
          <Section header={<Text>Jobs（{jobs.length}）</Text>}>
            {jobs.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>没有 Job</Text>
            ) : (
              jobs.map((job) => {
                const v = statusVisual(job.status, job.conclusion)
                const isExpanded = expandedJobId === job.id
                return (
                  <VStack key={job.id} alignment="leading" spacing={8}>
                    <Button
                      action={() => toggleJobLog(job)}
                      buttonStyle="plain"
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                    >
                      <HStack alignment="center" spacing={8} frame={{ maxWidth: "infinity" }}>
                        <Image systemName={v.icon} font={14} foregroundStyle={v.color} />
                        <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                          {job.name}
                        </Text>
                        <Text font={12} foregroundStyle={v.color}>{v.label}</Text>
                        <Image
                          systemName={isExpanded ? "chevron.down" : "chevron.right"}
                          font={12}
                          foregroundStyle={COLOR_SECONDARY_LABEL}
                        />
                      </HStack>
                    </Button>

                    {/* 步骤列表（可点击查看对应步骤日志） */}
                    {isExpanded && job.steps.length > 0 ? (
                      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity" }}>
                        {job.steps.map((step) => {
                          const si = stepIcon(step.status, step.conclusion)
                          const duration = formatStepDuration(step.startedAt, step.completedAt)
                          return (
                            <Button
                              key={step.number}
                              action={() => handleStepClick(job, step)}
                              buttonStyle="plain"
                              disabled={logLoading}
                              frame={{ maxWidth: "infinity", alignment: "leading" }}
                            >
                              <HStack alignment="center" spacing={6}>
                                <Image systemName={si.icon} font={11} foregroundStyle={si.color} />
                                <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                                  {step.name}
                                </Text>
                                {duration ? (
                                  <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL}>
                                    {duration}
                                  </Text>
                                ) : null}
                                {logLoading ? (
                                  <Image systemName="arrow.triangle.2.circlepath" font={10} foregroundStyle={COLOR_TERTIARY_LABEL} />
                                ) : (
                                  <Image systemName="chevron.right" font={10} foregroundStyle={COLOR_TERTIARY_LABEL} />
                                )}
                              </HStack>
                            </Button>
                          )
                        })}
                      </VStack>
                    ) : null}

                    {/* 步骤加载中提示 */}
                    {isExpanded && logLoading ? (
                      <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>加载日志中…</Text>
                    ) : null}
                    {isExpanded && logError ? (
                      <Text font={12} foregroundStyle={COLOR_RED}>日志加载失败：{logError}</Text>
                    ) : null}
                  </VStack>
                )
              })
            )}
          </Section>

          {/* 工件 */}
          {artifacts.length > 0 ? (
            <Section header={<Text>工件（{artifacts.length}）</Text>}>
              {artifacts.map((artifact) => (
                <VStack key={artifact.id} alignment="leading" spacing={4}>
                  <HStack alignment="center" spacing={8} frame={{ maxWidth: "infinity" }}>
                    <Image
                      systemName={artifact.expired ? "tray.fill" : "tray"}
                      font={16}
                      frame={{ width: 20, height: 20, alignment: "center" }}
                      foregroundStyle={artifact.expired ? COLOR_RED : COLOR_SECONDARY_LABEL}
                    />
                    <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {artifact.name}
                      </Text>
                      <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {formatByteSize(artifact.sizeInBytes)}
                        {artifact.expired ? " · 已过期" : " · 有效"}
                        · 创建于 {relativeTime(artifact.createdAt)}
                      </Text>
                    </VStack>
                    {!artifact.expired ? (
                      !hasToken() ? (
                        <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>需 Token</Text>
                      ) : downloadingId === artifact.id ? (
                        <Text font={14} foregroundStyle={COLOR_SECONDARY_LABEL}>
                          {Math.round(downloadProgress * 100)}%
                        </Text>
                      ) : (
                        <Button
                          action={() => handleDownload(artifact)}
                          disabled={downloadingId != null}
                        >
                          <Image
                            systemName="square.and.arrow.down"
                            font={16}
                            frame={{ width: 20, height: 20, alignment: "center" }}
                          />
                        </Button>
                      )
                    ) : (
                      <Text font={14} foregroundStyle={COLOR_RED}>已过期</Text>
                    )}
                  </HStack>
                  {/* 下载进度条 */}
                  {downloadingId === artifact.id && !artifact.expired ? (
                    <ProgressView value={downloadProgress} />
                  ) : null}
                  {/* 下载结果：常驻在行内，从子页返回后仍可见 */}
                  {downloadResult?.id === artifact.id ? (
                    <Text
                      font={12}
                      foregroundStyle={downloadResult.ok ? COLOR_GREEN : COLOR_RED}
                    >
                      {downloadResult.message}
                    </Text>
                  ) : null}
                </VStack>
              ))}
            </Section>
          ) : null}
        </>
      )}
    </List>
  )
}

export default ActionRunDetailPage
