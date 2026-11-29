/**
 * pages/RemoteBranchesPage.tsx - 远端分支管理与对比入口（v2.0）
 *
 * 支持查看全部分支及保护状态、基于任意分支创建新分支、切换默认分支、删除非默认分支，
 * 并可一键跳转 ComparePage 对比任意两分支差异。
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  NavigationLink,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import {
  createRepoBranch,
  deleteRepoBranch,
  listRepoBranchDetails,
  updateRepoSettings,
} from "../api/githubApi"
import type { GitHubBranch } from "../types/github"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormSheet } from "../components/FormSheet"
import { FormRow } from "../components/FormRow"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { ComparePage } from "./ComparePage"
import { shortOid } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const PILL_BG = {
  blue: { light: "rgba(0, 122, 255, 0.12)", dark: "rgba(10, 132, 255, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
} as const

function BranchTag({ text, fgColor, bgColor }: { text: string; fgColor: string; bgColor: { light: string; dark: string } }) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      <Text font={10} fontWeight="semibold" foregroundStyle={fgColor as any} padding={{ horizontal: 7, vertical: 2 }}>
        {text}
      </Text>
    </ZStack>
  )
}

export function RemoteBranchesPage({
  fullName,
  defaultBranch: initialDefault,
  canWrite = true,
  onChanged,
}: {
  fullName: string
  defaultBranch: string
  canWrite?: boolean
  onChanged?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [branches, setBranches] = useState<GitHubBranch[]>([])
  const [defaultBranch, setDefaultBranch] = useState(initialDefault)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [newBranchName, setNewBranchName] = useState("")
  const [baseBranch, setBaseBranch] = useState(initialDefault)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => { aliveRef.current = false }
  }, [fullName])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const list = await listRepoBranchDetails(fullName)
      if (!aliveRef.current) return
      setBranches(list)
      if (list.length > 0 && !list.some((b) => b.name === baseBranch)) {
        setBaseBranch(list.find((b) => b.name === defaultBranch)?.name || list[0].name)
      }
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  async function handleCreateBranch() {
    const clean = newBranchName.trim()
    const base = branches.find((b) => b.name === baseBranch) || branches[0]
    if (!clean || !base) return
    setCreateBusy(true)
    setCreateError(null)
    try {
      await createRepoBranch(fullName, clean, base.sha)
      if (!aliveRef.current) return
      setShowCreate(false)
      setNewBranchName("")
      showToast(`已创建分支 ${clean}`, "success")
      await load()
      onChanged?.()
    } catch (e: any) {
      if (aliveRef.current) setCreateError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreateBusy(false)
    }
  }

  async function handleSetDefault(name: string) {
    setBusyMessage(`正在将默认分支切换为 ${name}…`)
    try {
      await updateRepoSettings(fullName, { default_branch: name })
      if (!aliveRef.current) return
      setDefaultBranch(name)
      showToast(`默认分支已设为 ${name}`, "success")
      onChanged?.()
    } catch (e: any) {
      if (aliveRef.current) showToast("切换默认分支失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteBranch(b: GitHubBranch) {
    const ok = await Dialog.confirm({
      title: `删除远端分支「${b.name}」？`,
      message: "将直接从 GitHub 删除该分支引用。",
      confirmLabel: "删除分支",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除分支 ${b.name}…`)
    try {
      await deleteRepoBranch(fullName, b.name)
      if (!aliveRef.current) return
      showToast(`已删除分支 ${b.name}`, "success")
      await load()
      onChanged?.()
    } catch (e: any) {
      if (aliveRef.current) showToast("删除分支失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const branchNames = branches.map((b) => b.name)
  const compareHead = branchNames.find((n) => n !== defaultBranch) || defaultBranch

  return (
    <List
      navigationTitle="分支与对比"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={load}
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
        onChanged: (presented: boolean) => { if (!presented && !createBusy) setShowCreate(false) },
        content: (
          <FormSheet
            navigationTitle="新建远端分支"
            confirmTitle={createBusy ? "创建中…" : "创建"}
            confirmDisabled={createBusy || !newBranchName.trim()}
            error={createError}
            onCancel={() => setShowCreate(false)}
            onConfirm={handleCreateBranch}
          >
            <Section>
              <FormRow label="新分支名" value={newBranchName} onChanged={setNewBranchName} prompt="例如 feat/new-ui" />
              {branches.length > 0 ? (
                <Picker title="基于分支" value={baseBranch} onChanged={setBaseBranch}>
                  {branches.map((b) => <Text key={b.name} tag={b.name}>{b.name}</Text>)}
                </Picker>
              ) : null}
            </Section>
          </FormSheet>
        ),
      }}
      toolbar={{
        topBarTrailing: canWrite ? (
          <Button
            title="新建分支"
            systemImage="plus"
            disabled={branches.length === 0}
            action={() => { setCreateError(null); setShowCreate(true) }}
          />
        ) : undefined,
      }}
    >
      {branchNames.length >= 2 ? (
        <Section header={<Text>分支差异对比</Text>}>
          <NavigationLink
            destination={
              <ComparePage
                fullName={fullName}
                branches={branchNames}
                initialBase={defaultBranch}
                initialHead={compareHead}
              />
            }
          >
            <HStack alignment="center" spacing={10}>
              <Image systemName="arrow.left.arrow.right" font={15} foregroundStyle={COLOR_ACCENT} />
              <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL}>对比任意两个分支的提交与代码差异</Text>
            </HStack>
          </NavigationLink>
        </Section>
      ) : null}

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section header={<Text>远端分支（{branches.length}）</Text>}>
        {loading ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载分支…</Text>
          </HStack>
        ) : branches.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无分支</Text>
        ) : (
          branches.map((b) => {
            const isDefault = b.name === defaultBranch
            return (
              <HStack
                key={b.name}
                alignment="center"
                spacing={8}
                padding={{ vertical: 2 }}
                trailingSwipeActions={
                  canWrite && !isDefault
                    ? {
                        allowsFullSwipe: false,
                        actions: [
                          <Button
                            title="设为默认"
                            tint="systemBlue"
                            action={() => void handleSetDefault(b.name)}
                          />,
                          <Button
                            title="删除"
                            tint="systemRed"
                            disabled={b.protected}
                            action={() => void handleDeleteBranch(b)}
                          />,
                        ],
                      }
                    : undefined
                }
              >
                <Image systemName="arrow.triangle.branch" font={14} foregroundStyle={isDefault ? COLOR_ACCENT : COLOR_SECONDARY_LABEL} />
                <VStack alignment="leading" spacing={2}>
                  <Text font={15} fontWeight={isDefault ? "semibold" : "regular"} foregroundStyle={COLOR_LABEL}>
                    {b.name}
                  </Text>
                  <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    {shortOid(b.sha)}
                  </Text>
                </VStack>
                <Spacer />
                {isDefault ? <BranchTag text="默认" fgColor={COLOR_ACCENT} bgColor={PILL_BG.blue} /> : null}
                {b.protected ? <BranchTag text="受保护" fgColor={COLOR_ORANGE} bgColor={PILL_BG.orange} /> : null}
              </HStack>
            )
          })
        )}
      </Section>
    </List>
  )
}
