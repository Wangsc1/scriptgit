/**
 * pages/GistRevisionsPage.tsx - Gist 修订历史与逐版 Diff 查看页（对应 gist.github.com 的 Revisions 标签页）
 *
 * - 分页展示每次修订的版本号、修改者、时间与 +additions / -deletions 统计
 * - 点入任意版本加载该版本完整快照，与上一版本自动计算逐文件高亮 Diff（DiffViewer）
 * - 同时支持查看该历史版本每个文件的完整内容、一键复制源码或下载该历史版本 ZIP
 */

import {
  Button,
  HStack,
  Image,
  List,
  ProgressView,
  RoundedRectangle,
  ScrollView,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  getGistRevision,
  getGistZipDownloadUrl,
  listGistCommits,
} from "../api/githubApi"
import type { GitHubGist, GitHubGistFile, GitHubGistRevision } from "../types/github"
import { downloadAndPresentFile } from "../services/fileDownloader"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { DiffViewer } from "../components/DiffViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { formatBytes, relativeTime, shortOid } from "../utils/format"
import { SOFT_BG } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

interface RevisionFileChange {
  filename: string
  status: "added" | "modified" | "removed"
  diff: FileDiff
  file?: GitHubGistFile
}

function buildRevisionDiffs(current: GitHubGist, previous: GitHubGist | null): RevisionFileChange[] {
  const curMap = new Map<string, GitHubGistFile>()
  for (const f of current.files) curMap.set(f.filename, f)
  const prevMap = new Map<string, GitHubGistFile>()
  if (previous) {
    for (const f of previous.files) prevMap.set(f.filename, f)
  }
  const names = Array.from(new Set([...curMap.keys(), ...prevMap.keys()])).sort((a, b) =>
    a.localeCompare(b)
  )
  const out: RevisionFileChange[] = []
  for (const name of names) {
    const curFile = curMap.get(name)
    const prevFile = prevMap.get(name)
    const curText = curFile?.content ?? ""
    const prevText = prevFile?.content ?? ""
    if (previous && curFile && prevFile && curText === prevText) continue
    const status: RevisionFileChange["status"] = !prevFile
      ? "added"
      : !curFile
        ? "removed"
        : "modified"
    const diff = diffTextsToFileDiff(name, prevText, curText, false)
    out.push({ filename: name, status, diff, file: curFile })
  }
  return out
}

