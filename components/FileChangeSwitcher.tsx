import { Button, Capsule, HStack, Image, Text, VStack, ZStack, useEffect, type VirtualNode } from "scripting"
import { CHANGE } from "../constants/diffColors"
import { BRANCH } from "../constants/theme"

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
  const showingDiff = modified && selection.value === 1
  useEffect(() => {
    if (!modified && selection.value !== 0) selection.setValue(0)
  }, [modified, selection])

  // WebView 始终在第一层；没有改动时不创建任何标签栏或玻璃背景。
  return (
    <ZStack alignment="bottom" frame={{ maxWidth: "infinity", maxHeight: "infinity" }} disabled={disabled}>
      <VStack spacing={0} opacity={showingDiff ? 0 : 1} disabled={disabled || showingDiff}>
        {content}
      </VStack>
      {showingDiff ? changes : null}
      {modified ? (
        <VStack padding={{ bottom: 30 }}>
          <HStack spacing={0} padding={4} background={
            <Capsule fill={BRANCH.glass} glassEffect={{ type: "rect", cornerRadius: 30 }} />
          }>
            {[0, 1].map(index => (
              <Button key={index} buttonStyle="plain" action={() => {
                if (index !== selection.value) {
                  if (index === 1 && typeof Keyboard !== "undefined") Keyboard.hide()
                  selection.setValue(index)
                }
              }}>
                <VStack spacing={2} frame={{ width: 90, height: 48 }} foregroundStyle={BRANCH.ink}
                  contentShape={{ kind: "interaction", shape: "rect" }}
                  background={index === selection.value ? <Capsule fill={BRANCH.wash} /> : undefined}>
                  {index === 1 && stats ? (
                    <Text font={13} fontDesign="monospaced" foregroundStyle={CHANGE.modified} lineLimit={1} minimumScaleFactor={0.65}>
                      {`-${stats.deleted} +${stats.added}`}
                    </Text>
                  ) : <Image systemName={index === 0 ? "doc.text" : "plus.forwardslash.minus"} font={19} />}
                  <Text font={11} fontWeight="medium">{index === 0 ? "原内容" : "改动项"}</Text>
                </VStack>
              </Button>
            ))}
          </HStack>
        </VStack>
      ) : null}
    </ZStack>
  )
}
