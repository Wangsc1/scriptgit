import { VStack, Text, ProgressView, WebView, useEffect, useState } from "scripting"
import type { LocalCodeEditorController } from "../services/localCodeEditor"

/** The parent owns saving and disposal. Tab unmounts only detach listeners. */
export function LocalCodeEditor({ controller, onBack }: {
  controller: LocalCodeEditorController
  onBack?: () => void | Promise<void>
}) {
  const [, refresh] = useState(0)
  function startOnWebAppear() {
    // Start only after the first-frame, stable native WebView is visible.
    // Reappearances reuse the page and draft; start() is idempotent.
    void controller.start()
  }
  useEffect(() => {
    let mounted = true
    const unsubscribe = controller.subscribe(() => { if (mounted) refresh(value => value + 1) })
    // Appearance may precede effect subscription.
    refresh(value => value + 1)
    return () => { mounted = false; unsubscribe() }
  }, [controller])
  useEffect(() => controller.attachBack(onBack), [controller, onBack])
  // 延伸至键盘及底部安全区：保持编辑器与半透明键盘底色完全一致，且收起键盘时不触发容器二次缩放卡顿；
  // 键盘遮挡由 WebView 内 visualViewport 动态补偿滚动底距。
  return <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity", minHeight: 1 }}
    background={{ light: "white", dark: "#242424" }} ignoresSafeArea={{ regions: "all", edges: "bottom" }}>
    {/* Keep the native child first and unconditional across loading/error changes. */}
    <WebView key="local-code-webview" controller={controller.webController}
      onAppear={startOnWebAppear}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", minHeight: 1 }}
      background={{ light: "white", dark: "#242424" }} ignoresSafeArea={{ regions: "all", edges: "bottom" }} />
    {controller.phase === "idle" || controller.phase === "loading" ? <VStack spacing={6} padding={12}>
      <ProgressView /><Text font="caption">正在加载本地编辑器…</Text>
    </VStack> : null}
    {controller.error ? <Text font="caption" foregroundStyle="label" padding={8}>
      {controller.error}
    </Text> : null}
  </VStack>
}
