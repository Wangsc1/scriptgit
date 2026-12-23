/**
 * pages/RepoAdvancedSettingsPage.tsx - 仓库高级设置与安全中心（v2.63）
 *
 * - 功能开关与合并策略（仅管理员且非归档仓库可修改，按单字段原子合并回滚防并发弹回）
 * - 协作者、Webhooks、Actions 变量/密钥管理（仅管理员请求与修改，非管理员不发无权限请求）
 * - Dependabot 安全漏洞告警（只读概览与跳转）
 * - 全部半屏 FormSheet 采用独立 useObservableField 子组件并带 interactiveDismissDisabled
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  Toggle,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import {
  addRepoCollaborator,
  createRepoWebhook,
  deleteRepoActionsSecret,
  deleteRepoActionsVariable,
  deleteRepoWebhook,
  getRepoFeatureFlags,
  listRepoActionsSecrets,
  listRepoActionsVariables,
  listRepoCollaborators,
  listRepoDependabotAlerts,
  listRepoWebhooks,
  removeRepoCollaborator,
  updateRepoFeatureFlags,
  upsertRepoActionsVariable,
} from "../api/githubApi"
import type {
  GitHubActionsSecret,
  GitHubActionsVariable,
  GitHubCollaborator,
  GitHubDependabotAlert,
  GitHubRepoFeatureFlags,
  GitHubWebhook,
} from "../types/github"
import { AvatarView } from "../components/AvatarView"
import { hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { BusyOverlay } from "../components/BusyOverlay"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { toastContent } from "../components/Toast"
import { useObservableField } from "../hooks/useObservableField"
import { useToast } from "../hooks/useToast"
import { relativeTime } from "../utils/format"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type SettingsTab = "general" | "access" | "actions" | "security"

function severityStyle(sev: string): { label: string; fg: any; bg: any } {
  switch (sev.toLowerCase()) {
    case "critical": return { label: "严重", fg: COLOR_RED, bg: SOFT_BG.red }
    case "high": return { label: "高危", fg: COLOR_RED, bg: SOFT_BG.red }
    case "medium":
    case "moderate": return { label: "中危", fg: COLOR_ORANGE, bg: SOFT_BG.orange }
    default: return { label: "低危", fg: COLOR_ACCENT, bg: SOFT_BG.blue }
  }
}

function InviteCollaboratorSheet({
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (login: string, perm: "pull" | "push" | "admin") => void
}) {
  const loginField = useObservableField("")
  const [perm, setPerm] = useState<"pull" | "push" | "admin">("push")
  return (
    <FormSheet
      navigationTitle="邀请协作者"
      confirmTitle={busy ? "发送中…" : "发送邀请"}
      confirmDisabled={busy || !loginField.hasValidText}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => onConfirm(loginField.getValue().trim(), perm)}
    >
      <Section header={<Text>协作者信息</Text>}>
        <FormRow label="用户名" observable={loginField.obs} prompt="GitHub 用户名" />
        <Picker title="权限级别" value={perm} onChanged={(v: string) => setPerm(v as any)}>
          <Text tag="pull">只读（Read）</Text>
          <Text tag="push">读写（Write）</Text>
          <Text tag="admin">管理员（Admin）</Text>
        </Picker>
      </Section>
    </FormSheet>
  )
}

function CreateWebhookSheet({
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (url: string, eventsText: string, secret: string) => void
}) {
  const urlField = useObservableField("")
  const eventsField = useObservableField("push,pull_request")
  const secretField = useObservableField("")
  return (
    <FormSheet
      navigationTitle="新增 Webhook"
      confirmTitle={busy ? "创建中…" : "创建"}
      confirmDisabled={busy || !urlField.hasValidText}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm(
          urlField.getValue().trim(),
          eventsField.getValue().trim(),
          secretField.getValue().trim()
        )
      }
    >
      <Section header={<Text>Webhook 配置</Text>}>
        <FormRow label="URL" observable={urlField.obs} prompt="https://example.com/webhook" />
        <FormRow label="触发事件" observable={eventsField.obs} prompt="逗号分隔，如 push,pull_request" />
        <FormRow label="Secret" observable={secretField.obs} prompt="可选签名密钥" />
      </Section>
    </FormSheet>
  )
}

function UpsertVariableSheet({
  initialName,
  initialValue,
  isUpdate,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  initialName: string
  initialValue: string
  isUpdate: boolean
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (name: string, value: string) => void
}) {
  const nameField = useObservableField(initialName)
  const valueField = useObservableField(initialValue)
  return (
    <FormSheet
      navigationTitle={isUpdate ? `编辑变量 ${initialName}` : "新建 Actions 变量"}
      confirmTitle={busy ? "保存中…" : "保存"}
      confirmDisabled={busy || (!isUpdate && !nameField.hasValidText)}
      interactiveDismissDisabled={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm(
          isUpdate ? initialName : nameField.getValue().trim(),
          valueField.getValue()
        )
      }
    >
      <Section header={<Text>变量键值（明文）</Text>}>
        {!isUpdate ? (
          <FormRow label="变量名" observable={nameField.obs} prompt="例如 DEPLOY_ENV" />
        ) : (
          <Text font={14} fontDesign="monospaced" foregroundStyle={COLOR_LABEL}>{initialName}</Text>
        )}
        <FormRow label="变量值" observable={valueField.obs} prompt="输入变量值" multiline />
      </Section>
    </FormSheet>
  )
}

export function RepoAdvancedSettingsPage({
  fullName,
  canAdmin = false,
  isArchived: initialArchived,
  initialTab = "general",
}: {
  fullName: string
  canAdmin?: boolean
  isArchived?: boolean
  initialTab?: SettingsTab
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const isArchived = initialArchived ?? Boolean(getRepoSnapshot(fullName)?.repo?.archived)
  const effectiveCanAdmin = Boolean(canAdmin && hasToken() && !isArchived)
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [loading, setLoading] = useState(true)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  const [flags, setFlags] = useState<GitHubRepoFeatureFlags | null>(null)
  const [collaborators, setCollaborators] = useState<GitHubCollaborator[]>([])
  const [collabError, setCollabError] = useState<string | null>(null)
  const [webhooks, setWebhooks] = useState<GitHubWebhook[]>([])
  const [hookError, setHookError] = useState<string | null>(null)
  const [variables, setVariables] = useState<GitHubActionsVariable[]>([])
  const [secrets, setSecrets] = useState<GitHubActionsSecret[]>([])
  const [variablesError, setVariablesError] = useState<string | null>(null)
  const [secretsError, setSecretsError] = useState<string | null>(null)
  const [alerts, setAlerts] = useState<GitHubDependabotAlert[]>([])
  const [alertsError, setAlertsError] = useState<string | null>(null)

  const [sheetState, setSheetState] = useState<
    | { kind: "collab"; sessionId: number }
    | { kind: "hook"; sessionId: number }
    | { kind: "variable"; sessionId: number; name: string; value: string; isUpdate: boolean }
    | null
  >(null)
  const [savingSheet, setSavingSheet] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)
  const sheetSeqRef = useRef(0)

  const aliveRef = useRef(true)
  const loadSeqRef = useRef(0)

  async function loadAll() {
    const seq = ++loadSeqRef.current
    if (!hasToken()) {
      setCollabError("请先配置 GitHub Token")
      setHookError("请先配置 GitHub Token")
      setVariablesError("请先配置 GitHub Token")
      setSecretsError("请先配置 GitHub Token")
      setAlertsError("请先配置 GitHub Token")
      setLoading(false)
      return
    }
    setLoading(true)
    setCollabError(null)
    setHookError(null)
    setVariablesError(null)
    setSecretsError(null)
    setAlertsError(null)

    const [flagsRes, collabRes, hookRes, varsRes, secsRes, alertRes] = await Promise.allSettled([
      getRepoFeatureFlags(fullName),
      canAdmin ? listRepoCollaborators(fullName) : Promise.reject(new Error("仅仓库管理员可查看协作者")),
      canAdmin ? listRepoWebhooks(fullName) : Promise.reject(new Error("仅仓库管理员可查看 Webhooks")),
      canAdmin ? listRepoActionsVariables(fullName) : Promise.reject(new Error("仅仓库管理员可管理 Actions 变量")),
      canAdmin ? listRepoActionsSecrets(fullName) : Promise.reject(new Error("仅仓库管理员可管理 Actions 密钥")),
      listRepoDependabotAlerts(fullName),
    ])

    if (!aliveRef.current || seq !== loadSeqRef.current) return
    if (flagsRes.status === "fulfilled") setFlags(flagsRes.value)
    if (collabRes.status === "fulfilled") setCollaborators(collabRes.value)
    else setCollabError(String(collabRes.reason?.message || collabRes.reason))

    if (hookRes.status === "fulfilled") setWebhooks(hookRes.value)
    else setHookError(String(hookRes.reason?.message || hookRes.reason))

    if (varsRes.status === "fulfilled") setVariables(varsRes.value)
    else setVariablesError(`变量读取失败：${varsRes.reason?.message || varsRes.reason}`)
    if (secsRes.status === "fulfilled") setSecrets(secsRes.value)
    else setSecretsError(`密钥列表读取失败：${secsRes.reason?.message || secsRes.reason}`)

    if (alertRes.status === "fulfilled") setAlerts(alertRes.value)
    else setAlertsError(String(alertRes.reason?.message || alertRes.reason))

    setLoading(false)
  }

  useEffect(() => {
    aliveRef.current = true
    void loadAll()
    return () => { aliveRef.current = false }
  }, [fullName])

  async function handleToggleFlag(key: keyof GitHubRepoFeatureFlags, nextVal: boolean) {
    if (!flags || !effectiveCanAdmin) return
    const prevVal = flags[key]
    setFlags((cur) => (cur ? { ...cur, [key]: nextVal } : cur))
    try {
      const updated = await updateRepoFeatureFlags(fullName, { [key]: nextVal })
      if (aliveRef.current) {
        setFlags((cur) => (cur ? { ...cur, [key]: updated[key] } : updated))
        showToast("已保存仓库设置", "success")
      }
    } catch (e: any) {
      if (aliveRef.current) {
        setFlags((cur) => (cur ? { ...cur, [key]: prevVal } : cur))
        showToast("保存失败：" + String(e?.message || e), "error")
      }
    }
  }

  async function handleSubmitCollab(login: string, perm: "pull" | "push" | "admin") {
    if (savingSheet || !login) return
    setSavingSheet(true)
    setSheetError(null)
    try {
      await addRepoCollaborator(fullName, login, perm)
      if (!aliveRef.current) return
      setSheetState(null)
      showToast(`已向 @${login} 发送协作者邀请`, "success")
      void loadAll()
    } catch (e: any) {
      if (aliveRef.current) setSheetError("添加失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSavingSheet(false)
    }
  }

  async function handleRemoveCollab(login: string) {
    const ok = await Dialog.confirm({
      title: `移除协作者 @${login}？`,
      message: "移除后对方将失去该仓库的协作访问权限。",
      confirmLabel: "移除",
    })
    if (ok !== true) return
    setBusyMessage(`正在移除 @${login}…`)
    try {
      await removeRepoCollaborator(fullName, login)
      if (!aliveRef.current) return
      setCollaborators((prev) => prev.filter((c) => c.login !== login))
      showToast(`已移除 @${login}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("移除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleSubmitHook(url: string, eventsText: string, secret: string) {
    if (savingSheet || !url) return
    setSavingSheet(true)
    setSheetError(null)
    try {
      const evs = eventsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
      const created = await createRepoWebhook(fullName, {
        url,
        events: evs.length > 0 ? evs : ["push"],
        secret: secret || undefined,
      })
      if (!aliveRef.current) return
      setSheetState(null)
      setWebhooks((prev) => [created, ...prev])
      showToast("已创建 Webhook", "success")
    } catch (e: any) {
      if (aliveRef.current) setSheetError("创建失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSavingSheet(false)
    }
  }

  async function handleDeleteHook(hook: GitHubWebhook) {
    const ok = await Dialog.confirm({
      title: "删除 Webhook？",
      message: hook.url,
      confirmLabel: "删除",
    })
    if (ok !== true) return
    setBusyMessage("正在删除 Webhook…")
    try {
      await deleteRepoWebhook(fullName, hook.id)
      if (!aliveRef.current) return
      setWebhooks((prev) => prev.filter((h) => h.id !== hook.id))
      showToast("已删除 Webhook", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleSubmitVariable(name: string, value: string, isUpdate: boolean) {
    if (savingSheet || !name) return
    setSavingSheet(true)
    setSheetError(null)
    try {
      await upsertRepoActionsVariable(fullName, name, value, isUpdate)
      if (!aliveRef.current) return
      setSheetState(null)
      showToast(isUpdate ? `已更新变量 ${name.toUpperCase()}` : `已新建变量 ${name.toUpperCase()}`, "success")
      void loadAll()
    } catch (e: any) {
      if (aliveRef.current) setSheetError("保存失败：" + String(e?.message || e))
    } finally {
      if (aliveRef.current) setSavingSheet(false)
    }
  }

  async function handleDeleteVariable(name: string) {
    const ok = await Dialog.confirm({
      title: `删除变量 ${name}？`,
      message: "删除后依赖该变量的 Actions 工作流可能受影响。",
      confirmLabel: "删除变量",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除 ${name}…`)
    try {
      await deleteRepoActionsVariable(fullName, name)
      if (!aliveRef.current) return
      setVariables((prev) => prev.filter((v) => v.name !== name))
      showToast(`已删除变量 ${name}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteSecret(name: string) {
    const ok = await Dialog.confirm({
      title: `删除密钥 ${name}？`,
      message: "删除后无法恢复，需重新在 GitHub 设置中写入。",
      confirmLabel: "删除密钥",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除 ${name}…`)
    try {
      await deleteRepoActionsSecret(fullName, name)
      if (!aliveRef.current) return
      setSecrets((prev) => prev.filter((s) => s.name !== name))
      showToast(`已删除密钥 ${name}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle="高级设置与安全"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => loadAll()}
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
        isPresented: sheetState !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !savingSheet) {
            setSheetState(null)
            setSheetError(null)
          }
        },
        content: sheetState?.kind === "collab" ? (
          <InviteCollaboratorSheet
            key={`collab-${sheetState.sessionId}`}
            busy={savingSheet}
            error={sheetError}
            onCancel={() => { setSheetState(null); setSheetError(null) }}
            onConfirm={(login, perm) => void handleSubmitCollab(login, perm)}
          />
        ) : sheetState?.kind === "hook" ? (
          <CreateWebhookSheet
            key={`hook-${sheetState.sessionId}`}
            busy={savingSheet}
            error={sheetError}
            onCancel={() => { setSheetState(null); setSheetError(null) }}
            onConfirm={(url, eventsText, secret) => void handleSubmitHook(url, eventsText, secret)}
          />
        ) : sheetState?.kind === "variable" ? (
          <UpsertVariableSheet
            key={`var-${sheetState.sessionId}`}
            initialName={sheetState.name}
            initialValue={sheetState.value}
            isUpdate={sheetState.isUpdate}
            busy={savingSheet}
            error={sheetError}
            onCancel={() => { setSheetState(null); setSheetError(null) }}
            onConfirm={(name, value) => void handleSubmitVariable(name, value, sheetState.isUpdate)}
          />
        ) : <Text />,
      }}
    >
      <Section>
        <FilledSegmentedControl
          value={tab}
          options={[
            { value: "general" as const, title: "功能" },
            { value: "access" as const, title: "协作/Hook" },
            { value: "actions" as const, title: "变量/密钥" },
            { value: "security" as const, title: `安全${alerts.length > 0 ? `(${alerts.length})` : ""}` },
          ]}
          onChanged={setTab}
        />
      </Section>

      {loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载仓库高级配置…</Text>
          </HStack>
        </Section>
      ) : tab === "general" ? (
        flags ? (
          <>
            <Section header={<Text>仓库功能模块{effectiveCanAdmin ? "" : isArchived ? "（已归档仓库只读）" : "（仅管理员可修改）"}</Text>}>
              <Toggle
                title="Issues"
                value={flags.hasIssues}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("hasIssues", v)}
              />
              <Toggle
                title="Discussions 讨论区"
                value={flags.hasDiscussions}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("hasDiscussions", v)}
              />
              <Toggle
                title="Wiki"
                value={flags.hasWiki}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("hasWiki", v)}
              />
              <Toggle
                title="Projects 项目看板"
                value={flags.hasProjects}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("hasProjects", v)}
              />
            </Section>
            <Section header={<Text>Pull Request 合并策略</Text>}>
              <Toggle
                title="允许 Merge Commit"
                value={flags.allowMergeCommit}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("allowMergeCommit", v)}
              />
              <Toggle
                title="允许 Squash Merge"
                value={flags.allowSquashMerge}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("allowSquashMerge", v)}
              />
              <Toggle
                title="允许 Rebase Merge"
                value={flags.allowRebaseMerge}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("allowRebaseMerge", v)}
              />
              <Toggle
                title="PR 合并后自动删除源分支"
                value={flags.deleteBranchOnMerge}
                disabled={!effectiveCanAdmin}
                onChanged={(v) => void handleToggleFlag("deleteBranchOnMerge", v)}
              />
            </Section>
          </>
        ) : (
          <Section><Text foregroundStyle={COLOR_SECONDARY_LABEL}>未能读取功能开关</Text></Section>
        )
      ) : tab === "access" ? (
        <>
          <Section
            header={
              <HStack alignment="center">
                <Text>协作者（{collaborators.length}）</Text>
                <Spacer />
                {effectiveCanAdmin ? (
                  <Button
                    title="邀请"
                    action={() => {
                      setSheetError(null)
                      setSheetState({ kind: "collab", sessionId: ++sheetSeqRef.current })
                    }}
                  />
                ) : null}
              </HStack>
            }
          >
            {collabError ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {collabError}
              </Text>
            ) : collaborators.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无其他协作者</Text>
            ) : (
              collaborators.map((c) => {
                const isRepoOwner = c.login.toLowerCase() === (fullName.split("/")[0] || "").toLowerCase()
                return (
                <HStack
                  key={c.login}
                  alignment="center"
                  spacing={10}
                  trailingSwipeActions={
                    effectiveCanAdmin && !isRepoOwner
                      ? {
                          allowsFullSwipe: false,
                          actions: [
                            <Button
                              title="移除"
                              tint={SWIPE.destructive}
                              action={() => void handleRemoveCollab(c.login)}
                            />,
                          ],
                        }
                      : undefined
                  }
                >
                  <AvatarView url={c.avatarUrl} size={24} />
                  <Text font={14} foregroundStyle={COLOR_LABEL}>{c.login}</Text>
                  <Spacer />
                  <ZStack alignment="center" background={<Capsule fill={SOFT_BG.blue} />} fixedSize>
                    <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_ACCENT} padding={{ horizontal: 6, vertical: 2 }}>
                      {c.roleName}
                    </Text>
                  </ZStack>
                </HStack>
                )
              })
            )}
          </Section>

          <Section
            header={
              <HStack alignment="center">
                <Text>Webhooks（{webhooks.length}）</Text>
                <Spacer />
                {effectiveCanAdmin ? (
                  <Button
                    title="新增"
                    action={() => {
                      setSheetError(null)
                      setSheetState({ kind: "hook", sessionId: ++sheetSeqRef.current })
                    }}
                  />
                ) : null}
              </HStack>
            }
          >
            {hookError ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {hookError}
              </Text>
            ) : webhooks.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂未配置 Webhook</Text>
            ) : (
              webhooks.map((h) => (
                <VStack
                  key={h.id}
                  alignment="leading"
                  spacing={3}
                  padding={{ vertical: 2 }}
                  trailingSwipeActions={
                    effectiveCanAdmin
                      ? {
                          allowsFullSwipe: false,
                          actions: [
                            <Button
                              title="删除"
                              tint={SWIPE.destructive}
                              action={() => void handleDeleteHook(h)}
                            />,
                          ],
                        }
                      : undefined
                  }
                >
                  <HStack alignment="center" spacing={6}>
                    <Image
                      systemName={h.active ? "checkmark.circle.fill" : "pause.circle.fill"}
                      font={12}
                      foregroundStyle={h.active ? COLOR_GREEN : COLOR_SECONDARY_LABEL}
                    />
                    <Text font={13} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                      {h.url}
                    </Text>
                  </HStack>
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                    事件：{h.events.join(", ")}{h.lastStatus ? ` · 最近状态：${h.lastStatus}` : ""}
                  </Text>
                </VStack>
              ))
            )}
          </Section>
        </>
      ) : tab === "actions" ? (
        <>
          <Section
            header={
              <HStack alignment="center">
                <Text>Actions 变量（{variablesError ? "—" : variables.length}）</Text>
                <Spacer />
                {effectiveCanAdmin ? (
                  <Button
                    title="新建"
                    action={() => {
                      setSheetError(null)
                      setSheetState({
                        kind: "variable",
                        sessionId: ++sheetSeqRef.current,
                        name: "",
                        value: "",
                        isUpdate: false,
                      })
                    }}
                  />
                ) : null}
              </HStack>
            }
          >
            {variablesError ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {variablesError}
              </Text>
            ) : variables.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无 Actions 明文变量</Text>
            ) : (
              variables.map((v) => (
                <Button
                  key={v.name}
                  buttonStyle="plain"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => {
                    if (!effectiveCanAdmin) return
                    setSheetError(null)
                    setSheetState({
                      kind: "variable",
                      sessionId: ++sheetSeqRef.current,
                      name: v.name,
                      value: v.value,
                      isUpdate: true,
                    })
                  }}
                  trailingSwipeActions={
                    effectiveCanAdmin
                      ? {
                          allowsFullSwipe: false,
                          actions: [
                            <Button
                              title="删除"
                              tint={SWIPE.destructive}
                              action={() => void handleDeleteVariable(v.name)}
                            />,
                          ],
                        }
                      : undefined
                  }
                >
                  <VStack alignment="leading" spacing={2} padding={{ vertical: 2 }}>
                    <HStack alignment="center">
                      <Text font={14} fontDesign="monospaced" fontWeight="medium" foregroundStyle={COLOR_LABEL}>
                        {v.name}
                      </Text>
                      <Spacer />
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {v.updatedAt ? relativeTime(v.updatedAt) : ""}
                      </Text>
                    </HStack>
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={2}>
                      {v.value || "(空值)"}
                    </Text>
                  </VStack>
                </Button>
              ))
            )}
          </Section>

          <Section
            header={<Text>Actions 密钥（Secrets，{secretsError ? "—" : secrets.length}）</Text>}
            footer={
              <Text font="caption2">
                GitHub 密钥采用公钥密封加密存储，仅展示名称与更新时间；新建或轮换密钥值可直达 GitHub 网页版操作。
              </Text>
            }
          >
            {secretsError ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {secretsError}
              </Text>
            ) : secrets.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无 Actions Secrets</Text>
            ) : (
              secrets.map((s) => (
                <HStack
                  key={s.name}
                  alignment="center"
                  spacing={8}
                  trailingSwipeActions={
                    effectiveCanAdmin
                      ? {
                          allowsFullSwipe: false,
                          actions: [
                            <Button
                              title="删除"
                              tint={SWIPE.destructive}
                              action={() => void handleDeleteSecret(s.name)}
                            />,
                          ],
                        }
                      : undefined
                  }
                >
                  <Image systemName="key.fill" font={13} foregroundStyle={COLOR_PURPLE} />
                  <Text font={14} fontDesign="monospaced" foregroundStyle={COLOR_LABEL}>
                    {s.name}
                  </Text>
                  <Spacer />
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    {s.updatedAt ? relativeTime(s.updatedAt) : ""}
                  </Text>
                </HStack>
              ))
            )}
            {effectiveCanAdmin ? (
              <Button
                title="在 GitHub 网页管理 Secrets"
                systemImage="safari"
                action={() => {
                  const url = `https://github.com/${fullName}/settings/secrets/actions`
                  if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                    void Safari.openURL(url)
                  }
                }}
              />
            ) : null}
          </Section>
        </>
      ) : (
        <Section header={<Text>Dependabot 开放安全告警（{alerts.length}）</Text>}>
          {alertsError ? (
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              未启用 Dependabot 告警或当前 Token 缺少 security_events 权限（{alertsError}）
            </Text>
          ) : alerts.length === 0 ? (
            <HStack alignment="center" spacing={8}>
              <Image systemName="checkmark.shield.fill" font={16} foregroundStyle={COLOR_GREEN} />
              <Text foregroundStyle={COLOR_LABEL}>当前无未处理的 Dependabot 漏洞告警</Text>
            </HStack>
          ) : (
            alerts.map((a) => {
              const sev = severityStyle(a.severity)
              return (
                <Button
                  key={a.number}
                  buttonStyle="plain"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => {
                    if (a.htmlUrl && typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                      void Safari.openURL(a.htmlUrl)
                    }
                  }}
                >
                  <VStack alignment="leading" spacing={4} padding={{ vertical: 2 }}>
                    <HStack alignment="center" spacing={6}>
                      <ZStack alignment="center" background={<Capsule fill={sev.bg} />} fixedSize>
                        <Text font={10} fontWeight="semibold" foregroundStyle={sev.fg} padding={{ horizontal: 6, vertical: 2 }}>
                          {sev.label}
                        </Text>
                      </ZStack>
                      <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {a.packageName}
                      </Text>
                      {a.ecosystem ? (
                        <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                          ({a.ecosystem})
                        </Text>
                      ) : null}
                      <Spacer />
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>#{a.number}</Text>
                    </HStack>
                    {a.summary ? (
                      <Text font="caption" foregroundStyle={COLOR_LABEL} lineLimit={2}>
                        {a.summary}
                      </Text>
                    ) : null}
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {a.patchedVersion ? `修复版本：${a.patchedVersion} · ` : ""}
                      {a.createdAt ? relativeTime(a.createdAt) : ""}
                    </Text>
                  </VStack>
                </Button>
              )
            })
          )}
        </Section>
      )}
    </List>
  )
}

export default RepoAdvancedSettingsPage
