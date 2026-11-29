/**
 * pages/CommitDetailPage.tsx - 远端单次提交详情与逐文件 Diff（v2.0）
 *
 * 使用原生 iOS 26 液态玻璃分段栏切换「更改 / 文件」，
 * 复用 DiffViewer 渲染 GitHub REST API 返回的 unified diff patch。
 */

import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { getRepoCommit } from "../api/githubApi"
import type { GitHubCommitDetail, GitHubCommitFile } from "../types/github"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { DiffViewer } from "../components/DiffViewer"
import { AvatarView } from "../components/AvatarView"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { parseUnifiedPatchToFileDiff } from "../utils/patchDiff"
import { commitBody, commitTitle, shortOid } from "../utils/format"
import { resolvedGitAuthorAvatarUrl } from "../utils/github"
import {
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function fileStatusMeta(status: GitHubCommitFile["status"]): { label: string; color: any } {
  switch (status) {
    case "added": return { label: "新增", color: COLOR_GREEN }
    case "removed": return { label: "删除", color: COLOR_RED }
    case "renamed": return { label: "重命名", color: COLOR_ORANGE }
    default: return { label: "修改", color: COLOR_ORANGE }
  }
}

export function CommitDetailPage({
  fullName,
  sha,
  onClose,
}: {
  fullName: string
  sha: string
  onClose?: () => void
}) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [detail, setDetail] = useState<GitHubCommitDetail | null>(null)
  const [mode, setMode] = useState<"changes" | "files">("changes")
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)

  async function load() {
    const seq = ++seqRef.current
    setError(null)
    try {
      const next = await getRepoCommit(fullName, sha)
      if (aliveRef.current && seq === seqRef.current) setDetail(next)
    } catch (e: any) {
      if (aliveRef.current && seq === seqRef.current) setError(String(e?.message || e))
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => {
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, sha])

  const parsedDiffs = useMemo(
    () => (detail ? detail.files.map((f) => ({ file: f, diff: parseUnifiedPatchToFileDiff(f) })) : []),
    [detail]
  )

  const body = detail ? commitBody(detail.message) : ""

  return (
    <List
      navigationTitle="提交详情"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={load}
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
      toolbar={{
        topBarLeading: onClose ? (
          <Button action={onClose}>
            <Image systemName="xmark" fontWeight="semibold" foregroundStyle={COLOR_LABEL} />
          </Button>
        ) : undefined,
        topBarTrailing: detail ? (
          <Menu title="更多" systemImage="ellipsis.circle">
            <Button
              title="复制完整 SHA"
              systemImage="doc.on.doc"
              action={async () => {
                await Pasteboard.setString(detail.sha)
                showToast("已复制 " + shortOid(detail.sha), "success")
              }}
            />
            {detail.htmlUrl ? (
              <Button
                title="在浏览器中打开"
                systemImage="safari"
                action={() => {
                  if (typeof Safari !== "undefined" && typeof Safari.openURL === "function") {
                    void Safari.openURL(detail.htmlUrl)
                  }
                }}
              />
            ) : null}
          </Menu>
        ) : undefined,
      }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>加载失败：{error}</Text>
        </Section>
      ) : !detail ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载提交详情…</Text>
          </HStack>
        </Section>
      ) : (
        <>
          <Section header={<Text>提交信息</Text>}>
            <Text font="headline" foregroundStyle={COLOR_LABEL}>
              {commitTitle(detail.message) || "(无提交信息)"}
            </Text>
            {body ? (
              <Text font="subheadline" foregroundStyle={COLOR_LABEL}>
                {body}
              </Text>
            ) : null}
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              完整 ID：{detail.sha}
            </Text>
            <HStack alignment="center" spacing={5}>
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>作者：</Text>
              <AvatarView
                url={resolvedGitAuthorAvatarUrl(detail.authorEmail, detail.authorAvatarUrl)}
                size={15}
              />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                {detail.authorLogin || detail.authorName}
                {detail.authorEmail ? ` <${detail.authorEmail}>` : ""}
              </Text>
            </HStack>
            <HStack alignment="center" spacing={8}>
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {detail.date ? new Date(detail.date).toLocaleString() : ""}
              </Text>
              <Spacer />
              <Text font="caption" fontWeight="semibold" foregroundStyle={COLOR_GREEN}>
                +{detail.stats.additions}
              </Text>
              <Text font="caption" fontWeight="semibold" foregroundStyle={COLOR_RED}>
                -{detail.stats.deletions}
              </Text>
            </HStack>
          </Section>

          <Section>
            <FilledSegmentedControl
              value={mode}
              options={[
                { value: "changes" as const, title: "更改" },
                { value: "files" as const, title: "文件" },
              ]}
              onChanged={setMode}
            />
          </Section>

          {mode === "changes" ? (
            parsedDiffs.length === 0 ? (
              <Section>
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>本次提交没有文件改动</Text>
              </Section>
            ) : (
              parsedDiffs.map(({ file, diff }) => (
                <Section
                  key={file.filename}
                  header={
                    <HStack alignment="center" spacing={6}>
                      <Text font="caption" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {file.previousFilename ? `${file.previousFilename} → ${file.filename}` : file.filename}
                      </Text>
                      <Spacer />
                      {file.additions > 0 ? (
                        <Text font="caption" foregroundStyle={COLOR_GREEN}>+{file.additions}</Text>
                      ) : null}
                      {file.deletions > 0 ? (
                        <Text font="caption" foregroundStyle={COLOR_RED}>-{file.deletions}</Text>
                      ) : null}
                    </HStack>
                  }
                >
                  {diff.binary ? (
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>二进制文件变更</Text>
                  ) : diff.lines.length === 0 ? (
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {diff.truncated ? "改动过大，GitHub API 省略了详细补丁" : "无文本行差异"}
                    </Text>
                  ) : (
                    <DiffViewer diff={diff} compact />
                  )}
                </Section>
              ))
            )
          ) : (
            <Section header={<Text>改动文件（{detail.files.length}）</Text>}>
              {detail.files.map((file) => {
                const st = fileStatusMeta(file.status)
                return (
                  <HStack key={file.filename} alignment="center" spacing={8}>
                    <Image systemName="doc.text" font={14} foregroundStyle={st.color} />
                    <VStack alignment="leading" spacing={2}>
                      <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>
                        {file.filename}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {st.label} · +{file.additions} / -{file.deletions}
                      </Text>
                    </VStack>
                  </HStack>
                )
              })}
            </Section>
          )}
        </>
      )}
    </List>
  )
}
