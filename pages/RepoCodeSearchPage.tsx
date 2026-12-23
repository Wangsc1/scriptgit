/**
 * pages/RepoCodeSearchPage.tsx - 仓库内文件名定位与代码搜索页（v2.25）
 *
 * - 搜文件名：递归拉取当前分支 Git Tree，本地实时过滤全仓任意层级文件
 * - 搜代码：调用 GitHub Code Search API，返回命中文件与高亮上下文片段
 * - 点击任意结果直接打开代码编辑器或图片预览
 */

import {
  Button,
  HStack,
  Image,
  List,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  listRepoTree,
  loadRepoImageDataUrl,
  loadRepoTextFile,
  searchRepoCode,
} from "../api/githubApi"
import type { GitHubCodeSearchHit, GitHubTreeItem } from "../types/github"
import type { RemoteTextFile } from "../services/githubFileSession"
import { hasToken } from "../services/authStore"
import { getRepoSnapshot } from "../services/detailCache"
import { BusyOverlay } from "../components/BusyOverlay"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { ImageViewer } from "../components/ImageViewer"
import { FileTypeIcon } from "../components/LanguageBadge"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { GitHubFileEditor } from "./GitHubFileEditor"
import { formatBytes } from "../utils/format"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|hei[cf]|tiff?|avif)$/i

