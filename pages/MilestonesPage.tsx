/**
 * pages/MilestonesPage.tsx - 仓库里程碑（Milestones）管理页（v2.61）
 *
 * 查看开放/已关闭里程碑及完成进度，写权限下支持新建、关闭/重开与删除里程碑。
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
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
import type { GitHubMilestone } from "../types/github"
import {
  createRepoMilestone,
  deleteRepoMilestone,
  listRepoMilestones,
  updateRepoMilestone,
} from "../api/githubApi"
import { hasToken } from "../services/authStore"
import { BusyOverlay } from "../components/BusyOverlay"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { useObservableField } from "../hooks/useObservableField"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function CreateMilestoneSheet({
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (title: string, desc: string) => void
}) {
  const titleField = useObservableField("")
  const descField = useObservableField("")
  return (
    <FormSheet
      navigationTitle="新建里程碑"
      confirmTitle={busy ? "创建中…" : "创建"}
      confirmDisabled={busy || !titleField.hasValidText}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onConfirm(titleField.getValue().trim(), descField.getValue().trim())}
    >
      <Section header={<Text>里程碑信息</Text>}>
        <FormRow label="标题" observable={titleField.obs} prompt="如 v3.0 正式版" />
        <FormRow label="描述" observable={descField.obs} prompt="可选说明" multiline />
      </Section>
    </FormSheet>
  )
}

export function MilestonesPage({
  fullName,
  canWrite = false,
}: {
  fullName: string
  canWrite?: boolean
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [stateFilter, setStateFilter] = useState<"open" | "closed">("open")
  const [items, setItems] = useState<GitHubMilestone[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [createSessionId, setCreateSessionId] = useState(0)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const seqRef = useRef(0)

  async function load(targetState = stateFilter) {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const list = await listRepoMilestones(fullName, targetState)
      if (!aliveRef.current || seq !== seqRef.current) return
      setItems(list)
    } catch (e: any) {
      if (aliveRef.current && seq === seqRef.current) {
        setError(String(e?.message || e))
      }
    } finally {
      if (aliveRef.current && seq === seqRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load(stateFilter)
    return () => {
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, stateFilter])

  async function handleCreate(title: string, desc: string) {
    if (creating || !title) return
    setCreating(true)
    setCreateError(null)
    try {
      const created = await createRepoMilestone(fullName, {
        title,
        description: desc,
      })
      if (!aliveRef.current) return
      setShowCreate(false)
      if (stateFilter === "open") {
        setItems((prev) => [created, ...prev])
      } else {
        setStateFilter("open")
      }
      showToast(`已创建里程碑「${created.title}」`, "success")
    } catch (e: any) {
      if (aliveRef.current) setCreateError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreating(false)
    }
  }

  async function handleToggleState(m: GitHubMilestone) {
    const nextState: "open" | "closed" = m.state === "open" ? "closed" : "open"
    setBusyMessage(nextState === "closed" ? "正在关闭里程碑…" : "正在重新打开…")
    try {
      await updateRepoMilestone(fullName, m.number, { state: nextState })
      if (!aliveRef.current) return
      setItems((prev) => prev.filter((x) => x.number !== m.number))
      showToast(nextState === "closed" ? "已关闭里程碑" : "已重新打开里程碑", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("操作失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDelete(m: GitHubMilestone) {
    const ok = await Dialog.confirm({
      title: `删除里程碑「${m.title}」？`,
      message: "删除后该里程碑不可恢复（不会删除关联的 Issue/PR）。",
      confirmLabel: "确认删除",
    })
    if (ok !== true) return
    setBusyMessage("正在删除里程碑…")
    try {
      await deleteRepoMilestone(fullName, m.number)
      if (!aliveRef.current) return
      setItems((prev) => prev.filter((x) => x.number !== m.number))
      showToast("已删除里程碑", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle="里程碑"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load(stateFilter)}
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
      sheet={{
        isPresented: showCreate,
        onChanged: (p: boolean) => {
          if (!p && !creating) {
            setShowCreate(false)
            setCreateError(null)
          }
        },
        content: (
          <CreateMilestoneSheet
            key={`ms-create-${createSessionId}`}
            busy={creating}
            error={createError}
            onCancel={() => {
              setShowCreate(false)
              setCreateError(null)
            }}
            onConfirm={(title, desc) => void handleCreate(title, desc)}
          />
        ),
      }}
      toolbar={{
        topBarTrailing: canWrite && hasToken() ? (
          <Button
            title="新建"
            systemImage="plus"
            action={() => {
              setCreateError(null)
              setCreateSessionId((s) => s + 1)
              setShowCreate(true)
            }}
          />
        ) : undefined,
      }}
    >
      <Section>
        <FilledSegmentedControl
          value={stateFilter}
          options={[
            { value: "open" as const, title: "开放" },
            { value: "closed" as const, title: "已关闭" },
          ]}
          onChanged={setStateFilter}
        />
      </Section>

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section header={<Text>{stateFilter === "open" ? "开放里程碑" : "已关闭里程碑"}（{items.length}）</Text>}>
        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载…</Text>
          </HStack>
        ) : items.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无里程碑</Text>
        ) : (
          items.map((m) => {
            const total = m.openIssues + m.closedIssues
            const pct = total > 0 ? Math.round((m.closedIssues / total) * 100) : 0
            return (
              <VStack
                key={m.number}
                alignment="leading"
                spacing={6}
                padding={{ vertical: 4 }}
                trailingSwipeActions={
                  canWrite && hasToken()
                    ? {
                        allowsFullSwipe: false,
                        actions: [
                          <Button
                            title={m.state === "open" ? "关闭" : "重开"}
                            tint={SWIPE.alternate}
                            action={() => void handleToggleState(m)}
                          />,
                          <Button
                            title="删除"
                            tint={SWIPE.destructive}
                            action={() => void handleDelete(m)}
                          />,
                        ],
                      }
                    : undefined
                }
              >
                <HStack alignment="center" spacing={6}>
                  <Image
                    systemName="flag.fill"
                    font={13}
                    foregroundStyle={m.state === "open" ? COLOR_ACCENT : COLOR_SECONDARY_LABEL}
                  />
                  <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                    {m.title}
                  </Text>
                  <Spacer />
                  <ZStack alignment="center" background={<Capsule fill={pct === 100 ? SOFT_BG.green : SOFT_BG.blue} />} fixedSize>
                    <Text
                      font={11}
                      fontWeight="semibold"
                      foregroundStyle={pct === 100 ? COLOR_GREEN : COLOR_ACCENT}
                      padding={{ horizontal: 7, vertical: 2 }}
                    >
                      {pct}%
                    </Text>
                  </ZStack>
                </HStack>
                {m.description ? (
                  <Text font={12.5} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                    {m.description}
                  </Text>
                ) : null}
                <HStack alignment="center" spacing={10}>
                  <Text font={11.5} foregroundStyle={COLOR_GREEN}>
                    已完成 {m.closedIssues}
                  </Text>
                  <Text font={11.5} foregroundStyle={COLOR_ORANGE}>
                    开放 {m.openIssues}
                  </Text>
                  {m.dueOn ? (
                    <>
                      <Spacer />
                      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                        截止 {m.dueOn.slice(0, 10)}
                      </Text>
                    </>
                  ) : null}
                </HStack>
              </VStack>
            )
          })
        )}
      </Section>
    </List>
  )
}
