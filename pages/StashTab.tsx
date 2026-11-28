/**
 * pages/StashTab.tsx - Stash 独立 Tab
 *
 * 展示 Stash 列表，支持保存当前改动（含未暂存）、点进查看改动文件、应用和删除。
 */

import { Section, Text, HStack, VStack, ZStack, RoundedRectangle, Spacer, Button, Image, NavigationLink } from "scripting"
import type { StashEntry, FileChange } from "../types/git"
import {
  COLOR_LABEL,
  COLOR_PURPLE,
  COLOR_SECONDARY_LABEL,
  COLOR_ACCENT,
} from "../constants/colors"
import { CommitDetailPage } from "./CommitDetailPage"

const STASH_ICON_BG = {
  light: "rgba(175, 82, 222, 0.12)",
  dark: "rgba(191, 90, 242, 0.22)",
} as const
const STASH_EMPTY_BG = {
  light: "rgba(142, 142, 147, 0.10)",
  dark: "rgba(142, 142, 147, 0.18)",
} as const

export function StashTab({
  bookmarkName,
  changes,
  stashes,
  loading,
  committing,
  stagingBusy,
  stashBusy,
  mergeInProgress,
  onCreateStash,
  onApplyStash,
  onDropStash,
}: {
  bookmarkName: string
  changes: FileChange[]
  stashes: StashEntry[]
  loading: boolean
  committing: boolean
  stagingBusy: boolean
  stashBusy: boolean
  mergeInProgress: boolean
  onCreateStash: () => void
  onApplyStash: (entry: StashEntry) => void
  onDropStash: (entry: StashEntry) => void
}) {
  const worktreeBusy = stagingBusy || stashBusy
  // 无改动时禁用，但仍显示，与改动 Tab 的「全部暂存」一致；合并中禁止保存/应用
  const saveDisabled =
    loading || worktreeBusy || committing || mergeInProgress || changes.length === 0
  const saveTint = saveDisabled ? COLOR_SECONDARY_LABEL : COLOR_ACCENT

  return (
    <Section
      header={
        <HStack alignment="center">
          <Text>Stash{stashes.length > 0 ? `（${stashes.length}）` : ""}</Text>
          <Spacer />
          <Button action={onCreateStash} disabled={saveDisabled} tint={saveTint}>
            <HStack alignment="center" spacing={4}>
              <Image
                systemName="archivebox"
                font="caption"
                foregroundStyle={saveTint}
              />
              <Text font="caption" foregroundStyle={saveTint}>
                {stashBusy ? "处理中…" : "保存"}
              </Text>
            </HStack>
          </Button>
        </HStack>
      }
      footer={
        <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
          保存会包含已暂存与未暂存改动（含未跟踪文件）。点进条目可查看改动文件。
        </Text>
      }
    >
      {stashes.length === 0 ? (
        <VStack alignment="center" spacing={8} padding={{ vertical: 16 }} frame={{ maxWidth: Infinity }}>
          <ZStack
            alignment="center"
            frame={{ width: 40, height: 40 }}
            background={<RoundedRectangle cornerRadius={11} fill={STASH_EMPTY_BG} />}
            fixedSize
          >
            <Image systemName="archivebox" font={17} foregroundStyle={COLOR_SECONDARY_LABEL} />
          </ZStack>
          <Text font={14} foregroundStyle={COLOR_SECONDARY_LABEL}>没有 Stash</Text>
        </VStack>
      ) : (
        stashes.map((entry) => {
          const row = (
            <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
              <ZStack
                alignment="center"
                frame={{ width: 30, height: 30 }}
                background={<RoundedRectangle cornerRadius={8} fill={STASH_ICON_BG} />}
                fixedSize
              >
                <Image systemName="archivebox.fill" font={13} foregroundStyle={COLOR_PURPLE || COLOR_ACCENT} />
              </ZStack>
              <VStack alignment="leading" spacing={2}>
                <Text font={15} fontWeight="medium" foregroundStyle={COLOR_LABEL || "label"} lineLimit={2}>
                  {entry.message}
                </Text>
                {entry.oid ? (
                  <Text font={{ name: "Menlo", size: 11 }} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>
                    stash@{`{${entry.index}}`} · {entry.oid.slice(0, 7)}
                  </Text>
                ) : null}
              </VStack>
            </HStack>
          )
          return (
            <HStack
              key={entry.index}
              alignment="center"
              trailingSwipeActions={{
                allowsFullSwipe: false,
                actions: [
                  <Button
                    title="应用"
                    tint="systemBlue"
                    action={() => onApplyStash(entry)}
                    disabled={worktreeBusy || mergeInProgress}
                  />,
                  <Button
                    title="删除"
                    tint="systemRed"
                    action={() => onDropStash(entry)}
                    disabled={worktreeBusy}
                  />,
                ],
              }}
            >
              {entry.oid ? (
                <NavigationLink
                  destination={
                    <CommitDetailPage
                      bookmarkName={bookmarkName}
                      oid={entry.oid}
                      title="Stash 详情"
                    />
                  }
                >
                  {row}
                </NavigationLink>
              ) : (
                row
              )}
            </HStack>
          )
        })
      )}
    </Section>
  )
}
