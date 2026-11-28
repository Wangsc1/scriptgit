import { FilledSegmentedControl } from "./FilledSegmentedControl"
import { Button, HStack, Image, RoundedRectangle, Section, Spacer, Text, ZStack } from "scripting"
import type { LocalWorktreeFile } from "../services/gitService"
import type { CommitEntry, FileChange, StashEntry } from "../types/git"
import { COLOR_RED, COLOR_SECONDARY_LABEL } from "../constants/colors"
import { FilesTab } from "../pages/FilesTab"
import { HistoryTab } from "../pages/HistoryTab"
import { StashTab } from "../pages/StashTab"

const CONFLICT_BG = {
  light: "rgba(255, 59, 48, 0.12)",
  dark: "rgba(255, 69, 58, 0.22)",
} as const

export type RepoDetailTab = 0 | 1 | 2

export function MergeConflictSection({
  conflictCount,
  mutating,
  onOpen,
}: {
  conflictCount: number
  mutating: boolean
  onOpen: () => void
}) {
  const red = COLOR_RED || "systemRed"
  return (
    <Section
      header={<Text>合并冲突</Text>}
      footer={
        <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
          {conflictCount > 0
            ? `仍有 ${conflictCount} 个文件待解决`
            : "冲突已解决，请完成合并提交或中止合并"}
        </Text>
      }
    >
      <Button
        buttonStyle="plain"
        action={onOpen}
        disabled={mutating}
        frame={{ maxWidth: Infinity }}
      >
        <ZStack
          alignment="leading"
          frame={{ maxWidth: Infinity, alignment: "leading" }}
          background={<RoundedRectangle cornerRadius={10} fill={CONFLICT_BG} />}
        >
          <HStack
            alignment="center"
            spacing={10}
            padding={{ horizontal: 12, vertical: 10 }}
            frame={{ maxWidth: Infinity, alignment: "leading" }}
          >
            <Image
              systemName="exclamationmark.triangle.fill"
              font={15}
              foregroundStyle={red}
            />
            <Text font={15} fontWeight="semibold" foregroundStyle={red}>
              {conflictCount > 0
                ? `处理冲突（${conflictCount}）`
                : "完成或中止合并"}
            </Text>
            <Spacer />
            <Image systemName="chevron.right" font={12} foregroundStyle={red} />
          </HStack>
        </ZStack>
      </Button>
    </Section>
  )
}

export function RepoDetailTabContent({
  tab,
  onTabChange,
  bookmarkName,
  changes,
  stashes,
  log,
  trackedFiles,
  worktreeEntries,
  loading,
  mergeInProgress,
  committing,
  stagingBusy,
  stashBusy,
  onPush,
  onStage,
  onRestore,
  onCreateStash,
  onApplyStash,
  onDropStash,
  onCopyCommit,
  onSelectCommit,
  onRevert,
  onSoftReset,
  onAmend,
  onSearch,
  onLoadMore,
  historyHasMore,
  historySearchBusy,
  historyTotalMatches,
  historyTotal,
  historyLoading,
  historyLimited,
  githubFullName,
  onWorktreeChanged,
  onOpenLocalFile,
  onCopyFileLink,
  creationActive, onCreateLocalEntry,
}: {
  tab: RepoDetailTab
  onTabChange: (tab: RepoDetailTab) => void | Promise<void>
  bookmarkName: string
  changes: FileChange[]
  stashes: StashEntry[]
  log: CommitEntry[]
  trackedFiles: string[]
  worktreeEntries?: import("../services/gitService").WorktreeEntries
  loading: boolean
  mergeInProgress: boolean
  committing: boolean
  stagingBusy: boolean
  stashBusy: boolean
  onPush: () => void | Promise<void>
  onStage: (filepaths: string[]) => void | Promise<void>
  onRestore: (filepath: string, filepaths?: string[], directory?: boolean) => void
  onCreateStash: () => void | Promise<void>
  onApplyStash: (entry: StashEntry) => void | Promise<void>
  onDropStash: (entry: StashEntry) => void
  onCopyCommit: (entry: CommitEntry) => void | Promise<void>
  onSelectCommit: (entry: CommitEntry) => void
  onRevert: (entry: CommitEntry) => void
  onSoftReset: (entry: CommitEntry) => void
  onAmend: (entry: CommitEntry) => void | Promise<void>
  onSearch: (query: string) => void | Promise<void>
  onLoadMore: () => void | Promise<void>
  historyHasMore: boolean
  historySearchBusy: boolean
  historyTotal?: number | null
  historyTotalMatches: number | null
  historyLoading: boolean
  historyLimited: boolean
  githubFullName: string | null
  onCopyFileLink?: (path: string) => void | Promise<void>
  onOpenLocalFile: (file: LocalWorktreeFile) => void
  onWorktreeChanged: () => void | Promise<void>
  creationActive: boolean
  onCreateLocalEntry: (directory: boolean, onCreated: (path: string) => void) => void
}) {
  return (
    <>
      <Section>
        <FilledSegmentedControl value={tab} options={[{ value: 0, title: "文件" }, { value: 1, title: "Stash" }, { value: 2, title: "状态" }]}
          onChanged={(value: number) => onTabChange(value as RepoDetailTab)} />
      </Section>
      {tab === 0 ? (
        <FilesTab onCopyLink={onCopyFileLink} creationActive={creationActive} onCreateEntry={onCreateLocalEntry} files={trackedFiles} worktreeEntries={worktreeEntries} loading={loading} bookmarkName={bookmarkName} changes={changes} onWorktreeChanged={onWorktreeChanged} onOpen={onOpenLocalFile} onPush={onPush} onStage={onStage} onRestore={onRestore} mergeInProgress={mergeInProgress} />
      ) : tab === 1 ? (
        <StashTab
          bookmarkName={bookmarkName}
          changes={changes}
          stashes={stashes}
          loading={loading}
          committing={committing}
          stagingBusy={stagingBusy}
          stashBusy={stashBusy}
          mergeInProgress={mergeInProgress}
          onCreateStash={onCreateStash}
          onApplyStash={onApplyStash}
          onDropStash={onDropStash}
        />
      ) : (
        <HistoryTab
          log={log}
          loading={historyLoading}
          mergeInProgress={mergeInProgress}
          onCopy={onCopyCommit}
          onSelect={onSelectCommit}
          onRevert={onRevert}
          onSoftReset={onSoftReset}
          onAmend={onAmend}
          onSearch={onSearch}
          onLoadMore={onLoadMore}
          hasMore={historyHasMore}
          searchBusy={historySearchBusy}
          total={historyTotal}
          totalMatches={historyTotalMatches}
          limited={historyLimited}
          githubFullName={githubFullName}
        />
      )}
    </>
  )
}
