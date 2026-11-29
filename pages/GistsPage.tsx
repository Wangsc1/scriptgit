/**
 * pages/GistsPage.tsx - GitHub Gist 管理列表页（底部独立 Tab）
 *
 * 支持查看本人公开与私密 Gist、原生液态玻璃分段筛选、关键词搜索、分页加载、
 * 新建 Gist、复制链接及左滑删除。
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Navigation,
  NavigationLink,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  Toolbar,
  ToolbarItem,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { createGist, deleteGist, listMyGists } from "../api/githubApi"
import type { GitHubGist } from "../types/github"
import { hasToken } from "../services/authStore"
import { readCachedGists, writeCachedGists } from "../services/remoteStore"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormSheet } from "../components/FormSheet"
import { FormRow } from "../components/FormRow"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GistDetailPage } from "./GistDetailPage"
import { relativeTime } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_PURPLE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

type GistFilter = "all" | "public" | "secret"

const GIST_BG = {
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  purple: { light: "rgba(175, 82, 222, 0.12)", dark: "rgba(191, 90, 242, 0.22)" },
  blue: { light: "rgba(0, 122, 255, 0.11)", dark: "rgba(10, 132, 255, 0.20)" },
} as const

function GistPill({ text, fgColor, bgColor }: { text: string; fgColor: string; bgColor: { light: string; dark: string } }) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      <Text font={10} fontWeight="semibold" foregroundStyle={fgColor as any} padding={{ horizontal: 7, vertical: 2 }}>
        {text}
      </Text>
    </ZStack>
  )
}

export function GistsPage() {
  const dismiss = Navigation.useDismiss()
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [gists, setGists] = useState<GitHubGist[]>(() => readCachedGists())
  const [filter, setFilter] = useState<GistFilter>("all")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  // 新建 Gist 表单
  const [showCreate, setShowCreate] = useState(false)
  const [newDesc, setNewDesc] = useState("")
  const [newFilename, setNewFilename] = useState("snippet.txt")
  const [newContent, setNewContent] = useState("")
  const [newPublic, setNewPublic] = useState(false)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [pendingDelete, setPendingDelete] = useState<GitHubGist | null>(null)

  const aliveRef = useRef(true)
  const reqRef = useRef(0)
  const initialFetchedRef = useRef(false)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [])

  async function fetchPage(nextPage: number, reset: boolean, silent = false) {
    if (!hasToken()) {
      setGists([])
      setHasMore(false)
      setError(null)
      return
    }
    const seq = ++reqRef.current
    if (reset) {
      if (!silent) setLoading(true)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const res = await listMyGists(nextPage, 30)
      if (!aliveRef.current || seq !== reqRef.current) return
      setPage(nextPage)
      setHasMore(res.hasMore)
      setGists((prev) => {
        const next = reset
          ? res.gists
          : prev.concat(res.gists.filter((g) => !prev.some((p) => p.id === g.id)))
        if (reset) {
          try { writeCachedGists(next) } catch { /* 忽略 */ }
        }
        return next
      })
    } catch (e: any) {
      if (aliveRef.current && seq === reqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  function handleAppear() {
    if (!initialFetchedRef.current) {
      initialFetchedRef.current = true
      void fetchPage(1, true, gists.length > 0)
    }
  }

  const visibleGists = useMemo(() => {
    const q = query.trim().toLowerCase()
    return gists.filter((g) => {
      if (filter === "public" && !g.public) return false
      if (filter === "secret" && g.public) return false
      if (!q) return true
      return (
        g.description.toLowerCase().includes(q) ||
        g.files.some((f) => f.filename.toLowerCase().includes(q))
      )
    })
  }, [gists, filter, query])

  async function handleCreateGist() {
    const filename = newFilename.trim()
    if (!filename) {
      setCreateError("请输入文件名")
      return
    }
    if (!newContent) {
      setCreateError("文件内容不能为空")
      return
    }
    setCreateBusy(true)
    setCreateError(null)
    try {
      const created = await createGist({
        description: newDesc.trim(),
        public: newPublic,
        files: { [filename]: { content: newContent } },
      })
      if (!aliveRef.current) return
      const next = [created, ...gists.filter((g) => g.id !== created.id)]
      setGists(next)
      writeCachedGists(next)
      setShowCreate(false)
      setNewDesc("")
      setNewFilename("snippet.txt")
      setNewContent("")
      showToast("Gist 已创建", "success")
    } catch (e: any) {
      if (aliveRef.current) setCreateError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setCreateBusy(false)
    }
  }

  async function confirmDelete() {
    const target = pendingDelete
    setPendingDelete(null)
    if (!target) return
    setBusyMessage("正在删除 Gist…")
    try {
      await deleteGist(target.id)
      if (!aliveRef.current) return
      const next = gists.filter((g) => g.id !== target.id)
      setGists(next)
      writeCachedGists(next)
      showToast("已删除 Gist", "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  const configured = hasToken()

  return (
    <List
      navigationTitle="Gist"
      navigationBarTitleDisplayMode="large"
      onAppear={handleAppear}
      refreshable={() => fetchPage(1, true, false)}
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
            navigationTitle="新建 Gist"
            confirmTitle={createBusy ? "创建中…" : "创建"}
            confirmDisabled={createBusy || !newFilename.trim() || !newContent}
            error={createError}
            onCancel={() => setShowCreate(false)}
            onConfirm={handleCreateGist}
          >
            <Section>
              <FormRow label="文件名" value={newFilename} onChanged={setNewFilename} prompt="例如 notes.md" />
              <FormRow label="描述" value={newDesc} onChanged={setNewDesc} prompt="可选描述" />
              <Toggle title="公开 Gist" value={newPublic} onChanged={setNewPublic} />
            </Section>
            <Section header={<Text>文件内容</Text>}>
              <TextField
                title="粘贴或输入代码/文本内容"
                value={newContent}
                onChanged={setNewContent}
                axis="vertical"
                lineLimit={{ min: 6, max: 16 }}
              />
            </Section>
          </FormSheet>
        ),
      }}
      alert={{
        title: "永久删除 Gist？",
        message: (
          <Text>
            {pendingDelete
              ? `将永久删除「${pendingDelete.files[0]?.filename || pendingDelete.description || pendingDelete.id}」，不可恢复。`
              : ""}
          </Text>
        ),
        isPresented: pendingDelete !== null,
        onChanged: (presented: boolean) => { if (!presented) setPendingDelete(null) },
        actions: (
          <>
            <Button title="取消" role="cancel" action={() => setPendingDelete(null)} />
            <Button title="删除" role="destructive" action={() => void confirmDelete()} />
          </>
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
            {configured ? (
              <Button
                action={() => { setCreateError(null); setShowCreate(true) }}
              >
                <Image systemName="plus" fontWeight="semibold" foregroundStyle={COLOR_ACCENT} />
              </Button>
            ) : (
              <Text />
            )}
          </ToolbarItem>
        </Toolbar>
      }
    >
      {!configured ? (
        <Section>
          <VStack alignment="center" spacing={10} padding={{ vertical: 24, horizontal: 12 }} frame={{ maxWidth: Infinity }}>
            <ZStack
              alignment="center"
              frame={{ width: 52, height: 52 }}
              background={<RoundedRectangle cornerRadius={14} fill={GIST_BG.blue} />}
            >
              <Image systemName="doc.plaintext.fill" font={22} foregroundStyle={COLOR_ACCENT} />
            </ZStack>
            <Text font="headline" fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
              需要配置 GitHub Token
            </Text>
            <Text font="subheadline" foregroundStyle={COLOR_SECONDARY_LABEL} multilineTextAlignment="center">
              在底部「设置」页配置带 gist 权限的 Token 后，即可查看、新建、编辑和删除你的公开与私密 Gist。
            </Text>
          </VStack>
        </Section>
      ) : (
        <>
          {gists.length > 0 ? (
            <Section>
              <FilledSegmentedControl
                value={filter}
                options={[
                  { value: "all" as GistFilter, title: "全部" },
                  { value: "public" as GistFilter, title: "公开" },
                  { value: "secret" as GistFilter, title: "私密" },
                ]}
                onChanged={setFilter}
              />
            </Section>
          ) : null}

          {error ? (
            <Section>
              <Text font="caption" foregroundStyle={COLOR_ORANGE}>
                同步 Gist 失败：{error}（请确认 Token 包含 gist 权限）
              </Text>
            </Section>
          ) : null}

          <Section
            header={
              <HStack alignment="center">
                <Text>Gist（{visibleGists.length}）</Text>
                <Spacer />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {loading ? "加载中…" : "下拉刷新"}
                </Text>
              </HStack>
            }
            footer={
              hasMore ? (
                <HStack frame={{ maxWidth: Infinity }}>
                  <Spacer />
                  <Button
                    title={loadingMore ? "加载中…" : "加载更多 Gist"}
                    disabled={loadingMore}
                    action={() => void fetchPage(page + 1, false)}
                  />
                  <Spacer />
                </HStack>
              ) : undefined
            }
          >
            {gists.length > 0 ? (
              <HStack alignment="center" spacing={8}>
                <Image systemName="magnifyingglass" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                <TextField title="搜索文件名或描述" value={query} onChanged={setQuery} />
                {query ? (
                  <Button buttonStyle="plain" action={() => setQuery("")}>
                    <Image systemName="xmark.circle.fill" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                  </Button>
                ) : null}
              </HStack>
            ) : null}

            {loading && gists.length === 0 ? (
              <HStack spacing={8}>
                <ProgressView />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 Gist…</Text>
              </HStack>
            ) : visibleGists.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无 Gist，点击右上角 + 新建</Text>
            ) : (
              visibleGists.map((gist) => {
                const primaryName = gist.files[0]?.filename || gist.description || gist.id.slice(0, 8)
                const subParts: string[] = []
                subParts.push(`${gist.files.length} 个文件`)
                if (gist.files[0]?.language) subParts.push(gist.files[0].language)
                if (gist.updatedAt) subParts.push(relativeTime(gist.updatedAt))
                return (
                  <HStack
                    key={gist.id}
                    alignment="center"
                    trailingSwipeActions={{
                      allowsFullSwipe: false,
                      actions: [
                        <Button
                          title="复制链接"
                          tint="systemBlue"
                          action={async () => {
                            await Pasteboard.setString(gist.htmlUrl)
                            showToast("已复制 Gist 链接", "success")
                          }}
                        />,
                        <Button
                          title="删除"
                          tint="systemRed"
                          action={() => setPendingDelete(gist)}
                        />,
                      ],
                    }}
                  >
                    <NavigationLink
                      destination={
                        <GistDetailPage
                          gistId={gist.id}
                          initialGist={gist}
                          onUpdated={(updated) => {
                            setGists((prev) => prev.map((g) => (g.id === updated.id ? updated : g)))
                          }}
                          onDeleted={(deletedId) => {
                            setGists((prev) => prev.filter((g) => g.id !== deletedId))
                          }}
                        />
                      }
                    >
                      <HStack alignment="center" spacing={12} padding={{ vertical: 4 }}>
                        <ZStack
                          alignment="center"
                          frame={{ width: 34, height: 34 }}
                          background={<RoundedRectangle cornerRadius={9} fill={gist.public ? GIST_BG.green : GIST_BG.purple} />}
                          fixedSize
                        >
                          <Image
                            systemName={gist.public ? "doc.plaintext.fill" : "lock.doc.fill"}
                            font={15}
                            foregroundStyle={gist.public ? COLOR_GREEN : COLOR_PURPLE}
                          />
                        </ZStack>
                        <VStack alignment="leading" spacing={3}>
                          <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                            {primaryName}
                          </Text>
                          {gist.description && gist.description !== primaryName ? (
                            <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                              {gist.description}
                            </Text>
                          ) : null}
                          <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                            {subParts.join(" · ")}
                          </Text>
                        </VStack>
                        <Spacer minLength={4} />
                        <GistPill
                          text={gist.public ? "公开" : "私密"}
                          fgColor={gist.public ? COLOR_GREEN : COLOR_PURPLE}
                          bgColor={gist.public ? GIST_BG.green : GIST_BG.purple}
                        />
                      </HStack>
                    </NavigationLink>
                  </HStack>
                )
              })
            )}
          </Section>
        </>
      )}
    </List>
  )
}
