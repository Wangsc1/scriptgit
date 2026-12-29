import {
  TabView,
  VStack,
  Image,
  Text,
  ImageRenderer,
  useEffect,
  useState,
  useColorScheme,
  type VirtualNode,
} from "scripting"
import { CHANGE } from "../constants/diffColors"

/** 缓存已光栅化的改动统计 UIImage，避免输入过程中重复调用原生 ImageRenderer */
const renderedTabImageCache = new Map<string, UIImage>()
let cachedRendererRef: unknown = null

function readCachedTabImage(stamp: string): UIImage | undefined {
  const current = typeof ImageRenderer !== "undefined" ? ImageRenderer : null
  if (current !== cachedRendererRef) {
    cachedRendererRef = current
    renderedTabImageCache.clear()
  }
  return renderedTabImageCache.get(stamp)
}

function writeCachedTabImage(stamp: string, image: UIImage): void {
  if (renderedTabImageCache.has(stamp)) renderedTabImageCache.delete(stamp)
  renderedTabImageCache.set(stamp, image)
  while (renderedTabImageCache.size > 32) {
    const oldest = renderedTabImageCache.keys().next().value
    if (oldest === undefined) break
    renderedTabImageCache.delete(oldest)
  }
}

/**
 * 系统原生底部页签：编辑后在下方展示「原内容」与「改动项 (-X +Y)」。
 * 数字由 Text 光栅化为原色 UIImage，保留语义橙色并复用缓存避免打字卡顿。
 */
export function FileChangeSwitcher({
  selection,
  content,
  changes,
  disabled,
  modified,
  stats,
}: {
  stats: { added: number; deleted: number } | null
  selection: Observable<number>
  content: VirtualNode
  changes: VirtualNode
  disabled: boolean
  modified: boolean
}) {
  const scheme = useColorScheme()
  const hasCounts = Boolean(modified && stats && (stats.added > 0 || stats.deleted > 0))
  const label = hasCounts && stats ? `-${stats.deleted} +${stats.added}` : ""
  const stamp = hasCounts ? `${scheme}:${label}` : ""
  const cachedImage = stamp ? readCachedTabImage(stamp) : undefined
  const [rendered, setRendered] = useState<{ stamp: string; image: UIImage } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!stamp) {
      setFailed(false)
      return
    }
    if (readCachedTabImage(stamp)) {
      setFailed(false)
      return
    }
    let alive = true
    setFailed(false)
    if (typeof ImageRenderer === "undefined" || typeof ImageRenderer.toUIImage !== "function") {
      setFailed(true)
      return
    }
    ImageRenderer.toUIImage(
      <Text
        font={{ name: "Menlo", size: 13 }}
        fontWeight="semibold"
        foregroundStyle={CHANGE.modified}
        padding={{ horizontal: 2, vertical: 3 }}
      >
        {label}
      </Text>
    )
      .then((image: UIImage) => {
        const original = image.withTintColor(CHANGE.modified, "alwaysOriginal")
        if (!original) throw new Error("无法生成原色改动数量")
        writeCachedTabImage(stamp, original)
        if (alive) setRendered({ stamp, image: original })
      })
      .catch((e: unknown) => {
        console.warn("改动数量标签渲染失败: " + String(e))
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [stamp])

  // 只切换内层标签栏的可见性，不卸载承载草稿和输入焦点的 WebView。
  useEffect(() => {
    if (!modified && selection.value !== 0) selection.setValue(0)
  }, [modified, selection])

  const tabImage = cachedImage ?? (rendered?.stamp === stamp ? rendered.image : null)

  return (
    <TabView
      tabIndex={modified ? selection.value : 0}
      onTabIndexChanged={(value: number) => { if (modified) selection.setValue(value) }}
      disabled={disabled}
      background={{ light: "white", dark: "#242424" }}
      ignoresSafeArea={{ regions: "all", edges: "bottom" }}
      toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["tabBar"] }}
    >
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        tag={0}
        tabBarVisibility={modified ? "visible" : "hidden"}
        ignoresSafeArea={{ regions: "all", edges: "bottom" }}
        toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["tabBar"] }}
        tabItem={
          <VStack>
            <Image systemName="doc.text" />
            <Text>原内容</Text>
          </VStack>
        }
      >
        {content}
      </VStack>
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        tag={1}
        tabBarVisibility={modified ? "visible" : "hidden"}
        ignoresSafeArea={{ regions: "all", edges: "bottom" }}
        toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["tabBar"] }}
        tabItem={
          <VStack>
            {tabImage ? (
              <Image image={tabImage} renderingMode="original" foregroundStyle={CHANGE.modified} />
            ) : (
              <Image systemName="plus.forwardslash.minus" />
            )}
            <Text>{failed && label ? `改动项 ${label}` : "改动项"}</Text>
          </VStack>
        }
      >
        {changes}
      </VStack>
    </TabView>
  )
}
