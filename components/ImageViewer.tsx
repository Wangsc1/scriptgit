import {
  Button,
  Image,
  ProgressView,
  Rectangle,
  RoundedRectangle,
  VStack,
  WebView,
  ZStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"

// Local-only canvas follows the system appearance: slightly gray off-white by
// day, dark gray (page background) by night. Native layers use the dynamic pair; the WebView page
// mirrors it with prefers-color-scheme so no layer shows a different color.
export const LOCAL_IMAGE_BACKGROUND_LIGHT = "#F8F8F8"
export const LOCAL_IMAGE_BACKGROUND_DARK = "#1C1C1C"
export const LOCAL_IMAGE_BACKGROUND = { light: LOCAL_IMAGE_BACKGROUND_LIGHT, dark: LOCAL_IMAGE_BACKGROUND_DARK }

export function isSafeImageViewerUrl(url: string): boolean {
  const value = String(url || "").trim()
  if (!value) return false
  if (/^https?:\/\/[^\s"'<>]+$/i.test(value)) return true
  return /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon|heic|heif|tiff|avif|jp2);base64,[A-Za-z0-9+/=_-]+$/i.test(
    value
  )
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

// 图片查看器页面：缩放、双击放大与惯性平移交给 WebKit 原生处理
export function buildHTML(url: string, compactImage: boolean): string {
  const safeSrc = isSafeImageViewerUrl(url) ? escapeHtmlAttr(url.trim()) : ""
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=6, user-scalable=yes${compactImage ? ", viewport-fit=cover" : ""}">
<style>

  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: ${compactImage ? LOCAL_IMAGE_BACKGROUND_LIGHT : "#000"};
    -webkit-user-select: none;
    user-select: none;
  }
  ${compactImage ? `@media (prefers-color-scheme: dark) { html, body { background: ${LOCAL_IMAGE_BACKGROUND_DARK}; } .spinner { border-color: rgba(255, 255, 255, 0.25); border-top-color: rgba(255, 255, 255, 0.9); } .failed { color: #f2f2f7; } }` : ""}
  .stage {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    ${compactImage ? "box-sizing: border-box; padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);" : ""}
  }
  img {
    max-width: ${compactImage ? "80%" : "100%"};
    max-height: ${compactImage ? "60%" : "100%"};
    width: auto;
    height: auto;
    object-fit: contain;
    -webkit-touch-callout: none;
    ${compactImage ? "opacity: 0; background: transparent;" : "opacity: 1;"}
  }
  img.ready {
    opacity: 1;
  }
  .spinner {
    position: fixed;
    top: 50%;
    left: 50%;
    width: 32px;
    height: 32px;
    margin: -16px 0 0 -16px;
    border: 3px solid ${compactImage ? "rgba(0, 0, 0, 0.16)" : "rgba(255, 255, 255, 0.25)"};
    border-top-color: ${compactImage ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.9)"};
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  .spinner.hidden {
    display: none;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .failed {
    color: ${compactImage ? "#3c3c3c" : "#fff"};
    font: 15px -apple-system;
  }
</style>
</head>
<body>
<div class="stage" id="stage">
  ${safeSrc ? `<img id="photo" src="${safeSrc}" alt="">` : '<div class="failed">不支持的图片链接</div>'}
</div>
<div class="spinner" id="spinner"></div>
<script>
  var photo = document.getElementById("photo")
  var stage = document.getElementById("stage")
  var spinner = document.getElementById("spinner")

  function hideSpinner() {
    spinner.classList.add("hidden")
  }
  if (!photo) {
    hideSpinner()
    ${compactImage ? "requestAnimationFrame(function () { window.webkit.messageHandlers.imageReady.postMessage(null) })" : ""}
  } else {

  ${compactImage ? `// Ready is the decoded image + styled document, not loadHTML completion.
  var readySent = false
  function pageReady() {
    if (readySent) return
    readySent = true
    requestAnimationFrame(function () {
      window.webkit.messageHandlers.imageReady.postMessage(null)
    })
  }
  function showPhoto() {
    var decoded = typeof photo.decode === "function" ? photo.decode() : Promise.resolve()
    decoded.then(function () {
      hideSpinner()
      photo.classList.add("ready")
      pageReady()
    }, showError)
  }
  function showError() {
    hideSpinner()
    stage.innerHTML = '<div class="failed">图片加载失败</div>'
    pageReady()
  }
  if (photo.complete) {
    if (photo.naturalWidth > 0 || /^data:image\/svg\+xml/i.test(photo.src)) showPhoto()
    else showError()
  } else {
    photo.addEventListener("load", showPhoto)
    photo.addEventListener("error", showError)
  }
}
` : `  function showPhoto() {
    hideSpinner()
    photo.classList.add("ready")
  }
  function showError() {
    hideSpinner()
    stage.innerHTML = '<div class="failed">图片加载失败</div>'
  }

  // 缓存命中、SVG 就绪或已同步失败时 load/error 可能已错过，靠 complete 补一次
  if (photo.complete) {
    if (photo.naturalWidth > 0 || /^data:image\/svg\+xml/i.test(photo.src)) {
      showPhoto()
    } else {
      showError()
    }
  } else {
    photo.addEventListener("load", showPhoto)
    photo.addEventListener("error", showError)
  }
}
`}

  // 仅在未缩放且未发生位移时把单击视为关闭
  var startX = 0
  var startY = 0
  var multiTouch = false
  var pullClosed = false
  document.addEventListener("touchstart", function (event) {
    var touch = event.touches[0]
    multiTouch = event.touches.length > 1
    pullClosed = false
    startX = touch.clientX
    startY = touch.clientY
  }, { passive: true })
  ${compactImage ? `// 本地图片：未缩放时支持左边缘右滑返回，保留原有下拉关闭；多指/放大平移不关闭。
  document.addEventListener("touchmove", function (event) {
    if (event.touches.length > 1) { multiTouch = true; return }
    if (multiTouch || pullClosed) return
    var touch = event.touches[0]
    var dx = touch.clientX - startX
    var dy = touch.clientY - startY
    var scale = window.visualViewport ? window.visualViewport.scale : 1
    var edgeBack = startX <= 24 && dx >= 80 && dx > Math.abs(dy) * 1.5
    var pullDown = dy > 120 && Math.abs(dx) < dy * 0.5
    if (scale <= 1.01 && (edgeBack || pullDown)) {
      pullClosed = true
      window.webkit.messageHandlers.closeViewer.postMessage(null)
    }
  }, { passive: true })
  document.addEventListener("touchcancel", function () { multiTouch = true }, { passive: true })` : ""}

  document.addEventListener("touchend", function (event) {
    if (event.touches.length > 0) {
      return
    }
    var touch = event.changedTouches[0]
    ${compactImage ? `// Fast swipes may cross the threshold only in the final touchend sample.
    var dx = touch.clientX - startX
    var dy = touch.clientY - startY
    var scale = window.visualViewport ? window.visualViewport.scale : 1
    if (!pullClosed && !multiTouch && scale <= 1.01 &&
      ((startX <= 24 && dx >= 80 && dx > Math.abs(dy) * 1.5) || (dy > 120 && Math.abs(dx) < dy * 0.5))) {
      pullClosed = true
      window.webkit.messageHandlers.closeViewer.postMessage(null)
      return
    }` : ""}
    var moved = Math.abs(touch.clientX - startX) > 8 || Math.abs(touch.clientY - startY) > 8
    var zoomed = window.visualViewport && window.visualViewport.scale > 1.01
    if (pullClosed || multiTouch || moved || zoomed) {
      return
    }
    window.webkit.messageHandlers.closeViewer.postMessage(null)
  }, { passive: true })
</script>
</body>
</html>`
}

export function ImageViewer({
  url,
  onClose,
  compactImage = false,
  sessionId,
}: {
  url: string
  onClose: () => void
  /** 本地图片默认缩小，仍使用全屏及原有缩放/关闭；共享调用默认不变。 */
  compactImage?: boolean
  sessionId?: number
}) {
  const controller = useMemo(() => new WebViewController(), [url, compactImage, sessionId])
  const [webViewReady, setWebViewReady] = useState(false)
  const activeCtrlRef = useRef<WebViewController>(controller)
  activeCtrlRef.current = controller
  const disposedSetRef = useRef(new WeakSet<object>())
  const loadingSetRef = useRef(new WeakSet<object>())
  const loadedSetRef = useRef(new WeakSet<object>())
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  async function startLoad(targetCtrl: WebViewController = controller, allowRevealOnError = false) {
    const isStale = () =>
      disposedSetRef.current.has(targetCtrl as unknown as object) ||
      activeCtrlRef.current !== targetCtrl
    if (
      isStale() ||
      loadedSetRef.current.has(targetCtrl as unknown as object) ||
      loadingSetRef.current.has(targetCtrl as unknown as object)
    ) {
      return
    }
    loadingSetRef.current.add(targetCtrl as unknown as object)
    let closing = false
    try {
      ;(targetCtrl as any).shouldAllowRequest = async (req: { url?: string }) => {
        const target = String(req?.url || "").trim()
        if (!target) return true
        return /^(?:about:(?:blank|srcdoc)(?:[?#]|$)|applewebdata:|https?:|data:image\/)/i.test(target)
      }
      await targetCtrl.addScriptMessageHandler("closeViewer", () => {
        if (isStale() || closing) return
        closing = true
        onCloseRef.current()
      })
      if (compactImage && !isStale()) {
        await targetCtrl.addScriptMessageHandler("imageReady", () => {
          if (!isStale()) setWebViewReady(true)
        })
      }
      if (!isStale()) {
        await targetCtrl.loadHTML(buildHTML(url, compactImage), "about:blank")
        loadedSetRef.current.add(targetCtrl as unknown as object)
      }
      if (!isStale() && !compactImage) {
        setWebViewReady(true)
      }
    } catch {
      if (!isStale() && allowRevealOnError) setWebViewReady(true)
    } finally {
      loadingSetRef.current.delete(targetCtrl as unknown as object)
    }
  }

  useEffect(() => {
    const currentCtrl = controller
    setWebViewReady(false)
    // 主路径由 WebView.onAppear 触发；兜底定时器在仍未成功加载时重试并保证不永久转圈
    const fallbackTimer = setTimeout(() => {
      void startLoad(currentCtrl, true)
    }, 140)
    // 超时兜底：避免图片长时间无响应或 imageReady 未回调时 compactImage 永久转圈锁死
    const revealGuardTimer = setTimeout(() => {
      if (
        !disposedSetRef.current.has(currentCtrl as unknown as object) &&
        activeCtrlRef.current === currentCtrl
      ) {
        setWebViewReady(true)
      }
    }, 4500)

    return () => {
      clearTimeout(fallbackTimer)
      clearTimeout(revealGuardTimer)
      disposedSetRef.current.add(currentCtrl as unknown as object)
      currentCtrl.dispose()
    }
  }, [url, compactImage, sessionId, controller])

  return (
    <ZStack
      tabBarVisibility="hidden"
      alignment="topTrailing"
      frame={{ maxWidth: "infinity", maxHeight: "infinity", minHeight: 1 }}
      background={compactImage ? LOCAL_IMAGE_BACKGROUND : "black"}
      ignoresSafeArea={{ regions: "all", edges: "all" }}
    >
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", minHeight: 1 }}
        background={compactImage ? LOCAL_IMAGE_BACKGROUND : "black"}
        ignoresSafeArea={{ regions: "all", edges: "all" }}
      >
        <WebView
          key={`image-viewer-${sessionId ?? url}`}
          controller={controller}
          onAppear={() => void startLoad()}
          frame={{ maxWidth: "infinity", maxHeight: "infinity", minHeight: 1 }}
          background={compactImage ? LOCAL_IMAGE_BACKGROUND : "black"}
          opacity={compactImage && !webViewReady ? 0 : 1}
        />
      </VStack>
      {compactImage && !webViewReady ? (
        <Rectangle
          fill={LOCAL_IMAGE_BACKGROUND}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          onTapGesture={onClose}
        />
      ) : null}
      {webViewReady ? null : (
        <ZStack
          alignment="center"
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          onTapGesture={compactImage ? onClose : undefined}
        >
          <ProgressView progressViewStyle="circular" tint={compactImage ? undefined : "white"} />
        </ZStack>
      )}
      {!compactImage || !webViewReady ? (
        <Button buttonStyle="plain" action={onClose} padding={{ top: 56, trailing: 18 }}>
          <ZStack
            alignment="center"
            frame={{ width: 34, height: 34 }}
            background={<RoundedRectangle cornerRadius={17} fill="rgba(0,0,0,0.55)" />}
          >
            <Image systemName="xmark" font={14} fontWeight="semibold" foregroundStyle="white" />
          </ZStack>
        </Button>
      ) : null}
    </ZStack>
  )
}
