/**
 * pages/ReleasesPage.tsx - 仓库 Releases 与发布说明页（v2.0）
 */

import {
  Button,
  Capsule,
  HStack,
  Image,
  List,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { listRepoReleases } from "../api/githubApi"
import type { GitHubRelease } from "../types/github"
import { AvatarView } from "../components/AvatarView"
import { GitHubMarkdown } from "../components/GitHubMarkdown"
import { ImageViewer } from "../components/ImageViewer"
import { toastContent } from "../components/Toast"
import { useToast } from "../hooks/useToast"
import { formatBytes, relativeTime } from "../utils/format"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

const TAG_BG = {
  green: { light: "rgba(52, 199, 89, 0.13)", dark: "rgba(48, 209, 88, 0.22)" },
  orange: { light: "rgba(255, 149, 0, 0.13)", dark: "rgba(255, 159, 10, 0.22)" },
  gray: { light: "rgba(142, 142, 147, 0.12)", dark: "rgba(142, 142, 147, 0.22)" },
} as const

function ReleaseBadge({ text, fgColor, bgColor }: { text: string; fgColor: string; bgColor: { light: string; dark: string } }) {
  return (
    <ZStack alignment="center" background={<Capsule fill={bgColor} />} fixedSize>
      <Text font={10} fontWeight="semibold" foregroundStyle={fgColor as any} padding={{ horizontal: 7, vertical: 2 }}>
        {text}
      </Text>
    </ZStack>
  )
}

export function ReleasesPage({ fullName }: { fullName: string }) {
  const { toastState, showToast, handleToastChanged, toastPresented } = useToast()
  const [releases, setReleases] = useState<GitHubRelease[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<string | null>(null)
  const aliveRef = useRef(true)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await listRepoReleases(fullName, 1, 30)
      if (aliveRef.current) setReleases(res.releases)
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => { aliveRef.current = false }
  }, [fullName])

  return (
    <List
      navigationTitle="Releases"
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
      fullScreenCover={
        previewImage
          ? {
              isPresented: true,
              onChanged: (presented: boolean) => { if (!presented) setPreviewImage(null) },
              content: <ImageViewer key={previewImage} url={previewImage} onClose={() => setPreviewImage(null)} />,
            }
          : undefined
      }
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
              <Text font={16} fontWeight="semibold" foregroundStyle={COLOR_LABEL}>
                {rel.name || rel.tagName}
              </Text>
              <HStack alignment="center" spacing={5}>
                <AvatarView url={rel.author.avatarUrl} size={16} />
                <Text font="caption" foregroundStyle={COLOR_SECONDARY_LABEL}>
                  {rel.author.login} · {rel.publishedAt ? relativeTime(rel.publishedAt) : ""}
                </Text>
              </HStack>
              {rel.body ? (
                <GitHubMarkdown
                  markdown={rel.body}
                  fullName={fullName}
                  onImageTap={setPreviewImage}
                />
              ) : null}
            </VStack>
            {rel.assets.map((asset) => (
              <Button
                key={asset.id}
                action={async () => {
                  await Pasteboard.setString(asset.browserDownloadUrl)
                  showToast(`已复制 ${asset.name} 下载链接`, "success")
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
                  <Image systemName="doc.on.doc" font={12} foregroundStyle={COLOR_SECONDARY_LABEL} />
                </HStack>
              </Button>
            ))}
          </Section>
        ))
      )}
    </List>
  )
}
