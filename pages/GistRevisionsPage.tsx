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
  NavigationStack,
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
import { CHANGE } from "../constants/diffColors"
import {
  fetchGistRawContent,
  getGistRevision,
  getGistZipDownloadUrl,
  listGistCommits,
} from "../api/githubApi"
import type { GitHubGist, GitHubGistFile, GitHubGistRevision } from "../types/github"
import { downloadAndPresentFile } from "../services/fileDownloader"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay, useFileBusy } from "../components/BusyOverlay"
import { DiffViewer } from "../components/DiffViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { diffTextsToFileDiff, type FileDiff } from "../utils/patchDiff"
import { formatBytes, relativeTime, shortOid } from "../utils/format"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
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
  truncated?: boolean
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
    const truncated = Boolean(curFile?.truncated || prevFile?.truncated)
    const curText = curFile?.content ?? ""
    const prevText = prevFile?.content ?? ""
    if (previous && curFile && prevFile && !truncated && curText === prevText) continue
    const status: RevisionFileChange["status"] = !prevFile
      ? "added"
      : !curFile
        ? "removed"
        : "modified"
    const rawDiff = diffTextsToFileDiff(name, prevText, curText, false)
    const diff: FileDiff = truncated ? { ...rawDiff, truncated: true } : rawDiff
    out.push({ filename: name, status, diff, file: curFile, truncated })
  }
  return out
}

