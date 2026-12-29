/**
 * pages/ReleasesPage.tsx - 仓库 Releases 与发布说明页（v2.0）
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  Menu,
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
  createRepoRelease,
  deleteReleaseAsset,
  deleteRepoRelease,
  generateReleaseNotes,
  getRepo,
  listRepoReleases,
  resolveReleaseAssetDownload,
  resolveRepoArchiveDownload,
  updateRepoRelease,
  uploadReleaseAsset,
} from "../api/githubApi"
import type { GitHubRelease } from "../types/github"
import { getVerifiedUser, hasToken } from "../services/authStore"
import { deleteRepoSnapshot, getRepoSnapshot } from "../services/detailCache"
import { canWriteRepo } from "../utils/github"
import { AvatarView } from "../components/AvatarView"
import { BusyOverlay } from "../components/BusyOverlay"
import { FormRow } from "../components/FormRow"
import { FormSheet } from "../components/FormSheet"
import { useObservableField } from "../hooks/useObservableField"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { downloadAndPresentFile } from "../services/fileDownloader"
import { SOFT_BG as TAG_BG, groupedNavigation } from "../constants/theme"
import { formatBytes, relativeTime } from "../utils/format"
import {
  SWIPE,
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function ReleaseBadge({ text, fgColor, bgColor }: { text: string; fgColor: string; bgColor: { light: string; dark: string } }) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      <Text font={10} fontWeight="semibold" foregroundStyle={fgColor as any} padding={{ horizontal: 7, vertical: 2 }}>
        {text}
      </Text>
    </ZStack>
  )
}

const MAX_RELEASE_ASSET_BYTES = 50 * 1024 * 1024

function ReleaseEditorSheet({
  fullName,
  editingReleaseId,
  initialTag,
  initialTargetBranch,
  initialName,
  initialBody,
  initialPrerelease,
  initialDraft,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  fullName: string
  editingReleaseId: number | null
  initialTag: string
  initialTargetBranch: string
  initialName: string
  initialBody: string
  initialPrerelease: boolean
  initialDraft: boolean
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (payload: {
    tagName: string
    targetBranch: string
    name: string
    body: string
    prerelease: boolean
    draft: boolean
  }) => void
}) {
  const tagField = useObservableField(initialTag)
  const branchField = useObservableField(initialTargetBranch)
  const nameField = useObservableField(initialName)
  const bodyField = useObservableField(initialBody)
  const [isPrerelease, setIsPrerelease] = useState(initialPrerelease)
  const [isDraft, setIsDraft] = useState(initialDraft)
  const [generatingNotes, setGeneratingNotes] = useState(false)
  const [inlineHint, setInlineHint] = useState<string | null>(null)

  async function handleGenerate() {
    const tag = tagField.getValue().trim()
    if (!tag || generatingNotes) return
    const target = branchField.getValue().trim()
    const draft = bodyField.getValue()
    const title = nameField.getValue()
    setGeneratingNotes(true)
    setInlineHint(null)
    try {
      const notes = await generateReleaseNotes(fullName, {
        tagName: tag,
        targetCommitish: target || undefined,
      })
      if (tagField.getValue().trim() !== tag || branchField.getValue().trim() !== target ||
          bodyField.getValue() !== draft || nameField.getValue() !== title) {
        setInlineHint("草稿或目标已变化，未覆盖内容，请按需重新生成")
        return
      }
      if (!title.trim() && notes.name) nameField.setValue(notes.name)
      bodyField.setValue(notes.body)
      setInlineHint("✓ 已根据提交记录自动生成更新日志")
    } catch (e: any) {
      setInlineHint("生成失败：" + String(e?.message || e))
    } finally {
      setGeneratingNotes(false)
    }
  }

  return (
    <FormSheet
      navigationTitle={editingReleaseId !== null ? "编辑 Release" : "发布新 Release"}
      confirmTitle={busy ? "保存中…" : editingReleaseId !== null ? "保存" : isDraft ? "保存草稿" : "发布"}
      confirmDisabled={busy || generatingNotes || !tagField.hasValidText}
      interactiveDismissDisabled={busy || generatingNotes}
      error={error}
      onCancel={onCancel}
      onConfirm={() =>
        onConfirm({
          tagName: tagField.getValue().trim(),
          targetBranch: branchField.getValue().trim(),
          name: nameField.getValue().trim(),
          body: bodyField.getValue(),
          prerelease: isPrerelease,
          draft: isDraft,
        })
      }
    >
      <Section header={<Text>版本与目标</Text>}>
        <FormRow label="Tag 版本" observable={tagField.obs} prompt="例如 v1.0.0" />
        {editingReleaseId === null ? (
          <FormRow label="目标分支" observable={branchField.obs} prompt="例如 main" />
        ) : null}
        <FormRow label="标题" observable={nameField.obs} prompt="留空默认使用 Tag" />
      </Section>
      <Section
        header={<Text>更新说明</Text>}
        footer={
          inlineHint ? (
            <Text foregroundStyle={inlineHint.startsWith("✓") ? COLOR_GREEN : COLOR_RED}>
              {inlineHint}
            </Text>
          ) : undefined
        }
      >
        <Button
          title={generatingNotes ? "正在生成更新日志…" : "一键自动生成更新日志"}
          systemImage="sparkles"
          disabled={generatingNotes || !tagField.hasValidText}
          action={() => void handleGenerate()}
        />
        <FormRow
          label="内容"
          observable={bodyField.obs}
          prompt="支持 Markdown"
          multiline
        />
      </Section>
      <Section>
        <Toggle title="标记为预发布（Pre-release）" value={isPrerelease} onChanged={setIsPrerelease} />
        <Toggle title="存为草稿（Draft）" value={isDraft} onChanged={setIsDraft} />
      </Section>
    </FormSheet>
  )
}

export function ReleasesPage({
  fullName,
  canWrite,
  defaultBranch,
  onClose,
}: {
  fullName: string
  canWrite?: boolean
  defaultBranch?: string
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [releases, setReleases] = useState<GitHubRelease[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<string | null>(null)
  const [resolvedCanWrite, setResolvedCanWrite] = useState<boolean>(() => {
    if (canWrite !== undefined) return canWrite
    if (!hasToken()) return false
    const snap = getRepoSnapshot(fullName)
    if (snap) return canWriteRepo(snap.repo, fullName, getVerifiedUser()?.login || "")
    const me = (getVerifiedUser()?.login || "").toLowerCase()
    const owner = (fullName.split("/")[0] || "").toLowerCase()
    return Boolean(me && me === owner)
  })
  const [resolvedDefaultBranch, setResolvedDefaultBranch] = useState<string>(
    () => defaultBranch || getRepoSnapshot(fullName)?.repo.defaultBranch || "main"
  )
  const allowWrite = canWrite !== undefined ? canWrite : resolvedCanWrite

  // 发布 / 编辑 Release 表单
  const [sheetState, setSheetState] = useState<{
    sessionId: number
    editingReleaseId: number | null
    tagName: string
    targetBranch: string
    name: string
    body: string
    prerelease: boolean
    draft: boolean
  } | null>(null)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const sheetSeqRef = useRef(0)

  const aliveRef = useRef(true)
  const reqSeqRef = useRef(0)

  async function load(targetPage = 1, append = false) {
    if (append && (loading || loadingMore)) return
    const seq = append ? reqSeqRef.current : ++reqSeqRef.current
    if (append) setLoadingMore(true)
    else {
      setLoading(true)
      setLoadingMore(false)
    }
    setError(null)
    try {
      const res = await listRepoReleases(fullName, targetPage, 30)
      if (!aliveRef.current || seq !== reqSeqRef.current) return
      setReleases((prev) =>
        append
          ? prev.concat(res.releases.filter((r) => !prev.some((p) => p.id === r.id)))
          : res.releases
      )
      setPage(targetPage)
      setHasMore(res.hasMore)
    } catch (e: any) {
      if (aliveRef.current && seq === reqSeqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === reqSeqRef.current) {
        if (!append) setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  async function handleUploadAsset(rel: GitHubRelease) {
    if (busyMessage) return
    try {
      const urls = await DocumentPicker.pickFiles({ allowsMultipleSelection: false })
      const filePath = urls?.[0]
      if (!filePath) return
      if (typeof FileManager.statSync === "function") {
        try {
          const st = FileManager.statSync(filePath)
          if (st && typeof st.size === "number" && st.size > MAX_RELEASE_ASSET_BYTES) {
            showToast("所选附件超过 50 MB 移动端内存上限，请在电脑端网页上传超大安装包", "warning")
            return
          }
        } catch {
          // 忽略无法 stat 的沙盒路径
        }
      }
      const data = await FileManager.readAsData(filePath)
      if (!data) throw new Error("无法读取所选文件")
      const filename = filePath.split("/").pop() || `asset-${Date.now()}.bin`
      setBusyMessage(`正在上传 ${filename}…`)
      const uploaded = await uploadReleaseAsset(fullName, rel.id, { filename, data })
      if (!aliveRef.current) return
      setReleases((prev) =>
        prev.map((r) => (r.id === rel.id ? { ...r, assets: [...r.assets, uploaded] } : r))
      )
      showToast(`已上传附件 ${uploaded.name}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("上传附件失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDeleteAsset(rel: GitHubRelease, assetId: number, assetName: string) {
    const ok = await Dialog.confirm({
      title: `删除附件「${assetName}」？`,
      message: "将从该 Release 中永久删除此下载附件。",
      confirmLabel: "删除附件",
    })
    if (ok !== true) return
    setBusyMessage(`正在删除 ${assetName}…`)
    try {
      await deleteReleaseAsset(fullName, assetId)
      if (!aliveRef.current) return
      setReleases((prev) =>
        prev.map((r) =>
          r.id === rel.id ? { ...r, assets: r.assets.filter((a) => a.id !== assetId) } : r
        )
      )
      showToast(`已删除附件 ${assetName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除附件失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  async function handleDownloadSourceZip(rel: GitHubRelease) {
    if (busyMessage) return
    setBusyMessage(`正在准备 ${rel.tagName} 源码包…`)
    try {
      const resolved = await resolveRepoArchiveDownload(fullName, rel.tagName)
      if (!aliveRef.current) return
      await downloadAndPresentFile(resolved.url, {
        filename: resolved.filename,
        headers: resolved.headers,
        onProgress: (p) => {
          if (!aliveRef.current) return
          const pct = Math.round(p * 100)
          setBusyMessage(
            pct > 0 && pct < 100
              ? `正在下载 ${resolved.filename} (${pct}%)…`
              : `正在下载 ${resolved.filename}…`
          )
        },
      })
    } catch (e: any) {
      if (aliveRef.current) showToast("下载源码包失败：" + String(e?.message || e), "error")
    } finally {
      if (aliveRef.current) setBusyMessage(null)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    if ((canWrite === undefined || !defaultBranch) && hasToken() && !getRepoSnapshot(fullName)) {
      void getRepo(fullName)
        .then((repo) => {
          if (!aliveRef.current) return
          if (canWrite === undefined) {
            setResolvedCanWrite(canWriteRepo(repo, fullName, getVerifiedUser()?.login || ""))
          }
          if (!defaultBranch && repo.defaultBranch) {
            setResolvedDefaultBranch(repo.defaultBranch)
          }
        })
        .catch(() => {})
    }
    return () => {
      aliveRef.current = false
      reqSeqRef.current++
    }
  }, [fullName])

  function openCreateSheet() {
    setCreateError(null)
    setSheetState({
      sessionId: ++sheetSeqRef.current,
      editingReleaseId: null,
      tagName: "",
      targetBranch: defaultBranch || resolvedDefaultBranch || "main",
      name: "",
      body: "",
      prerelease: false,
      draft: false,
    })
  }

  function openEditSheet(rel: GitHubRelease) {
    setCreateError(null)
    setSheetState({
      sessionId: ++sheetSeqRef.current,
      editingReleaseId: rel.id,
      tagName: rel.tagName,
      targetBranch: defaultBranch || resolvedDefaultBranch || "main",
      name: rel.name || "",
      body: rel.body || "",
      prerelease: rel.prerelease,
      draft: rel.draft,
    })
  }

  async function handleDeleteRelease(rel: GitHubRelease) {
    const ok = await Dialog.confirm({
      title: `删除 Release「${rel.tagName}」？`,
      message: "将删除该发布记录及其说明（对应 Git Tag 本身会保留）。",
      confirmLabel: "删除 Release",
    })
    if (ok !== true) return
    try {
      await deleteRepoRelease(fullName, rel.id)
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      setReleases((prev) => prev.filter((item) => item.id !== rel.id))
      showToast(`已删除 ${rel.tagName}`, "success")
    } catch (e: any) {
      if (aliveRef.current) showToast("删除失败：" + String(e?.message || e), "error")
    }
  }

  async function handleSaveRelease(payload: {
    tagName: string
    targetBranch: string
    name: string
    body: string
    prerelease: boolean
    draft: boolean
  }) {
    if (!payload.tagName || creating || !sheetState) return
    const editingId = sheetState.editingReleaseId
    setCreating(true)
    setCreateError(null)
    try {
      if (editingId !== null) {
        const updated = await updateRepoRelease(fullName, editingId, {
          tagName: payload.tagName,
          name: payload.name || payload.tagName,
          body: payload.body,
          draft: payload.draft,
          prerelease: payload.prerelease,
        })
        if (!aliveRef.current) return
        deleteRepoSnapshot(fullName)
        setSheetState(null)
        showToast(`已更新 ${updated.tagName}`, "success")
        await load(1, false)
        return
      }
      const created = await createRepoRelease(fullName, {
        tagName: payload.tagName,
        targetCommitish: payload.targetBranch || undefined,
        name: payload.name || undefined,
        body: payload.body,
        draft: payload.draft,
        prerelease: payload.prerelease,
      })
      if (!aliveRef.current) return
      deleteRepoSnapshot(fullName)
      setSheetState(null)
      showToast(`已发布 ${created.tagName}`, "success")
      await load(1, false)
    } catch (e: any) {
      if (aliveRef.current) {
        setCreateError((editingId !== null ? "更新失败：" : "发布失败：") + String(e?.message || e))
      }
    } finally {
      if (aliveRef.current) setCreating(false)
    }
  }

  return (
    <List
      navigationTitle="Releases"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load(1, false)}
      overlay={
        busyMessage
          ? { alignment: "center", content: <BusyOverlay title={busyMessage} /> }
          : undefined
      }
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: allowWrite && hasToken() ? (
          <Button
            title="发布 Release"
            systemImage="plus"
            action={openCreateSheet}
          />
        ) : undefined,
      }}
      sheet={{
        isPresented: sheetState !== null,
        onChanged: (presented: boolean) => {
          if (!presented && !creating) {
            setSheetState(null)
            setCreateError(null)
          }
        },
        content: sheetState ? (
          <ReleaseEditorSheet
            key={`release-sheet-${sheetState.sessionId}`}
            fullName={fullName}
            editingReleaseId={sheetState.editingReleaseId}
            initialTag={sheetState.tagName}
            initialTargetBranch={sheetState.targetBranch}
            initialName={sheetState.name}
            initialBody={sheetState.body}
            initialPrerelease={sheetState.prerelease}
            initialDraft={sheetState.draft}
            busy={creating}
            error={createError}
            onCancel={() => { setSheetState(null); setCreateError(null) }}
            onConfirm={(payload) => void handleSaveRelease(payload)}
          />
        ) : <Text />,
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
      fullScreenCover={{
        isPresented: previewImage !== null,
        onChanged: (presented: boolean) => { if (!presented) setPreviewImage(null) },
        content: previewImage ? (
          <ImageViewer key={previewImage} url={previewImage} onClose={() => setPreviewImage(null)} />
        ) : <></>,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载 Releases…</Text>
          </HStack>
        </Section>
      ) : releases.length === 0 ? (
        <Section>
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>该仓库暂无 Releases</Text>
        </Section>
      ) : (
        releases.map((rel, idx) => (
          <Section
            key={rel.id}
            header={
              <HStack alignment="center" spacing={6}>
                <Image systemName="tag.fill" font={11} foregroundStyle={COLOR_ACCENT} />
                <Text>{rel.tagName}</Text>
                <Spacer />
                {idx === 0 && !rel.prerelease && !rel.draft ? (
                  <ReleaseBadge text="Latest" fgColor={COLOR_GREEN} bgColor={TAG_BG.green} />
                ) : rel.prerelease ? (
                  <ReleaseBadge text="Pre-release" fgColor={COLOR_ORANGE} bgColor={TAG_BG.orange} />
                ) : rel.draft ? (
                  <ReleaseBadge text="Draft" fgColor={COLOR_SECONDARY_LABEL} bgColor={TAG_BG.gray} />
                ) : null}
              </HStack>
            }
          >
            <VStack alignment="leading" spacing={6} padding={{ vertical: 2 }}>
              <HStack alignment="center" spacing={6}>
                <Text font={16} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                  {rel.name || rel.tagName}
                </Text>
                <Spacer />
                {allowWrite && hasToken() ? (
                  <Menu label={<Image systemName="ellipsis" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} padding={{ horizontal: 4, vertical: 4 }} />}>
                    <Button
                      title="上传附件"
                      systemImage="arrow.up.doc"
                      action={() => void handleUploadAsset(rel)}
                    />
                    <Button
                      title="编辑 Release"
                      systemImage="pencil"
                      action={() => openEditSheet(rel)}
                    />
                    <Button
                      title="删除 Release"
                      systemImage="trash"
                      role="destructive"
                      action={() => void handleDeleteRelease(rel)}
                    />
                  </Menu>
                ) : null}
              </HStack>
              <HStack alignment="center" spacing={5}>
                <AvatarView url={rel.author.avatarUrl} size={16} />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {rel.author.login} · {rel.publishedAt ? relativeTime(rel.publishedAt) : ""}
                </Text>
              </HStack>
              {rel.body ? (
                <GitHubMarkdown
                  content={rel.body}
                  fullName={fullName}
                  onImageTap={setPreviewImage}
                />
              ) : null}
            </VStack>
            {rel.assets.map((asset) => (
              <Button
                key={asset.id}
                action={async () => {
                  if (busyMessage) return
                  setBusyMessage(`正在下载 ${asset.name}…`)
                  try {
                    const resolved = await resolveReleaseAssetDownload(
                      fullName,
                      asset.id,
                      asset.browserDownloadUrl
                    )
                    await downloadAndPresentFile(resolved.url, {
                      filename: asset.name,
                      headers: resolved.headers,
                      onProgress: (p) => {
                        if (!aliveRef.current) return
                        const pct = Math.round(p * 100)
                        setBusyMessage(pct > 0 && pct < 100 ? `正在下载 ${asset.name} (${pct}%)…` : `正在下载 ${asset.name}…`)
                      },
                    })
                  } catch (e: any) {
                    if (aliveRef.current) showToast("下载失败：" + String(e?.message || e), "error")
                  } finally {
                    if (aliveRef.current) setBusyMessage(null)
                  }
                }}
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button
                      title="复制链接"
                      tint={SWIPE.normal}
                      action={async () => {
                        await Pasteboard.setString(asset.browserDownloadUrl)
                        showToast(`已复制 ${asset.name} 下载链接`, "success")
                      }}
                    />,
                    ...(allowWrite && hasToken()
                      ? [
                          <Button
                            title="删除"
                            tint={SWIPE.destructive}
                            action={() => void handleDeleteAsset(rel, asset.id, asset.name)}
                          />,
                        ]
                      : []),
                  ],
                }}
              >
                <HStack alignment="center" spacing={8}>
                  <Image systemName="arrow.down.doc" font={14} foregroundStyle={COLOR_ACCENT} />
                  <VStack alignment="leading" spacing={1}>
                    <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>{asset.name}</Text>
                    <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {formatBytes(asset.size)} · {asset.downloadCount} 次下载
                    </Text>
                  </VStack>
                  <Spacer />
                  <Image systemName="arrow.down.circle" font={14} foregroundStyle={COLOR_ACCENT} />
                </HStack>
              </Button>
            ))}
            {rel.tagName && !rel.draft ? (
              <Button action={() => void handleDownloadSourceZip(rel)}>
                <HStack alignment="center" spacing={8}>
                  <Image systemName="doc.zipper" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                  <Text font={14} foregroundStyle={COLOR_LABEL}>Source code (zip)</Text>
                  <Spacer />
                  <Image systemName="arrow.down.circle" font={14} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </HStack>
              </Button>
            ) : null}
          </Section>
        ))
      )}
      {hasMore && !loading ? (
        <Section>
          <HStack frame={{ maxWidth: "infinity" }}>
            <Spacer />
            <Button
              title={loadingMore ? "加载中…" : "加载更多 Releases"}
              disabled={loadingMore}
              action={() => void load(page + 1, true)}
            />
            <Spacer />
          </HStack>
        </Section>
      ) : null}
    </List>
  )
}
