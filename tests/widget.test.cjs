/**
 * tests/widget.test.cjs - scriptgit v2.56 桌面与锁屏小组件数据层与全尺寸渲染自动化测试
 */
const assert = require('node:assert/strict')
const { load, all, expand } = require('./testHarness.cjs')

function makeRepo(overrides = {}) {
  const fullName = overrides.fullName || 'Wangsc1/demo'
  const [owner, name] = fullName.split('/')
  return {
    id: overrides.id ?? 1,
    name: overrides.name || name,
    fullName,
    ownerLogin: overrides.ownerLogin || owner,
    ownerAvatarUrl: '',
    description: overrides.description ?? '测试仓库简介',
    homepage: null,
    cloneUrl: `https://github.com/${fullName}.git`,
    htmlUrl: `https://github.com/${fullName}`,
    private: Boolean(overrides.private),
    fork: Boolean(overrides.fork),
    archived: Boolean(overrides.archived),
    defaultBranch: overrides.defaultBranch || 'main',
    language: overrides.language !== undefined ? overrides.language : 'TypeScript',
    stargazersCount: overrides.stargazersCount ?? 12,
    forksCount: overrides.forksCount ?? 2,
    openIssuesCount: overrides.openIssuesCount ?? 0,
    updatedAt: overrides.updatedAt || '2026-12-01T10:00:00Z',
    pushedAt: overrides.pushedAt || '2026-12-01T10:00:00Z',
  }
}

function makeNotif(id, unread) {
  return {
    id: String(id),
    unread,
    reason: 'mention',
    updatedAt: '2026-12-01T11:00:00Z',
    lastReadAt: null,
    subject: { title: 'Test PR', url: null, latestCommentUrl: null, type: 'PullRequest' },
    repository: { fullName: 'Wangsc1/scriptgit', name: 'scriptgit', ownerLogin: 'Wangsc1', ownerAvatarUrl: '', private: false },
  }
}

function expandWithChildren(node) {
  if (!node || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expandWithChildren)
  if (typeof node.type === 'function') {
    const mergedProps = node.children && node.children.length > 0
      ? { ...node.props, children: node.children.length === 1 ? node.children[0] : node.children }
      : node.props
    return expandWithChildren(node.type(mergedProps))
  }
  return { ...node, children: (node.children || []).map(expandWithChildren) }
}

function collectText(tree) {
  const out = []
  for (const node of all(expandWithChildren(tree))) {
    if (typeof node === 'string') out.push(node)
    else if (node && Array.isArray(node.children)) {
      for (const c of node.children) {
        if (typeof c === 'string' || typeof c === 'number') out.push(String(c))
      }
    }
  }
  return out.join(' | ')
}

