/**
 * pages/RefComparePage.tsx - 任意两分支 / Tag 对比页（v2.61）
 *
 * 调用 GitHub Compare API 展示 base...head 的领先/落后统计、相差提交列表与逐文件 Diff。
 */

import {
  Button,
  HStack,
  List,
  NavigationLink,
  Picker,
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
import { CHANGE } from "../constants/diffColors"
import { groupedNavigation } from "../constants/theme"
import { compareRepoBranches } from "../api/githubApi"
import type { GitHubBranchCompare } from "../types/github"
import { AvatarView } from "../components/AvatarView"
import { DiffViewer } from "../components/DiffViewer"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { CommitDetailPage } from "./CommitDetailPage"
import { parseUnifiedPatchToFileDiff } from "../utils/patchDiff"
import { commitTitle, relativeTime, shortOid } from "../utils/format"
import { resolvedGitAuthorAvatarUrl } from "../utils/github"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function statusSummary(res: GitHubBranchCompare): string {
  switch (res.status) {
    case "identical": return "两个引用完全一致，无差异"
    case "ahead": return `领先 ${res.aheadBy} 个提交`
    case "behind": return `落后 ${res.behindBy} 个提交`
    case "diverged": return `已分叉（领先 ${res.aheadBy} · 落后 ${res.behindBy}）`
    default: return res.status
  }
}

export function RefComparePage({
  fullName,
  refs,
  initialBase,
  initialHead,
}: {
  fullName: string
  refs: string[]
  initialBase: string
  initialHead: string
}) {
  const [baseRef, setBaseRef] = useState(initialBase || refs[0] || "main")
  const [headRef, setHeadRef] = useState(initialHead || refs[1] || refs[0] || "main")
  const [mode, setMode] = useState<"commits" | "changes">("commits")
  const [result, setResult] = useState<GitHubBranchCompare | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)

  async function load(base: string, head: string) {
    if (!base || !head) return
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const next = await compareRepoBranches(fullName, base, head)
      if (aliveRef.current && seq === seqRef.current) setResult(next)
    } catch (e: any) {
      if (aliveRef.current && seq === seqRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current && seq === seqRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    setBaseRef(initialBase || refs[0] || "main")
    setHeadRef(initialHead || refs[1] || refs[0] || "main")
  }, [initialBase, initialHead])

  useEffect(() => {
    aliveRef.current = true
    void load(baseRef, headRef)
    return () => {
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, baseRef, headRef])

  const compareFiles = result?.files ?? []
  const parsedDiffs = useMemo(
    () => compareFiles.map((f) => ({ file: f, diff: parseUnifiedPatchToFileDiff(f) })),
    [result]
  )

  return (
    <List
      navigationTitle="分支 / 标签对比"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={() => load(baseRef, headRef)}
    >
      <Section header={<Text>对比范围（base ... head）</Text>}>
        <Picker title="基线（Base）" value={baseRef} onChanged={setBaseRef}>
          {refs.map((r) => (
            <Text key={`base-${r}`} tag={r}>{r}</Text>
          ))}
        </Picker>
        <Picker title="对比目标（Head）" value={headRef} onChanged={setHeadRef}>
          {refs.map((r) => (
            <Text key={`head-${r}`} tag={r}>{r}</Text>
          ))}
        </Picker>
        <Button
          title="互换 Base 与 Head"
          systemImage="arrow.up.arrow.down"
          action={() => {
            const b = baseRef
            setBaseRef(headRef)
            setHeadRef(b)
          }}
        />
      </Section>

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>对比失败：{error}</Text>
        </Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在对比差异…</Text>
          </HStack>
        </Section>
      ) : result ? (
        <>
          <Section header={<Text>对比结果</Text>}>
            {result.filesPartial || result.commits.length < result.totalCommits ? (
              <VStack alignment="leading" spacing={6}>
                {result.commits.length < result.totalCommits ? (
                  <Text>提交仅加载 {result.commits.length}/{result.totalCommits} 条</Text>
                ) : null}
                {result.filesPartial ? <Text>文件列表可能不完整，增删统计仅含已返回文件。</Text> : null}
                <Button title="在 GitHub 核对完整对比" action={() => {
                  void Safari.openURL(`https://github.com/${fullName}/compare/${encodeURIComponent(baseRef)}...${encodeURIComponent(headRef)}`)
                }} />
              </VStack>
            ) : null}
            <Text font={14} fontWeight="medium" foregroundStyle={COLOR_LABEL}>
              {statusSummary(result)}
            </Text>
            <HStack alignment="center" spacing={10}>
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                共 {result.totalCommits} 个提交 · {result.filesPartial ? "已返回" : ""}{compareFiles.length} 个改动文件
              </Text>
              <Spacer />
              <Text font="caption" foregroundStyle={CHANGE.added}>
                +{compareFiles.reduce((s, f) => s + f.additions, 0)}
              </Text>
              <Text font="caption" foregroundStyle={CHANGE.removed}>
                -{compareFiles.reduce((s, f) => s + f.deletions, 0)}
              </Text>
            </HStack>
          </Section>

          <Section>
            <FilledSegmentedControl
              value={mode}
              options={[
                { value: "commits" as const, title: `提交（${result.commits.length}）` },
                { value: "changes" as const, title: `文件 Diff（${compareFiles.length}）` },
              ]}
              onChanged={setMode}
            />
          </Section>

          {mode === "commits" ? (
            <Section header={<Text>相差提交</Text>}>
              {result.commits.length === 0 ? (
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>没有新增提交</Text>
              ) : (
                result.commits.map((c) => (
                  <NavigationLink
                    key={c.sha}
                    destination={<CommitDetailPage fullName={fullName} sha={c.sha} />}
                  >
                    <VStack alignment="leading" spacing={3} padding={{ vertical: 2 }}>
                      <Text font={14} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={2}>
                        {commitTitle(c.message) || "(无提交信息)"}
                      </Text>
                      <HStack alignment="center" spacing={6}>
                        <AvatarView
                          url={resolvedGitAuthorAvatarUrl(c.authorEmail, c.authorAvatarUrl)}
                          size={14}
                        />
                        <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                          {c.authorLogin || c.authorName} · {relativeTime(c.date)}
                        </Text>
                        <Spacer />
                        <Text font={11} fontDesign="monospaced" foregroundStyle={COLOR_ACCENT}>
                          {shortOid(c.sha)}
                        </Text>
                      </HStack>
                    </VStack>
                  </NavigationLink>
                ))
              )}
            </Section>
          ) : parsedDiffs.length === 0 ? (
            <Section>
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>{result.filesPartial ? "文件差异未返回" : "无文件差异"}</Text>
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
                    {file.additions > 0 ? <Text font="caption" foregroundStyle={CHANGE.added}>+{file.additions}</Text> : null}
                    {file.deletions > 0 ? <Text font="caption" foregroundStyle={CHANGE.removed}>-{file.deletions}</Text> : null}
                  </HStack>
                }
              >
                {diff.binary ? (
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>二进制文件变更</Text>
                ) : diff.lines.length === 0 ? (
                  <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                    {diff.truncated ? "改动过大，GitHub API 省略了补丁" : "无文本行差异"}
                  </Text>
                ) : (
                  <DiffViewer diff={diff} compact />
                )}
              </Section>
            ))
          )}
        </>
      ) : null}
    </List>
  )
}

export default RefComparePage
