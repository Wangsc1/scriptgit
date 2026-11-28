import { createHttpTransport } from "../gitCore"
import { cleanupOriginAfterMissingTarget } from "./remoteService"
import { getAuth, resolveAuthor } from "../authStore"
import {
  buildConflictFilesFromErrorData,
  defaultMergeCommitMessage,
  getMergeConflictErrorData,
  isMergeConflictError,
} from "../../utils/mergeConflict"
import {
  planMergeIntoCurrent,
  resolvePullTarget,
  type MergeIntoCurrentResult,
  type PullResult,
} from "../../utils/branchMerge"
import { parseUpstreamConfig } from "../../utils/remote"
import {
  checkRemoteCancelled,
  createGitOnProgress,
  emitRemoteProgress,
  type RemoteOpOptions,
} from "../../utils/remoteProgress"
import {
  assertWorktreeSafeForMerge,
  ensureGitConfigAuthor,
  ensureWorktreeMaterialized,
  forceCheckoutRef,
  getCtx,
  hasAnyCommit,
  readSymbolicHeadBranch,
  resolveCurrentBranch,
  runWithEmptyDirCleanup,
} from "./runtime"
import {
  assertNoMergeInProgress,
  clearMergeStateFile,
  listUnmergedPathsFromIndex,
  stageMergeResultPaths,
  throwMergeConflictUserError,
  writeMergeStateFile,
} from "./mergeConflictService"
import { readTreeFiles } from "./commitService"

async function filterUnmodifiedDeleteConflicts(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  conflicts: ReturnType<typeof buildConflictFilesFromErrorData>,
  oursOid: string,
  theirsOid: string
): Promise<ReturnType<typeof buildConflictFilesFromErrorData>> {
  const [oursCommit, theirsCommit] = await Promise.all([
    git.readCommit({ fs, dir, gitdir, oid: oursOid }),
    git.readCommit({ fs, dir, gitdir, oid: theirsOid }),
  ])
  const [bases] = await Promise.all([
    git.findMergeBase({ fs, dir, gitdir, oids: [oursOid, theirsOid] }),
  ])
  const baseOid = bases?.[0]
  if (!baseOid) return conflicts
  const baseCommit = await git.readCommit({ fs, dir, gitdir, oid: baseOid })
  const [baseFiles, oursFiles, theirsFiles] = await Promise.all([
    readTreeFiles(git, fs, dir, gitdir, baseCommit.commit.tree),
    readTreeFiles(git, fs, dir, gitdir, oursCommit.commit.tree),
    readTreeFiles(git, fs, dir, gitdir, theirsCommit.commit.tree),
  ])
  const kept = []
  for (const conflict of conflicts) {
    if (conflict.kind === "bothModified") {
      kept.push(conflict)
      continue
    }
    const base = baseFiles.get(conflict.filepath) ?? null
    const unchanged = conflict.kind === "deleteByTheirs"
      ? (oursFiles.get(conflict.filepath) ?? null) === base
      : (theirsFiles.get(conflict.filepath) ?? null) === base
    if (!unchanged) {
      kept.push(conflict)
      continue
    }
    await git.remove({ fs, dir, gitdir, filepath: conflict.filepath }).catch(() => undefined)
    const fullPath = dir.replace(/\/+$/, "") + "/" + conflict.filepath.replace(/^\/+/, "")
    if (await fs.exists(fullPath)) {
      const content = await fs.readFile(fullPath)
      const hashed = await git.hashBlob({ object: content })
      if (hashed?.oid === base) await fs.unlink(fullPath)
      else await git.add({ fs, dir, gitdir, filepath: conflict.filepath })
    }
  }
  return kept
}

