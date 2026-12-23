/**
 * pages/FileBlamePage.tsx - 单文件逐行 Blame 归属追溯页（v2.60）
 *
 * 通过 GitHub GraphQL Blame 接口按提交块展示起止行号、作者、时间、提交说明与代码片段，
 * 点击任意提交块可直达 CommitDetailPage 查看该次提交的完整变更。
 */

import {
  Button,
  Capsule,
  HStack,
  List,
  NavigationLink,
  ProgressView,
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
import { getRepoFileBlame } from "../api/githubApi"
import type { GitHubBlameRange } from "../types/github"
import { AvatarView } from "../components/AvatarView"
import { CommitDetailPage } from "./CommitDetailPage"
import { relativeTime, shortOid } from "../utils/format"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_LABEL,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
  COLOR_TERTIARY_LABEL,
} from "../constants/colors"

export function FileBlamePage({
  fullName,
  refName,
  filePath,
  fileText,
}: {
  fullName: string
  refName: string
  filePath: string
  fileText: string | null
}) {
  const [ranges, setRanges] = useState<GitHubBlameRange[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)

  const lines = useMemo(() => (fileText != null ? fileText.split("\n") : []), [fileText])

  async function loadBlame() {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const list = await getRepoFileBlame(fullName, refName, filePath)
      if (!aliveRef.current || seq !== seqRef.current) return
      setRanges(list)
    } catch (e: any) {
      if (aliveRef.current && seq === seqRef.current) {
        setError(String(e?.message || e || "读取 Blame 失败"))
      }
    } finally {
      if (aliveRef.current && seq === seqRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void loadBlame()
    return () => {
      aliveRef.current = false
      seqRef.current++
    }
  }, [fullName, refName, filePath])

  const fileName = filePath.split("/").pop() || filePath

  return (
    <List
      navigationTitle={`Blame · ${fileName}`}
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={loadBlame}
    >
      <Section
        header={
          <HStack alignment="center">
            <Text textCase={null}>{filePath}</Text>
            <Spacer />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              {refName}
            </Text>
          </HStack>
        }
      >
        {loading ? (
          <HStack spacing={8} padding={{ vertical: 4 }}>
            <ProgressView />
            <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
              正在加载逐行提交归属…
            </Text>
          </HStack>
        ) : error ? (
          <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
            <Text font={13} foregroundStyle={COLOR_RED}>{error}</Text>
            <Button title="重试" action={() => void loadBlame()} />
          </VStack>
        ) : ranges.length === 0 ? (
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无 Blame 归属信息</Text>
        ) : (
          ranges.map((r, idx) => {
            const lineLabel =
              r.startingLine === r.endingLine
                ? `L${r.startingLine}`
                : `L${r.startingLine}–${r.endingLine}`
            const startIdx = Math.max(0, r.startingLine - 1)
            const endIdx = Math.min(lines.length, r.endingLine)
            const snippetLines = lines.slice(startIdx, Math.min(endIdx, startIdx + 10))
            const omittedCount = Math.max(0, endIdx - startIdx - snippetLines.length)

            return (
              <NavigationLink
                key={`${r.sha}-${r.startingLine}-${idx}`}
                destination={<CommitDetailPage fullName={fullName} sha={r.sha} />}
              >
                <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity" }}>
                    <ZStack alignment="center" background={<Capsule fill={SOFT_BG.blue} />} fixedSize>
                      <Text
                        font={{ name: "Menlo", size: 10 }}
                        fontWeight="semibold"
                        foregroundStyle={COLOR_ACCENT}
                        padding={{ horizontal: 6, vertical: 2 }}
                      >
                        {lineLabel}
                      </Text>
                    </ZStack>
                    <AvatarView url={r.authorAvatarUrl} size={16} />
                    <Text font={12} fontWeight="medium" foregroundStyle={COLOR_LABEL} lineLimit={1}>
                      {r.authorLogin || r.authorName}
                    </Text>
                    <Spacer />
                    <Text font={{ name: "Menlo", size: 10 }} foregroundStyle={COLOR_TERTIARY_LABEL}>
                      {shortOid(r.sha)}
                    </Text>
                    {r.committedDate ? (
                      <Text font={11} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                        {relativeTime(r.committedDate)}
                      </Text>
                    ) : null}
                  </HStack>

                  {r.messageHeadline ? (
                    <Text font={12.5} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                      {r.messageHeadline}
                    </Text>
                  ) : null}

                  {snippetLines.length > 0 ? (
                    <VStack
                      alignment="leading"
                      spacing={1.5}
                      padding={{ horizontal: 8, vertical: 6 }}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      background={SOFT_BG.tile}
                      clipShape={{ type: "rect", cornerRadius: 8, style: "continuous" }}
                    >
                      {snippetLines.map((code, offset) => (
                        <HStack key={`ln-${startIdx + offset}`} alignment="top" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                          <Text
                            font={{ name: "Menlo", size: 10 }}
                            foregroundStyle={COLOR_TERTIARY_LABEL}
                            frame={{ width: 28, alignment: "trailing" }}
                          >
                            {String(startIdx + offset + 1)}
                          </Text>
                          <Text
                            font={{ name: "Menlo", size: 10.5 }}
                            foregroundStyle={COLOR_LABEL}
                            lineLimit={1}
                            frame={{ maxWidth: "infinity", alignment: "leading" }}
                          >
                            {code || " "}
                          </Text>
                        </HStack>
                      ))}
                      {omittedCount > 0 ? (
                        <Text font={10} foregroundStyle={COLOR_TERTIARY_LABEL} padding={{ leading: 34 }}>
                          … 还有 {omittedCount} 行同属此提交
                        </Text>
                      ) : null}
                    </VStack>
                  ) : null}
                </VStack>
              </NavigationLink>
            )
          })
        )}
      </Section>
    </List>
  )
}