export function RepoCodeSearchPage({
  fullName,
  branch,
  canWrite = false,
}: {
  fullName: string
  branch: string
  canWrite?: boolean
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [mode, setMode] = useState<"files" | "code">("files")
  const [query, setQuery] = useState("")

  // 文件树模式
  const [treeItems, setTreeItems] = useState<GitHubTreeItem[]>([])
  const [treeTruncated, setTreeTruncated] = useState(false)
  const [treeLoading, setTreeLoading] = useState(true)
  const [treeError, setTreeError] = useState<string | null>(null)

  // 代码搜索模式
  const [codeHits, setCodeHits] = useState<GitHubCodeSearchHit[]>([])
  const [codeTotal, setCodeTotal] = useState(0)
  const [codePage, setCodePage] = useState(1)
  const [codeHasMore, setCodeHasMore] = useState(false)
  const [codeLoading, setCodeLoading] = useState(false)
  const [codeLoadingMore, setCodeLoadingMore] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [codeSearchedQuery, setCodeSearchedQuery] = useState("")

  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ file: RemoteTextFile; branch: string } | null>(null)
  const [previewImage, setPreviewImage] = useState<{ id: number; url: string } | null>(null)
  const previewSeqRef = useRef(0)
  const codeSearchSeqRef = useRef(0)
  const openingFileRef = useRef(false)
  const aliveRef = useRef(true)
  const defaultBranch = getRepoSnapshot(fullName)?.repo.defaultBranch || branch

  useEffect(() => {
    aliveRef.current = true
    setTreeLoading(true)
    setTreeError(null)
    void listRepoTree(fullName, branch)
      .then((res) => {
        if (!aliveRef.current) return
        setTreeItems(res.items.filter((i) => i.type === "blob"))
        setTreeTruncated(res.truncated)
      })
      .catch((e: any) => {
        if (aliveRef.current) setTreeError(String(e?.message || e))
      })
      .finally(() => {
        if (aliveRef.current) setTreeLoading(false)
      })
    return () => {
      aliveRef.current = false
      codeSearchSeqRef.current++
    }
  }, [fullName, branch])

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return treeItems.slice(0, 60)
    const terms = q.split(/\s+/).filter(Boolean)
    return treeItems
      .filter((item) => {
        const lower = item.path.toLowerCase()
        return terms.every((t) => lower.includes(t))
      })
      .slice(0, 100)
  }, [treeItems, query])

  async function runCodeSearch(targetPage: number, append: boolean) {
    if (append && (codeLoading || codeLoadingMore)) return
    const q = (append ? codeSearchedQuery : query).trim()
    if (!q) {
      showToast("请输入要搜索的代码关键词", "warning")
      return
    }
    if (!hasToken()) {
      setCodeError("GitHub 代码搜索接口需要配置 GitHub Token，请先在设置页配置。")
      return
    }
    const seq = append ? codeSearchSeqRef.current : ++codeSearchSeqRef.current
    if (append) setCodeLoadingMore(true)
    else {
      setCodeLoading(true)
      setCodeLoadingMore(false)
      setCodeSearchedQuery(q)
    }
    setCodeError(null)
    try {
      const res = await searchRepoCode(fullName, q, targetPage, 30)
      if (!aliveRef.current || seq !== codeSearchSeqRef.current) return
      setCodeHits((prev) =>
        append
          ? prev.concat(res.items.filter((h) => !prev.some((p) => p.path === h.path)))
          : res.items
      )
      setCodeTotal(res.total)
      setCodePage(targetPage)
      setCodeHasMore(res.hasMore)
    } catch (e: any) {
      if (aliveRef.current && seq === codeSearchSeqRef.current) setCodeError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === codeSearchSeqRef.current) {
        if (!append) setCodeLoading(false)
        setCodeLoadingMore(false)
      }
    }
  }

  async function openRepoFile(filePath: string, preferredBranch = branch) {
    if (openingFileRef.current) return
    openingFileRef.current = true
    const name = filePath.split("/").pop() || filePath
    const tryBranches =
      preferredBranch && preferredBranch !== branch
        ? [preferredBranch, branch]
        : [branch]
    try {
      if (IMAGE_EXT_RE.test(filePath)) {
        setBusyMessage(`正在加载 ${name}…`)
        try {
          let url = ""
          let lastErr: any = null
          for (const b of tryBranches) {
            try {
              url = await loadRepoImageDataUrl(fullName, b, filePath)
              break
            } catch (e) {
              lastErr = e
            }
          }
          if (!url) throw lastErr
          if (aliveRef.current) setPreviewImage({ id: ++previewSeqRef.current, url })
        } catch (e: any) {
          if (aliveRef.current) showToast("加载图片失败：" + String(e?.message || e), "error")
        } finally {
          if (aliveRef.current) setBusyMessage(null)
        }
        return
      }
      setBusyMessage(`正在读取 ${name}…`)
      try {
        let loaded: RemoteTextFile | null = null
        let targetBranch = branch
        let lastErr: any = null
        for (const b of tryBranches) {
          try {
            loaded = await loadRepoTextFile(fullName, b, filePath)
            targetBranch = b
            break
          } catch (e) {
            lastErr = e
          }
        }
        if (!loaded) throw lastErr
        if (aliveRef.current) setEditing({ file: loaded, branch: targetBranch })
      } catch (e: any) {
        if (aliveRef.current) showToast("读取失败：" + String(e?.message || e), "error")
      } finally {
        if (aliveRef.current) setBusyMessage(null)
      }
    } finally {
      openingFileRef.current = false
    }
  }

  return (
    <List
      navigationTitle="仓内搜索"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> }
          : undefined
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
      navigationDestination={{
        isPresented: editing !== null,
        onChanged: (presented: boolean) => { if (!presented) setEditing(null) },
        content: editing ? (
          <GitHubFileEditor
            key={`${editing.branch}:${editing.file.path}:${editing.file.sha}:${canWrite}`}
            fullName={fullName}
            branch={editing.branch}
            file={editing.file}
            isNew={false}
            readOnly={!canWrite}
            onClose={() => setEditing(null)}
          />
        ) : <Text />,
      }}
      fullScreenCover={{
        isPresented: previewImage !== null,
        onChanged: (presented: boolean) => { if (!presented) setPreviewImage(null) },
        content: previewImage ? (
          <ImageViewer
            key={previewImage.id}
            sessionId={previewImage.id}
            url={previewImage.url}
            onClose={() => setPreviewImage(null)}
          />
        ) : <></>,
      }}
    >
      <Section>
        <FilledSegmentedControl
          value={mode}
          options={[
            { value: "files" as const, title: "搜文件名" },
            { value: "code" as const, title: "搜代码" },
          ]}
          onChanged={(v) => setMode(v)}
        />

        <HStack alignment="center" spacing={8}>
          <Image systemName="magnifyingglass" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
          <TextField
            title={mode === "files" ? "输入文件名或路径关键词" : `输入代码关键词（${defaultBranch} 分支）`}
            value={query}
            onChanged={(v) => {
              setQuery(v)
              if (mode === "code" && v.trim() !== codeSearchedQuery) {
                setCodeHasMore(false)
              }
            }}
          />
          {query ? (
            <Button
              buttonStyle="plain"
              action={() => {
                setQuery("")
                if (mode === "code") setCodeHasMore(false)
              }}
            >
              <Image systemName="xmark.circle.fill" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
            </Button>
          ) : null}
          {mode === "code" ? (
            <Button
              title="搜索"
              disabled={codeLoading || !query.trim()}
              action={() => void runCodeSearch(1, false)}
            />
          ) : null}
        </HStack>
      </Section>

      {mode === "files" ? (
        <Section
          header={
            <HStack alignment="center">
              <Text>文件（{query.trim() ? filteredFiles.length : treeItems.length}）</Text>
              <Spacer />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>{branch}</Text>
            </HStack>
          }
          footer={
            treeTruncated ? (
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                仓库文件数量超过 GitHub 单次 Tree 上限，已返回前段索引。
              </Text>
            ) : undefined
          }
        >
          {treeError ? (
            <Text foregroundStyle={COLOR_RED}>加载文件树失败：{treeError}</Text>
          ) : treeLoading ? (
            <HStack spacing={8}>
              <ProgressView />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在建立文件索引…</Text>
            </HStack>
          ) : filteredFiles.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>未匹配到文件</Text>
          ) : (
            filteredFiles.map((item) => {
              const name = item.path.split("/").pop() || item.path
              const dir = item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : ""
              return (
                <Button
                  key={item.path}
                  buttonStyle="plain"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  action={() => void openRepoFile(item.path)}
                >
                  <HStack
                    alignment="center"
                    spacing={10}
                    padding={{ vertical: 3 }}
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    contentShape={{ kind: "interaction", shape: "rect" }}
                  >
                    <FileTypeIcon name={name} isDir={false} />
                    <VStack alignment="leading" spacing={2}>
                      <Text font={14} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {name}
                      </Text>
                      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        {dir ? `${dir}${item.size != null ? ` · ${formatBytes(item.size)}` : ""}` : item.size != null ? formatBytes(item.size) : "/"}
                      </Text>
                    </VStack>
                    <Spacer />
                  </HStack>
                </Button>
              )
            })
          )}
        </Section>
      ) : (
        <Section
          header={
            <HStack alignment="center">
              <Text>代码匹配结果</Text>
              <Spacer />
              {codeTotal > 0 ? (
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  共 {codeTotal} 处
                </Text>
              ) : null}
            </HStack>
          }
        >
          {codeError ? (
            <Text foregroundStyle={COLOR_RED}>{codeError}</Text>
          ) : codeLoading ? (
            <HStack spacing={8}>
              <ProgressView />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>正在搜索代码…</Text>
            </HStack>
          ) : !codeSearchedQuery ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
              输入函数名、变量名或关键字后点击「搜索」，即可定位匹配的代码片段。
            </Text>
          ) : codeHits.length === 0 ? (
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>未找到匹配的代码片段</Text>
          ) : (
            codeHits.map((hit) => (
              <Button
                key={hit.path}
                buttonStyle="plain"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                action={() => void openRepoFile(hit.path, defaultBranch)}
              >
                <VStack
                  alignment="leading"
                  spacing={6}
                  padding={{ vertical: 4 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  contentShape={{ kind: "interaction", shape: "rect" }}
                >
                  <HStack alignment="center" spacing={8}>
                    <FileTypeIcon name={hit.name} isDir={false} size={24} />
                    <VStack alignment="leading" spacing={1}>
                      <Text font={14} fontWeight="semibold" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {hit.name}
                      </Text>
                      <Text font={11} foregroundStyle={COLOR_TERTIARY_LABEL} lineLimit={1}>
                        {hit.path}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Image systemName="chevron.right" font={11} foregroundStyle={COLOR_ACCENT} />
                  </HStack>
                  {hit.textMatches[0] ? (
                    <Text
                      font={{ name: "Menlo", size: 11 }}
                      foregroundStyle={COLOR_SECONDARY_LABEL}
                      lineLimit={4}
                      padding={{ horizontal: 8, vertical: 6 }}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      background={<RoundedRectangle cornerRadius={7} fill={SOFT_BG.codeChip} />}
                    >
                      {hit.textMatches[0]}
                    </Text>
                  ) : null}
                </VStack>
              </Button>
            ))
          )}

          {codeHasMore ? (
            <Button
              title={codeLoadingMore ? "加载中…" : "加载更多结果"}
              disabled={codeLoadingMore}
              action={() => void runCodeSearch(codePage + 1, true)}
            />
          ) : null}
        </Section>
      )}
    </List>
  )
}