async function runMergeWithConflictHandling(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  options: {
    oursBranch: string
    theirsRef: string
    oursOid: string
    theirsOid: string
    oursLabel: string
    theirsLabel: string
    author: { name: string; email: string }
  }
): Promise<void> {
  const mergeMessage = defaultMergeCommitMessage(
    options.theirsLabel,
    options.oursLabel
  )
  if (typeof assertWorktreeSafeForMerge === "function") {
    await assertWorktreeSafeForMerge(git, fs, dir, gitdir, options.theirsRef)
  }
  try {
    await runWithEmptyDirCleanup(fs, () =>
      git.merge({
        fs,
        dir,
        gitdir,
        ours: options.oursBranch,
        theirs: options.theirsRef,
        abortOnConflict: false,
        message: mergeMessage,
        author: options.author,
        committer: options.author,
      })
    )
  } catch (error: any) {
    if (!isMergeConflictError(error)) throw error
    const data = getMergeConflictErrorData(error)
    let conflicts = buildConflictFilesFromErrorData(data)
    const hadConflictData = conflicts.length > 0
    if (hadConflictData) {
      conflicts = await filterUnmodifiedDeleteConflicts(
        git,
        fs,
        dir,
        gitdir,
        conflicts,
        options.oursOid,
        options.theirsOid
      )
    }
    if (!hadConflictData && conflicts.length === 0) {
      const unmerged = await listUnmergedPathsFromIndex(git, fs, dir, gitdir)
      conflicts = unmerged.map((filepath) => ({
        filepath,
        kind: "bothModified" as const,
      }))
    }
    if (conflicts.length === 0) {
      await stageMergeResultPaths(
        git,
        fs,
        dir,
        gitdir,
        options.oursOid,
        options.theirsOid
      )
      const remainingUnmerged = await listUnmergedPathsFromIndex(
        git,
        fs,
        dir,
        gitdir
      )
      if (remainingUnmerged.length > 0) {
        const remainingConflicts = remainingUnmerged.map((filepath) => ({
          filepath,
          kind: "bothModified" as const,
        }))
        await writeMergeStateFile(gitdir, {
          oursOid: options.oursOid,
          theirsOid: options.theirsOid,
          oursLabel: options.oursLabel,
          theirsLabel: options.theirsLabel,
          message: mergeMessage,
          conflicts: remainingConflicts,
          startedAt: Date.now(),
        })
        throwMergeConflictUserError(remainingConflicts)
      }
      await git.commit({
        fs,
        dir,
        gitdir,
        message: mergeMessage,
        author: options.author,
        committer: options.author,
        parent: [options.oursOid, options.theirsOid],
      })
    } else {
      await writeMergeStateFile(gitdir, {
        oursOid: options.oursOid,
        theirsOid: options.theirsOid,
        oursLabel: options.oursLabel,
        theirsLabel: options.theirsLabel,
        message: mergeMessage,
        conflicts,
        startedAt: Date.now(),
      })
      throwMergeConflictUserError(conflicts)
    }
  }

  await clearMergeStateFile(gitdir)
  try {
    await forceCheckoutRef(git, fs, dir, gitdir, options.oursBranch)
  } catch (_e) {
    await ensureWorktreeMaterialized(git, fs, dir, gitdir)
  }
}

async function resolveMergeSourceRef(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  source: string
): Promise<{ ref: string; label: string; oid: string }> {
  const candidates: { ref: string; label: string }[] = []
  if (source.startsWith("origin/")) {
    const short = source.slice("origin/".length)
    candidates.push({
      ref: `refs/remotes/origin/${short}`,
      label: `origin/${short}`,
    })
    candidates.push({ ref: `refs/heads/${short}`, label: short })
  } else if (source.includes("/")) {
    candidates.push({ ref: `refs/remotes/${source}`, label: source })
    candidates.push({ ref: `refs/heads/${source}`, label: source })
  } else {
    candidates.push({ ref: `refs/heads/${source}`, label: source })
    candidates.push({
      ref: `refs/remotes/origin/${source}`,
      label: `origin/${source}`,
    })
  }
  for (const candidate of candidates) {
    try {
      const oid = await git.resolveRef({
        fs,
        dir,
        gitdir,
        ref: candidate.ref,
      })
      if (oid) return { ...candidate, oid: String(oid) }
    } catch (_e) {
      // 继续尝试下一个候选
    }
  }
  throw new Error(
    `找不到分支「${source}」。可先拉取以刷新远端分支列表，或确认本地分支名。`
  )
}

async function readUpstreamForBranch(
  git: any,
  fs: any,
  dir: string,
  gitdir: string,
  branchName: string
): Promise<{ remote: string; merge: string } | null> {
  if (!branchName) return null
  let remote: string | undefined
  let merge: string | undefined
  try {
    remote = await git.getConfig({
      fs,
      dir,
      gitdir,
      path: `branch.${branchName}.remote`,
    })
  } catch (_e) {
    remote = undefined
  }
  try {
    merge = await git.getConfig({
      fs,
      dir,
      gitdir,
      path: `branch.${branchName}.merge`,
    })
  } catch (_e) {
    merge = undefined
  }
  return parseUpstreamConfig(remote, merge)
}