function GistRevisionDetailPage({
  gistId,
  revision,
  parentSha,
  ownerLogin,
}: {
  gistId: string
  revision: GitHubGistRevision
  parentSha: string | null
  ownerLogin?: string
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [snapshot, setSnapshot] = useState<GitHubGist | null>(null)
  const [parentSnapshot, setParentSnapshot] = useState<GitHubGist | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [activeFile, setActiveFile] = useState<GitHubGistFile | null>(null)
  const aliveRef = useRef(true)

  async function loadSnapshots() {
    setLoading(true)
    setError(null)
    try {
      const [cur, prev] = await Promise.all([
        getGistRevision(gistId, revision.version),
        parentSha ? getGistRevision(gistId, parentSha).catch(() => null) : Promise.resolve(null),
      ])
      if (!aliveRef.current) return
      setSnapshot(cur)
      setParentSnapshot(prev)
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadSnapshots()
    return () => {
      aliveRef.current = false
    }
  }, [gistId, revision.version, parentSha])

  const changes = useMemo(() => {
    if (!snapshot) return []
    return buildRevisionDiffs(snapshot, parentSnapshot)
  }, [snapshot, parentSnapshot])

  async function handleDownloadVersionZip() {
    if (busyMessage) return
    const owner = ownerLogin || snapshot?.owner?.login || revision.user.login
    const url = getGistZipDownloadUrl(gistId, owner, revision.version)
    const filename = `gist-${gistId.slice(0, 8)}-${shortOid(revision.version)}.zip`
    setBusyMessage(`正在下载 ${filename}…`)
    try {
      await downloadAndPresentFile(url, {
        filename,
        onProgress: (p) => {
          if (!aliveRef.current) return
          const pct = Math.round(p * 100)
          setBusyMessage(pct > 0 && pct < 100 ? `正在下载 ${filename} (${pct}%)…` : `正在下载 ${filename}…`)
        },
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("下载失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  return (
    <List
      navigationTitle={`修订 ${shortOid(revision.version)}`}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={loadSnapshots}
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
        isPresented: activeFile !== null,
        onChanged: (presented: boolean) => { if (!presented) setActiveFile(null) },
        content: activeFile ? (
          <VStack
            navigationTitle={activeFile.filename}
            navigationBarTitleDisplayMode="inline"
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            toolbar={{
              topBarLeading: <Button title="关闭" action={() => setActiveFile(null)} />,
              topBarTrailing: (
                <Button
                  title="复制源码"
                  action={async () => {
                    await Pasteboard.setString(activeFile.content || "")
                    showToast("已复制该版本文件内容", "success")
                  }}
                />
              ),
            }}
          >
            <ScrollView frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
              <Text
                font={12}
                fontDesign="monospaced"
                foregroundStyle={COLOR_LABEL}
                padding={{ all: 14 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                {activeFile.content || "(空文件或已被截断)"}
              </Text>
            </ScrollView>
          </VStack>
        ) : <></>,
      }}
      toolbar={{
        topBarTrailing: (
          <Button
            action={() => void handleDownloadVersionZip()}
            disabled={busyMessage !== null}
          >
            <Image systemName="arrow.down.circle" />
          </Button>
        ),
      }}
    >
      <Section>
        <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
          <AvatarView url={revision.user.avatarUrl} size={32} />
          <VStack alignment="leading" spacing={2}>
            <Text font={15} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
              {revision.user.login || "未知作者"}
            </Text>
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              修订于 {revision.committedAt ? relativeTime(revision.committedAt) : "未知时间"}
            </Text>
          </VStack>
          <Spacer />
          <VStack alignment="trailing" spacing={2}>
            <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {shortOid(revision.version)}
            </Text>
            <HStack spacing={6}>
              <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_GREEN}>
                +{revision.changeStatus.additions}
              </Text>
              <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_RED}>
                -{revision.changeStatus.deletions}
              </Text>
            </HStack>
          </VStack>
        </HStack>
      </Section>

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载版本快照失败：{error}</Text>
        </Section>
      ) : null}

      {loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载历史版本与对比改动…</Text>
          </HStack>
        </Section>
      ) : (
        <>
          <Section header={<Text>变更对比（{changes.length} 个文件）</Text>}>
            {changes.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该版本无文本内容变更（可能仅修改描述）</Text>
            ) : (
              changes.map((item) => {
                const statusLabel =
                  item.status === "added" ? "新增" : item.status === "removed" ? "删除" : "修改"
                const statusColor =
                  item.status === "added"
                    ? COLOR_GREEN
                    : item.status === "removed"
                      ? COLOR_RED
                      : COLOR_ORANGE
                return (
                  <VStack key={item.filename} alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                    <HStack alignment="center" spacing={6}>
                      <Text font={13} fontWeight="semibold" fontDesign="monospaced" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {item.filename}
                      </Text>
                      <Spacer />
                      <Text font={11} fontWeight="semibold" foregroundStyle={statusColor}>
                        {statusLabel}
                      </Text>
                    </HStack>
                    <DiffViewer diff={item.diff} />
                  </VStack>
                )
              })
            )}
          </Section>

          {snapshot && snapshot.files.length > 0 ? (
            <Section header={<Text>该版本文件快照（{snapshot.files.length}）</Text>}>
              {snapshot.files.map((file) => (
                <Button
                  key={file.filename}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => setActiveFile(file)}
                >
                  <HStack
                    alignment="center"
                    spacing={10}
                    padding={{ vertical: 2 }}
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    contentShape={{ kind: "interaction", shape: "rect" }}
                  >
                    <ZStack
                      alignment="center"
                      frame={{ width: 28, height: 28 }}
                      background={<RoundedRectangle cornerRadius={7} fill={SOFT_BG.blue} />}
                      fixedSize
                    >
                      <Image systemName="doc.text" font={13} foregroundStyle={COLOR_ACCENT} />
                    </ZStack>
                    <VStack alignment="leading" spacing={2}>
                      <Text font={14} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {file.filename}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {formatBytes(file.size)}{file.language ? ` · ${file.language}` : ""}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_TERTIARY_LABEL} />
                  </HStack>
                </Button>
              ))}
            </Section>
          ) : null}
        </>
      )}
    </List>
  )
}

