import {
  Button,
  HStack,
  Image,
  Menu,
  Picker,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  ZStack,
} from "scripting"
import { COLOR_ACCENT, COLOR_RED, COLOR_SECONDARY_LABEL } from "../constants/colors"
import { DEFAULT_BRANCH } from "../constants/git"
import type { BranchInfo } from "../types/git"

const BRANCH_ICON_BG = {
  light: "rgba(0, 122, 255, 0.11)",
  dark: "rgba(10, 132, 255, 0.20)",
} as const
const BRANCH_ERR_BG = {
  light: "rgba(255, 59, 48, 0.11)",
  dark: "rgba(255, 69, 58, 0.20)",
} as const

export function RepoBranchSection({
  branchInfo,
  branchesLoaded = true, branchLoading = false, branchError = null,
  remoteOnlyBranches,
  remoteBranchNames,
  mergeSources,
  deletableBranches,
  hasCommits,
  hasRemote,
  mergeInProgress,
  mutating,
  onDelete,
  onMerge,
  onRename,
  onCreate,
  onSwitch,
}: {
  branchInfo: BranchInfo
  branchesLoaded?: boolean
  branchLoading?: boolean
  branchError?: string | null
  remoteOnlyBranches: string[]
  remoteBranchNames: string[]
  mergeSources: string[]
  deletableBranches: string[]
  hasCommits: boolean
  hasRemote: boolean
  mergeInProgress: boolean
  mutating: boolean
  onDelete: (branch: string) => void
  onMerge: (branch: string) => void
  onRename: () => void
  onCreate: () => void
  onSwitch: (branch: string) => void
}) {
  const branchUnavailable = !branchesLoaded || branchLoading || branchError !== null
  const mergeDisabled = branchUnavailable || mutating || mergeInProgress || !hasCommits

  return (
    <Section
      header={
        <HStack alignment="center" spacing={8}>
          <Text>分支</Text>
          <Spacer />
          {deletableBranches.length > 0 ? (
            <Menu
              label={
                <HStack alignment="center" spacing={4}>
                  <Image systemName="trash" font="caption" foregroundStyle={COLOR_RED} />
                  <Text font="caption" foregroundStyle={COLOR_RED}>删除</Text>
                </HStack>
              }
            >
              {deletableBranches.map((branch) => (
                <Button
                  key={branch}
                  title={
                    remoteOnlyBranches.includes(branch)
                      ? `origin/${branch}（远端）`
                      : branch
                  }
                  role="destructive"
                  action={() => onDelete(branch)}
                  disabled={branchUnavailable || mutating || mergeInProgress}
                />
              ))}
            </Menu>
          ) : null}
          {mergeSources.length > 0 ? (
            <Menu
              label={
                <HStack alignment="center" spacing={4}>
                  <Image
                    systemName="arrow.triangle.merge"
                    font="caption"
                    foregroundStyle={COLOR_ACCENT}
                  />
                  <Text font="caption" foregroundStyle={COLOR_ACCENT}>合并</Text>
                </HStack>
              }
            >
              {mergeSources.map((branch) => (
                <Button
                  key={branch}
                  title={branch}
                  action={() => onMerge(branch)}
                  disabled={mergeDisabled}
                />
              ))}
            </Menu>
          ) : null}
          <Button
            action={onRename}
            disabled={branchUnavailable || mutating || mergeInProgress || !hasCommits || !branchInfo.current}
          >
            <HStack alignment="center" spacing={4}>
              <Image systemName="pencil" font="caption" foregroundStyle={COLOR_ACCENT} />
              <Text font="caption" foregroundStyle={COLOR_ACCENT}>重命名</Text>
            </HStack>
          </Button>
          <Button action={onCreate} disabled={branchUnavailable || mutating || mergeInProgress}>
            <HStack alignment="center" spacing={4}>
              <Image systemName="plus.circle" font="caption" foregroundStyle={COLOR_ACCENT} />
              <Text font="caption" foregroundStyle={COLOR_ACCENT}>新建</Text>
            </HStack>
          </Button>
        </HStack>
      }
      footer={
        <Text font="footnote" foregroundStyle={COLOR_SECONDARY_LABEL}>
          {branchError
            ? branchesLoaded ? "显示上次成功读取的分支，读取恢复前暂不可操作" : "分支信息未知，请下拉重试；不会按空仓库处理"
            : branchLoading || !branchesLoaded ? "正在读取分支信息…"
            : !hasCommits
            ? `空仓库默认 ${branchInfo.current || DEFAULT_BRANCH}，首次提交后才会真正创建分支引用`
            : hasRemote
              ? "含本地与 origin 远端分支"
              : "仅本地分支"}
        </Text>
      }
    >
      {branchError ? (
        <ZStack
          alignment="leading"
          frame={{ maxWidth: Infinity, alignment: "leading" }}
          background={<RoundedRectangle cornerRadius={10} fill={BRANCH_ERR_BG} />}
        >
          <HStack
            alignment="center"
            spacing={6}
            padding={{ horizontal: 10, vertical: 7 }}
            frame={{ maxWidth: Infinity, alignment: "leading" }}
          >
            <Image systemName="exclamationmark.triangle.fill" font={12} foregroundStyle={COLOR_RED} />
            <Text font={13} foregroundStyle={COLOR_RED}>分支读取失败：{branchError}</Text>
          </HStack>
        </ZStack>
      ) : null}
      {branchInfo.branches.length > 0 ? (
        <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
          <ZStack
            alignment="center"
            frame={{ width: 28, height: 28 }}
            background={<RoundedRectangle cornerRadius={7} fill={BRANCH_ICON_BG} />}
            fixedSize
          >
            <Image
              systemName="arrow.triangle.branch"
              font={13}
              fontWeight="semibold"
              foregroundStyle={COLOR_ACCENT}
            />
          </ZStack>
          <Picker
            title="更改分支"
            disabled={branchUnavailable || mutating || mergeInProgress}
            value={branchInfo.current ?? ""}
            onChanged={(value: string) => onSwitch(value)}
          >
            {branchInfo.branches.map((branch) => (
              <Text key={branch} tag={branch}>
                {remoteOnlyBranches.includes(branch) ? `${branch} · 远端` : `${branch} · 本地`}
              </Text>
            ))}
          </Picker>
        </HStack>
      ) : (
        <HStack alignment="center" spacing={10} padding={{ vertical: 2 }}>
          <ZStack
            alignment="center"
            frame={{ width: 28, height: 28 }}
            background={<RoundedRectangle cornerRadius={7} fill={BRANCH_ICON_BG} />}
            fixedSize
          >
            <Image
              systemName="arrow.triangle.branch"
              font={13}
              fontWeight="semibold"
              foregroundStyle={COLOR_SECONDARY_LABEL}
            />
          </ZStack>
          <Text foregroundStyle={COLOR_SECONDARY_LABEL}>
            {branchUnavailable ? branchError ? "分支信息读取失败，请下拉重试" : "正在读取分支信息…" : hasCommits ? "HEAD 未指向本地分支，暂无可选分支" : `默认 ${DEFAULT_BRANCH}（尚未初始化）`}
          </Text>
        </HStack>
      )}
    </Section>
  )
}