export async function pullInternal(
  bookmarkName: string,
  remote = "origin",
  ref?: string,
  author?: { name: string; email: string },
  options?: RemoteOpOptions
): Promise<PullResult> {
  const { git, fs, dir, gitdir } = await getCtx(bookmarkName)
  checkRemoteCancelled(options)
  const explicitRef = (ref || "").trim()
  // No implicit main/master when HEAD is missing, nonlocal, detached or unreadable.
  // Validate before config writes or network; an explicit caller-supplied branch is unchanged.
  const currentLocal = explicitRef || await resolveCurrentBranch(git, fs, dir, gitdir)
  if (!currentLocal) {
    throw new Error("当前 HEAD 未指向可确认的本地分支，请先查看「仓库诊断（只读）」；未自动选择 main/master")
  }
  await assertNoMergeInProgress(gitdir)
  const auth = getAuth()
  const http = createHttpTransport(auth?.username, auth?.password)
  const resolvedAuthor = await resolveAuthor(author)
  await ensureGitConfigAuthor(git, fs, dir, gitdir, resolvedAuthor)
  await emitRemoteProgress(options, "Connecting")

  const upstream = explicitRef
    ? null
    : await readUpstreamForBranch(git, fs, dir, gitdir, currentLocal)
  const target = resolvePullTarget({
    localBranch: explicitRef ? explicitRef : currentLocal,
    remote,
    explicitRef: explicitRef || undefined,
    upstream,
  })
  const pullRemote = target.remote
  const localBranch = target.localBranch
  const remoteBranch = target.remoteBranch
  const trackRef = `refs/remotes/${pullRemote}/${remoteBranch}`

  try {
    await git.fetch({
      fs,
      dir,
      gitdir,
      http,
      onAuth: () => (auth ? auth : { username: "anonymous", password: "" }),
      remote: pullRemote,
      ref: remoteBranch,
      singleBranch: false,
      tags: false,
      // singleBranch=false 本就抓取全部分支元数据；手动拉取仅在同一次请求中追加 prune。
      prune: pullRemote === "origin" && options?.pruneOriginBranches === true,
      onProgress: createGitOnProgress(options),
    })
  } catch (error: any) {
    await cleanupOriginAfterMissingTarget(bookmarkName, pullRemote, error, options)
    throw error
  }
  checkRemoteCancelled(options)
  await emitRemoteProgress(options, "Merging")
  const resultBase = {
    branch: localBranch,
    remote: pullRemote,
    remoteBranch,
    usedUpstream: target.usedUpstream,
  }

  let oursOid: string
  try {
    oursOid = await git.resolveRef({
      fs,
      dir,
      gitdir,
      ref: "refs/heads/" + localBranch,
    })
  } catch (_e) {
    try {
      const remoteOid = await git.resolveRef({ fs, dir, gitdir, ref: trackRef })
      if (typeof assertWorktreeSafeForMerge === "function") {
        await assertWorktreeSafeForMerge(git, fs, dir, gitdir, trackRef)
      }
      await git.branch({
        fs,
        dir,
        gitdir,
        ref: localBranch,
        object: remoteOid,
        checkout: false,
      })
      await forceCheckoutRef(git, fs, dir, gitdir, localBranch)
      await ensureWorktreeMaterialized(git, fs, dir, gitdir)
      return { status: "updated", ...resultBase }
    } catch (error: any) {
      throw new Error(
        `拉取失败：本地无提交且无法跟踪 ${pullRemote}/${remoteBranch} — ` +
          String(error?.message || error)
      )
    }
  }

  let theirsOid: string
  try {
    theirsOid = await git.resolveRef({ fs, dir, gitdir, ref: trackRef })
  } catch (_e) {
    await ensureWorktreeMaterialized(git, fs, dir, gitdir)
    return { status: "upToDate", ...resultBase }
  }
  if (oursOid === theirsOid) {
    await ensureWorktreeMaterialized(git, fs, dir, gitdir)
    return { status: "upToDate", ...resultBase }
  }
  await runMergeWithConflictHandling(git, fs, dir, gitdir, {
    oursBranch: localBranch,
    theirsRef: trackRef,
    oursOid,
    theirsOid,
    oursLabel: localBranch,
    theirsLabel: `${pullRemote}/${remoteBranch}`,
    author: resolvedAuthor,
  })
  return { status: "updated", ...resultBase }
}

export async function mergeBranchIntoCurrentInternal(
  bookmarkName: string,
  source: string,
  author?: { name: string; email: string }
): Promise<MergeIntoCurrentResult> {
  const { git, fs, dir, gitdir } = await getCtx(bookmarkName)
  await assertNoMergeInProgress(gitdir)
  let current = ""
  try {
    current =
      (await git.currentBranch({ fs, dir, gitdir, fullname: false })) || ""
  } catch (_e) {
    current = ""
  }
  if (!current) current = (await readSymbolicHeadBranch(fs)) || ""
  const planned = planMergeIntoCurrent(current, source)
  if (!(await hasAnyCommit(git, fs, dir, gitdir))) {
    throw new Error("仓库尚无提交，无法合并分支")
  }

  let oursOid: string
  try {
    oursOid = await git.resolveRef({
      fs,
      dir,
      gitdir,
      ref: "refs/heads/" + planned.current,
    })
  } catch (_e) {
    throw new Error(`当前分支「${planned.current}」无有效提交，无法合并`)
  }
  const resolved = await resolveMergeSourceRef(
    git,
    fs,
    dir,
    gitdir,
    planned.source
  )
  if (oursOid === resolved.oid) {
    await ensureWorktreeMaterialized(git, fs, dir, gitdir)
    return {
      status: "upToDate",
      ours: planned.current,
      theirs: resolved.label,
    }
  }
  const resolvedAuthor = await resolveAuthor(author)
  await ensureGitConfigAuthor(git, fs, dir, gitdir, resolvedAuthor)
  await runMergeWithConflictHandling(git, fs, dir, gitdir, {
    oursBranch: planned.current,
    theirsRef: resolved.ref,
    oursOid,
    theirsOid: resolved.oid,
    oursLabel: planned.current,
    theirsLabel: resolved.label,
    author: resolvedAuthor,
  })
  return {
    status: "merged",
    ours: planned.current,
    theirs: resolved.label,
  }
}
