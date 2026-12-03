/**
 * hooks/useRunArtifactCounts.ts - 工作流运行的工件数量
 */

import { useEffect, useState } from "scripting"
import type { ActionRun } from "../types/github"
import { countRunArtifacts } from "../api/githubApi"
import { getToken } from "../services/authStore"
import { subscribeCacheReset } from "../services/preloader"
import { setLruEntry } from "../utils/lru"

const CONCURRENCY = 4
const ARTIFACT_COUNT_CACHE_LIMIT = 500
const ERROR_RETRY_MS = 45_000

interface CachedArtifactCount {
  count: number
  expiresAt: number
}

const cache = new Map<string, CachedArtifactCount>()
let cacheEpoch = 0

subscribeCacheReset(() => {
  cache.clear()
  cacheEpoch++
})

export function clearRunArtifactCountsCache(): void {
  cache.clear()
  cacheEpoch++
}

function cacheKey(fullName: string, runId: number): string {
  return `${fullName.toLowerCase()}#${runId}`
}

function getFreshCachedCount(key: string): number | undefined {
  const entry = cache.get(key)
  if (!entry) return undefined
  if (entry.expiresAt > 0 && Date.now() > entry.expiresAt) {
    cache.delete(key)
    return undefined
  }
  return entry.count
}

export function useRunArtifactCounts(
  fullName: string,
  runs: ActionRun[]
): Record<number, number> {
  const [, setVersion] = useState(0)

  useEffect(() => {
    const targets = runs.filter(
      (run) => run.status !== "queued" && getFreshCachedCount(cacheKey(fullName, run.id)) === undefined
    )
    if (targets.length === 0) return

    let stopped = false
    let cursor = 0

    async function worker() {
      while (!stopped) {
        const run = targets[cursor++]
        if (!run) return
        const key = cacheKey(fullName, run.id)
        const reqEpoch = cacheEpoch
        const reqToken = getToken()
        try {
          const count = await countRunArtifacts(fullName, run.id)
          if (reqEpoch !== cacheEpoch || reqToken !== getToken()) return
          if (run.status === "completed") {
            setLruEntry(cache, key, { count, expiresAt: 0 }, ARTIFACT_COUNT_CACHE_LIMIT)
          } else if (count > 0) {
            // 进行中的运行仅短时缓存 20 秒，避免后续新增工件后数字不更新
            setLruEntry(cache, key, { count, expiresAt: Date.now() + 20_000 }, ARTIFACT_COUNT_CACHE_LIMIT)
          }
        } catch {
          if (reqEpoch !== cacheEpoch || reqToken !== getToken()) return
          // 瞬态错误（未登录/网络波动）仅退避 45 秒，配置 Token 或恢复网络后可正常重试
          setLruEntry(cache, key, { count: -1, expiresAt: Date.now() + ERROR_RETRY_MS }, ARTIFACT_COUNT_CACHE_LIMIT)
        }
        if (!stopped) setVersion((v) => v + 1)
      }
    }

    for (let i = 0; i < Math.min(CONCURRENCY, targets.length); i++) void worker()
    return () => {
      stopped = true
    }
  }, [fullName, runs])

  const counts: Record<number, number> = {}
  for (const run of runs) {
    const cached = getFreshCachedCount(cacheKey(fullName, run.id))
    if (cached != null && cached > 0) counts[run.id] = cached
  }
  return counts
}