function GistRevisionDetailPage({
  gistId,
  revision,
  parentSha,
  nextPageForParent,
  ownerLogin,
}: {
  gistId: string
  revision: GitHubGistRevision
  parentSha: string | null
  nextPageForParent?: number | null
  ownerLogin?: string
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [snapshot, setSnapshot] = useState<GitHubGist | null>(null)
  const [parentSnapshot, setParentSnapshot] = useState<GitHubGist | null>(null)
  const [parentLoadError, setParentLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { busyMessage, setBusyMessage, showFileOpening, openingFile } = useFileBusy()
  const [activeFile, setActiveFile] = useState<{
    filename: string
    content: string
    truncated: boolean
  } | null>(null)
  const aliveRef = useRef(true)

  async function loadSnapshots() {
    setLoading(true)
    setError(null)
    setParentLoadError(null)
    try {
      let resolvedParentSha = parentSha
      let parentErr: string | null = null
      if (!resolvedParentSha && nextPageForParent) {
        try {
          const nextRes = await listGistCommits(gistId, nextPageForParent, 30)
          const idx = nextRes.revisions.findIndex((r) => r.version === revision.version)
          if (idx >= 0) {
            resolvedParentSha = nextRes.revisions[idx + 1]?.version ?? null
          } else {
            resolvedParentSha = nextRes.revisions[0]?.version ?? null
          }
        } catch (e: any) {
          parentErr = "未能获取上一修订记录，暂不展示变更对比：" + String(e?.message || e)
        }
      }

      const [curRes, prevRes] = await Promise.allSettled([
        getGistRevision(gistId, revision.version),
        resolvedParentSha ? getGistRevision(gistId, resolvedParentSha) : Promise.resolve(null),
      ])
      if (!aliveRef.current) return
      if (curRes.status === "rejected") {
        throw curRes.reason
      }
      setSnapshot(curRes.value)
      if (prevRes.status === "fulfilled") {
        setParentSnapshot(prevRes.value)
        setParentLoadError(parentErr)
      } else {
        setParentSnapshot(null)
        setParentLoadError("上一版本快照加载失败，暂无法计算准确变更对比")
      }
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
  }, [gistId, revision.version, parentSha, nextPageForParent])

  const changes = useMemo(() => {
    if (!snapshot || parentLoadError) return []
    return buildRevisionDiffs(snapshot, parentSnapshot)
  }, [snapshot, parentSnapshot, parentLoadError])

  async function handleOpenSnapshotFile(file: GitHubGistFile) {
    if (!file.truncated) {
      setActiveFile({
        filename: file.filename,
        content: file.content ?? "",
        truncated: false,
      })
      return
    }
    if (busyMessage) return
    if (!file.rawUrl) {
      setActiveFile({
        filename: file.filename,
        content: file.content ?? "",
        truncated: true,
      })
      return
    }
    if (!showFileOpening(`正在拉取 ${file.filename} 完整内容…`)) return
    try {
      const fullText = await fetchGistRawContent(file.rawUrl)
      if (!aliveRef.current) return
      setActiveFile({
        filename: file.filename,
        content: fullText,
        truncated: false,
      })
    } catch (e: any) {
      if (!aliveRef.current) return
      showToast("拉取完整内容失败，将展示截断片段：" + String(e?.message || e), "warning")
      setActiveFile({
        filename: file.filename,
        content: file.content ?? "",
        truncated: true,
      })
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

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
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={loadSnapshots}
      overlay={busyMessage ? { alignment: "center", content: <BusyOverlay title={busyMessage} dimBackground={!openingFile} /> } : undefined}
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
          <NavigationStack>
            <VStack
              navigationTitle={activeFile.filename}
              tabBarVisibility="hidden"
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
              {activeFile.truncated ? (
                <Text
                  font="caption"
                  foregroundStyle={COLOR_ORANGE}
                  padding={{ horizontal: 14, top: 10 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                >
                  大文件被 GitHub 截断，以下仅为部分片段。
                </Text>
              ) : null}
              <ScrollView frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
                <Text
                  font={12}
                  fontDesign="monospaced"
                  foregroundStyle={COLOR_LABEL}
                  padding={{ all: 14 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                >
                  {activeFile.content || "(空文件)"}
                </Text>
              </ScrollView>
            </VStack>
          </NavigationStack>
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
              <Text font={12} fontDesign="monospaced" foregroundStyle={CHANGE.added}>
                +{revision.changeStatus.additions}
              </Text>
              <Text font={12} fontDesign="monospaced" foregroundStyle={CHANGE.removed}>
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
          <Section header={<Text>变更对比{parentLoadError ? "" : `（${changes.length} 个文件）`}</Text>}>
            {parentLoadError ? (
              <Text foregroundStyle={COLOR_ORANGE}>{parentLoadError}</Text>
            ) : changes.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该版本无文本内容变更（可能仅修改描述）</Text>
            ) : (
              changes.map((item) => {
                const statusLabel =
                  item.status === "added" ? "新增" : item.status === "removed" ? "删除" : "修改"
                const statusColor =
                  item.status === "added"
                    ? CHANGE.added
                    : item.status === "removed"
                      ? CHANGE.removed
                      : CHANGE.modified
                return (
                  <VStack key={item.filename} alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                    <HStack alignment="center" spacing={6}>
                      <Text font={13} fontWeight="semibold" fontDesign="monospaced" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {item.filename}
                      </Text>
                      <Spacer />
                      {item.truncated ? (
                        <Text font={10} foregroundStyle={COLOR_ORANGE}>
                          已截断
                        </Text>
                      ) : null}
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
                  action={() => void handleOpenSnapshotFile(file)}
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
                        {formatBytes(file.size)}{file.language ? ` · ${file.language}` : ""}{file.truncated ? " · 大文件截断" : ""}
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
  const nextPageForParent =
    selectedIdx !== null && selectedIdx === revisions.length - 1 && hasMore ? page + 1 : null

  return (
    <List
      navigationTitle={gistTitle ? `${gistTitle} · 修订历史` : "修订历史"}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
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
            nextPageForParent={nextPageForParent}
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
                  <Text font={11} fontDesign="monospaced" foregroundStyle={CHANGE.added}>
                    +{rev.changeStatus.additions}
                  </Text>
                  <Text font={11} fontDesign="monospaced" foregroundStyle={CHANGE.removed}>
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