async function main() {
  // 1. 数据合并与置顶星标不遗漏
  const widgetData = load('utils/widgetData.ts')
  const myRepos = [
    makeRepo({ fullName: 'Wangsc1/scriptgit', pushedAt: '2026-12-01T12:00:00Z', stargazersCount: 25, language: 'TypeScript' }),
    makeRepo({ fullName: 'Wangsc1/private-app', private: true, pushedAt: '2026-12-01T08:00:00Z', language: 'Swift', stargazersCount: 0 }),
    makeRepo({ fullName: 'Wangsc1/old-archive', archived: true, pushedAt: '2026-10-01T08:00:00Z', language: 'Go' }),
  ]
  const starredRepos = [
    makeRepo({ fullName: 'pengchujin/aerial-tv', stargazersCount: 1520, language: 'Kotlin', pushedAt: '2026-12-01T11:30:00Z', description: 'Apple TV 4K 航拍屏保' }),
    makeRepo({ fullName: 'torvalds/linux', stargazersCount: 190000, language: 'C' }),
  ]
  const bookmarkedRepos = [
    makeRepo({ fullName: 'danger-dream/openbear', stargazersCount: 420, language: 'TypeScript', pushedAt: '2026-12-01T09:00:00Z' }),
  ]

  const snap = widgetData.buildWidgetSnapshot({
    myRepos,
    starredRepos,
    bookmarkedRepos,
    pinnedFullNames: ['pengchujin/aerial-tv', 'Wangsc1/scriptgit'],
    notifications: [makeNotif('1', true), makeNotif('2', true), makeNotif('3', false)],
    updatedAt: Date.now() - 60_000,
    currentLogin: 'Wangsc1',
  })

  assert.equal(snap.total, 4, 'total merges myRepos + bookmarkedRepos without duplicates')
  assert.equal(snap.pinnedCount, 2, 'pinnedCount includes pinned starred repo')
  assert.equal(snap.privateCount, 1)
  assert.equal(snap.publicCount, 3)
  assert.equal(snap.starredCount, 2)
  assert.equal(snap.unreadCount, 2)
  assert.equal(snap.displayRepos[0].repo.fullName, 'pengchujin/aerial-tv', 'pinned starred repo comes first in exact pin order')
  assert.equal(snap.displayRepos[0].displayName, 'pengchujin/aerial-tv', 'foreign repo displays owner/name')
  assert.equal(snap.displayRepos[1].repo.fullName, 'Wangsc1/scriptgit')
  assert.equal(snap.displayRepos[1].displayName, 'scriptgit', 'own repo displays concise name')
  assert.equal(snap.displayRepos[2].repo.fullName, 'danger-dream/openbear', 'non-pinned sorted by pushedAt desc')
  console.log('PASS buildWidgetSnapshot merges personal/bookmarked/pinned-starred repos and computes accurate counts')

  // 2. mergeFreshTopRepos 增量合并保留旧仓库不截断
  const mergedTop = widgetData.mergeFreshTopRepos(
    [
      makeRepo({ fullName: 'Wangsc1/older', pushedAt: '2025-01-01T00:00:00Z' }),
      makeRepo({ fullName: 'Wangsc1/scriptgit', stargazersCount: 10, pushedAt: '2026-11-01T00:00:00Z' }),
    ],
    [
      makeRepo({ fullName: 'Wangsc1/scriptgit', stargazersCount: 99, pushedAt: '2026-12-01T15:00:00Z' }),
    ]
  )
  assert.equal(mergedTop.length, 2, 'keeps older cached repos outside top-30 window')
  assert.equal(mergedTop[0].stargazersCount, 99, 'updates active repo metadata from fresh top response')
  console.log('PASS mergeFreshTopRepos preserves older cached repos while updating active ones')

  // 3. loadWidgetSnapshot 后台轻量静默刷新 & 超时回退缓存
  const memStorage = new Map()
  global.Storage = {
    get: (k) => memStorage.get(k),
    set: (k, v) => memStorage.set(k, v),
    remove: (k) => memStorage.delete(k),
  }
  const kc = new Map()
  global.Keychain = {
    contains: (k) => kc.has(k),
    get: (k) => kc.get(k) || null,
    set: (k, v) => { kc.set(k, v); return true },
    remove: (k) => { kc.delete(k); return true },
  }
  const authStore = load('services/authStore.ts')
  authStore.setToken('ghp_test_token_widget')
  const remoteStore = load('services/remoteStore.ts')
  remoteStore.writeCachedRepos(myRepos)
  remoteStore.writeCachedNotifications([makeNotif('old-unread', true)])
  // 模拟小组件独立冷启动进程且缓存时间已过冷却期（>2分钟）
  memStorage.set('gitgit.v2.cachedReposAt', Date.now() - 10 * 60_000)
  global.Storage = {
    get: (k) => memStorage.get(k),
    set: (k, v) => memStorage.set(k, v),
    remove: (k) => memStorage.delete(k),
  }

  global.fetch = async (url) => {
    if (url.includes('/user/repos')) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        text: async () => JSON.stringify([
          {
            id: 99,
            name: 'scriptgit',
            full_name: 'Wangsc1/scriptgit',
            owner: { login: 'Wangsc1', avatar_url: '' },
            description: '新同步简介',
            private: false,
            fork: false,
            archived: false,
            default_branch: 'main',
            language: 'TypeScript',
            stargazers_count: 88,
            forks_count: 5,
            open_issues_count: 1,
            updated_at: '2026-12-01T20:00:00Z',
            pushed_at: '2026-12-01T20:00:00Z',
          },
        ]),
      }
    }
    if (url.includes('/notifications')) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        text: async () => JSON.stringify([
          {
            id: 'live-1',
            unread: true,
            reason: 'mention',
            updated_at: '2026-12-01T20:10:00Z',
            subject: { title: 'New mention', type: 'Issue', url: null },
            repository: { full_name: 'Wangsc1/scriptgit', name: 'scriptgit', owner: { login: 'Wangsc1' }, private: false },
          },
          {
            id: 'live-2',
            unread: true,
            reason: 'comment',
            updated_at: '2026-12-01T20:11:00Z',
            subject: { title: 'New comment', type: 'PullRequest', url: null },
            repository: { full_name: 'Wangsc1/scriptgit', name: 'scriptgit', owner: { login: 'Wangsc1' }, private: false },
          },
        ]),
      }
    }
    throw new Error('unexpected url: ' + url)
  }

  const freshWidgetData = load('utils/widgetData.ts')
  const liveSnap = await freshWidgetData.loadWidgetSnapshot({ allowNetwork: true, timeoutMs: 1000 })
  assert.equal(liveSnap.syncedLive, true, 'live background refresh succeeds')
  assert.equal(liveSnap.unreadCount, 2, 'live unread count updated')
  assert.equal(liveSnap.displayRepos.find((d) => d.repo.fullName === 'Wangsc1/scriptgit').repo.stargazersCount, 88)

  // 超时/断网自动回退本地缓存且不抛错
  memStorage.set('gitgit.v2.cachedReposAt', Date.now() - 10 * 60_000)
  memStorage.set('gitgit.v2.widgetLastBgSyncAt', Date.now() - 10 * 60_000)
  global.fetch = () => new Promise(() => {}) // 永不 resolve 模拟超时
  const fallbackSnap = await freshWidgetData.loadWidgetSnapshot({ allowNetwork: true, timeoutMs: 40 })
  assert.equal(fallbackSnap.syncedLive, false, 'timed-out background fetch falls back cleanly')
  assert.equal(fallbackSnap.total, 3, 'cached repos remain intact on timeout')
  assert.equal(fallbackSnap.unreadCount, 2, 'cached unread count remains intact on timeout')
  console.log('PASS loadWidgetSnapshot supports live lightweight refresh and clean timeout fallback')

  // 4. 全尺寸小组件视图渲染验证（Small / Medium / Large / 3 种锁屏 + 空态）
  const viewsMod = load('components/WidgetViews.tsx')
  const families = [
    'systemSmall',
    'systemMedium',
    'systemLarge',
    'accessoryCircular',
    'accessoryInline',
    'accessoryRectangular',
  ]
  for (const fam of families) {
    const tree = viewsMod.renderWidgetView(snap, fam)
    assert.ok(tree && typeof tree === 'object', `${fam} renders virtual node`)
    const text = collectText(tree)
    assert.ok(text.length > 0, `${fam} renders visible text`)
    if (fam === 'systemSmall') {
      assert.ok(text.includes('scriptgit') && text.includes('aerial-tv') && text.includes('2'), 'Small shows brand, unread count, and top repo preview')
      assert.ok(tree.props.widgetBackground && tree.props.widgetBackground.light && tree.props.widgetBackground.dark, 'Small uses adaptive gradient background')
    }
    if (fam === 'systemMedium') {
      assert.ok(text.includes('2 未读') && text.includes('pengchujin/aerial-tv') && text.includes('1.5k'), 'Medium shows unread pill, full foreign repo name, and compact star count')
    }
    if (fam === 'systemLarge') {
      assert.ok(text.includes('置顶与最近活跃（2 置顶）') && text.includes('Apple TV 4K 航拍屏保') && text.includes('Kotlin'), 'Large shows section header, description, and language name')
    }
    if (fam === 'accessoryInline') {
      assert.ok(text.includes('2 未读'), 'Inline lockscreen highlights unread count')
    }
  }

  // 空态验证
  const emptySnap = widgetData.buildWidgetSnapshot({
    myRepos: [],
    starredRepos: [],
    bookmarkedRepos: [],
    pinnedFullNames: [],
    notifications: [],
    updatedAt: 0,
    hasToken: false,
  })
  const emptyMedText = collectText(viewsMod.renderWidgetView(emptySnap, 'systemMedium'))
  assert.ok(emptyMedText.includes('请先配置 GitHub Token'), 'Empty state guides unauthenticated user clearly')
  console.log('PASS renderWidgetView renders all 6 widget families and empty states cleanly')
}

main().catch((e) => { console.error(e); process.exit(1) })
