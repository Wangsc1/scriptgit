/**
 * pages/DiffPage.tsx - 单文件 diff 展示页
 *
 * 导航栏仅显示文件名；增删统计用顶部悬浮胶囊展示。
 */

import {
  List,
  Section,
  Text,
  HStack,
  ProgressView,
  useState,
  useEffect,
} from "scripting"
import { DiffViewer } from "../components/DiffViewer"
import { DiffStatsBar } from "../components/DiffStatsBar"
import { ImageViewer } from "../components/ImageViewer"
import { getFileDiff } from "../services/diffService"
import type { FileDiff } from "../services/diffService"
import { countDiffLines } from "../utils/commitChanges"
import { truncatePath } from "../utils/format"
import { COLOR_SECONDARY_LABEL } from "../constants/colors"

export function DiffPage({
  bookmarkName,
  filepath,
}: {
  bookmarkName: string
  filepath: string
}) {
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // 图片预览全屏查看（data URL）
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setDiff(null)
    setLoading(true)
    setError(null)
    getFileDiff(bookmarkName, filepath)
      .then((d) => {
        if (!cancelled) setDiff(d)
      })
      .catch((e: any) => {
        if (!cancelled) setError(String(e?.message || e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [bookmarkName, filepath])

  async function loadDiff() {
    setLoading(true)
    setError(null)
    try {
      const d = await getFileDiff(bookmarkName, filepath)
      setDiff(d)
    } catch (e: any) {
      setError(String(e?.message || e))
    } finally {
      setLoading(false)
    }
  }

  const title = truncatePath(filepath, 36)
  const stats = diff ? countDiffLines(diff) : null

  return (
    <List
      navigationTitle={title}
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility="hidden"
      listStyle="plain"
      refreshable={loadDiff}
      fullScreenCover={{
        isPresented: previewUrl != null,
        onChanged: (isPresented: boolean) => {
          if (!isPresented) setPreviewUrl(null)
        },
        content: previewUrl ? (
          <ImageViewer
            key={previewUrl}
            url={previewUrl}
            onClose={() => setPreviewUrl(null)}
          />
        ) : <></>,
      }}
      safeAreaInset={
        diff && stats
          ? {
              top: {
                spacing: 0,
                content: (
                  <DiffStatsBar
                    added={stats.added}
                    deleted={stats.deleted}
                    binary={diff.binary}
                    isNewFile={diff.added}
                    isDeletedFile={diff.deleted}
                  />
                ),
              },
            }
          : undefined
      }
    >
      {loading ? (
        <Section>
          <HStack spacing={10} alignment="center">
            <ProgressView />
            <Text font="callout" foregroundStyle={COLOR_SECONDARY_LABEL}>
              计算差异中…
            </Text>
          </HStack>
        </Section>
      ) : error ? (
        <Section>
          <Text font="callout" foregroundStyle={COLOR_SECONDARY_LABEL}>
            加载失败：{error}
          </Text>
        </Section>
      ) : diff ? (
        <Section>
          <DiffViewer diff={diff} onOpenImage={setPreviewUrl} />
        </Section>
      ) : null}
    </List>
  )
}