export function GistRevisionsPage({
  gistId,
  gistTitle,
  ownerLogin,
}: {
  gistId: string
  gistTitle?: string
  ownerLogin?: string
}) {
  const [revisions, setRevisions] = useState<GitHubGistRevision[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null)
  const aliveRef = useRef(true)
  const reqRef = useRef(0)

  async function loadPage(targetPage: number, reset: boolean) {
    const seq = ++reqRef.current
    if (reset) {
      setLoading(true)
      setError(null)
    } else {
      setLoadingMore(true)
    }
    try {
      const res = await listGistCommits(gistId, targetPage, 30)
      if (!aliveRef.current || seq !== reqRef.current) return
      setPage(targetPage)
      setHasMore(res.hasMore)
      setRevisions((prev) => {
        if (reset) return res.revisions
        const seen = new Set(prev.map((r) => r.version))
        return prev.concat(res.revisions.filter((r) => !seen.has(r.version)))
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

  useEffect(() => {
    aliveRef.current = true
    void loadPage(1, true)
    return () => {
      aliveRef.current = false
      reqRef.current++
    }
  }, [gistId])

  const selectedRev = selectedIdx !== null ? revisions[selectedIdx] ?? null : null
  const parentRev = selectedIdx !== null ? revisions[selectedIdx + 1] ?? null : null

  return (
    <List
      navigationTitle={gistTitle ? `${gistTitle} · 修订历史` : "修订历史"}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => loadPage(1, true)}
      navigationDestination={{
        isPresented: selectedRev !== null,
        onChanged: (presented: boolean) => { if (!presented) setSelectedIdx(null) },
        content: selectedRev ? (
          <GistRevisionDetailPage
            key={`${gistId}:${selectedRev.version}`}
            gistId={gistId}
            revision={selectedRev}
            parentSha={parentRev?.version ?? null}
            ownerLogin={ownerLogin}
          />
        ) : <Text />,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : null}

      <Section
        header={<Text>修订版本（{revisions.length}{hasMore ? "+" : ""}）</Text>}
        footer={
          hasMore ? (
            <HStack frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <Button
                title={loadingMore ? "加载中…" : "加载更多修订"}
                disabled={loadingMore}
                action={() => void loadPage(page + 1, false)}
              />
              <Spacer />
            </HStack>
          ) : undefined
        }
      >
        {loading && revisions.length === 0 ? (
          <HStack spacing={8}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载修订历史…</Text>
          </HStack>
        ) : revisions.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无修订记录</Text>
        ) : (
          revisions.map((rev, idx) => (
            <Button
              key={rev.version}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              action={() => setSelectedIdx(idx)}
            >
              <HStack
                alignment="center"
                spacing={10}
                padding={{ vertical: 3 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                contentShape={{ kind: "interaction", shape: "rect" }}
              >
                <AvatarView url={rev.user.avatarUrl} size={30} />
                <VStack alignment="leading" spacing={2}>
                  <HStack alignment="center" spacing={6}>
                    <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                      {rev.user.login || "未知作者"}
                    </Text>
                    {idx === 0 ? (
                      <Text font={10} fontWeight="semibold" foregroundStyle={COLOR_ACCENT}>
                        最新
                      </Text>
                    ) : null}
                  </HStack>
                  <HStack alignment="center" spacing={8}>
                    <Text font={11} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {shortOid(rev.version)}
                    </Text>
                    <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {rev.committedAt ? relativeTime(rev.committedAt) : ""}
                    </Text>
                  </HStack>
                </VStack>
                <Spacer />
                <HStack spacing={5}>
                  <Text font={11} fontDesign="monospaced" foregroundStyle={COLOR_GREEN}>
                    +{rev.changeStatus.additions}
                  </Text>
                  <Text font={11} fontDesign="monospaced" foregroundStyle={COLOR_RED}>
                    -{rev.changeStatus.deletions}
                  </Text>
                </HStack>
                <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_TERTIARY_LABEL} />
              </HStack>
            </Button>
          ))
        )}
      </Section>
    </List>
  )
}
