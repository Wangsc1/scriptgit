/**
 * pages/ComparePage.tsx - 远端分支/引用 Compare 差异对比页（v2.0）
 *
 * 调用 GitHub Compare API（base...head），使用原生液态玻璃分段栏切换「文件差异 / 提交记录」。
 */

import {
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
import { compareRepoRefs } from "../api/githubApi"
import type { GitHubCompareResult } from "../types/github"
import { FilledSegmentedControl } from "../components/FilledSegmentedControl"
import { DiffViewer } from "../components/DiffViewer"
import { CommitDetailPage } from "./CommitDetailPage"
import { parseUnifiedPatchToFileDiff } from "../utils/patchDiff"
import { commitTitle, relativeTime, shortOid } from "../utils/format"
import {
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

export function ComparePage({
  fullName,
  branches,
  initialBase,
  initialHead,
}: {
  fullName: string
  branches: string[]
  initialBase: string
  initialHead: string
}) {
  const [base, setBase] = useState(initialBase || branches[0] || "")
  const [head, setHead] = useState(initialHead || branches[1] || branches[0] || "")
  const [tab, setTab] = useState<"files" | "commits">("files")
  const [result, setResult] = useState<GitHubCompareResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)

  async function runCompare(b = base, h = head) {
    if (!b || !h) return
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await compareRepoRefs(fullName, b, h)
      if (seq === seqRef.current) setResult(res)
    } catch (e: any) {
      if (seq === seqRef.current) {
        setError(String(e?.message || e))
        setResult(null)
      }
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    void runCompare(base, head)
  }, [base, head])

  const parsedFiles = useMemo(
    () => (result ? result.files.map((f) => ({ file: f, diff: parseUnifiedPatchToFileDiff(f) })) : []),
    [result]
  )

  return (
    <List
      navigationTitle="对比分支差异"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      refreshable={() => runCompare(base, head)}
    >
      <Section header={<Text>选择对比分支（base ← head）</Text>}>
        <Picker title="基线分支 (base)" value={base} onChanged={setBase}>
          {branches.map((name) => <Text key={name} tag={name}>{name}</Text>)}
        </Picker>
        <Picker title="对比分支 (head)" value={head} onChanged={setHead}>
          {branches.map((name) => <Text key={name} tag={name}>{name}</Text>)}
        </Picker>
      </Section>

      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>对比失败：{error}</Text>
        </Section>
      ) : loading ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在对比 {base}...{head}…</Text>
          </HStack>
        </Section>
      ) : result ? (
        <>
          <Section>
            <HStack alignment="center" spacing={10}>
              <Text font="subheadline" foregroundStyle={COLOR_LABEL}>
                状态：{result.status === "identical" ? "完全一致" : result.status === "ahead" ? `领先 ${result.aheadBy} 提交` : result.status === "behind" ? `落后 ${result.behindBy} 提交` : `领先 ${result.aheadBy} / 落后 ${result.behindBy}`}
              </Text>
              <Spacer />
              <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                {result.files.length} 个文件 · {result.totalCommits} 次提交
              </Text>
            </HStack>
          </Section>

          <Section>
            <FilledSegmentedControl
              value={tab}
              options={[
                { value: "files" as const, title: `文件差异（${result.files.length}）` },
                { value: "commits" as const, title: `提交（${result.commits.length}）` },
              ]}
              onChanged={setTab}
            />
          </Section>

          {tab === "files" ? (
            parsedFiles.length === 0 ? (
              <Section>
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>两个分支之间没有文件差异</Text>
              </Section>
            ) : (
              parsedFiles.map(({ file, diff }) => (
                <Section
                  key={file.filename}
                  header={
                    <HStack alignment="center" spacing={6}>
                      <Text font="caption" foregroundStyle={COLOR_LABEL} lineLimit={1}>{file.filename}</Text>
                      <Spacer />
                      {file.additions > 0 ? <Text font="caption" foregroundStyle={COLOR_GREEN}>+{file.additions}</Text> : null}
                      {file.deletions > 0 ? <Text font="caption" foregroundStyle={COLOR_RED}>-{file.deletions}</Text> : null}
                    </HStack>
                  }
                >
                  {diff.binary ? (
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>二进制文件变更</Text>
                  ) : diff.lines.length === 0 ? (
                    <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>改动过大或无文本行差异</Text>
                  ) : (
                    <DiffViewer diff={diff} compact />
                  )}
                </Section>
              ))
            )
          ) : (
            <Section>
              {result.commits.length === 0 ? (
                <Text foregroundStyle={COLOR_SECONDARY_LABEL}>无新增提交</Text>
              ) : (
                result.commits.map((c) => (
                  <NavigationLink key={c.sha} destination={<CommitDetailPage fullName={fullName} sha={c.sha} />}>
                    <VStack alignment="leading" spacing={3} padding={{ vertical: 2 }}>
                      <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={2}>
                        {commitTitle(c.message)}
                      </Text>
                      <Text font="caption2" foregroundStyle={COLOR_SECONDARY_LABEL}>
                        {c.authorLogin || c.authorName} · {c.date ? relativeTime(c.date) : ""} · {shortOid(c.sha)}
                      </Text>
                    </VStack>
                  </NavigationLink>
                ))
              )}
            </Section>
          )}
        </>
      ) : null}
    </List>
  )
}
