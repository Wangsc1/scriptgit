const assert = require('node:assert/strict')
const { load, mount, all, deferred } = require('./testHarness.cjs')

// 只推进脚本时钟，不依赖网络或机器执行速度。
let now = 100000
let timers = []
Date.now = () => now
global.setTimeout = (fn, delay) => {
  const entry = { fn, at: now + delay }
  timers.push(entry)
  return entry
}
global.clearTimeout = entry => { timers = timers.filter(t => t !== entry) }
const drain = () => new Promise(resolve => setImmediate(resolve))
async function advance(ms) {
  const end = now + ms
  await drain()
  while (timers.some(t => t.at <= end)) {
    timers.sort((a, b) => a.at - b.at)
    const t = timers.shift()
    now = t.at
    t.fn()
    await drain()
  }
  now = end
}

const repo = name => ({ name, fullName: `user/${name}`, private: false, defaultBranch: 'main', updatedAt: '2026-12-01' })
const row = id => ({ id: String(id), description: '', public: false, files: [], comments: 0,
  owner: { login: 'user' }, subject: { title: `thread-${id}`, type: 'Issue' },
  repository: repo('test'), updatedAt: '2026-12-01', unread: false })
const first = Array.from({ length: 50 }, (_, i) => row(i))
function setup(custom = {}) {
  timers = []
  let token = 'first'
  global.Keychain = { contains: () => !!token, get: () => token }
  const db = new Map()
  global.Storage = { get: k => db.get(k), set: (k, v) => db.set(k, v), remove: k => db.delete(k) }
  const calls = {}
  const api = {
    listAllMyRepos: async () => [], listStarredRepos: async () => [],
    listMyGists: async page => ({ gists: page === 1 ? first : [row(50)], hasMore: page === 1 }),
    listStarredGists: async () => ({ gists: [], hasMore: false }),
    listNotifications: async ({page}) => ({ notifications: page === 1 ? first : [row(50)], hasMore: page === 1 }),
    fetchNotificationActivities: async () => ({}), getGist: async () => row(0), ...custom,
  }
  for (const key of Object.keys(api)) {
    const fn = api[key]
    calls[key] = []
    api[key] = (...args) => { calls[key].push(args); return fn(...args) }
  }
  api.parseNotificationTarget = () => ({kind: 'repo'})
  const cache = new Map()
  const get = file => load(file, {'../api/githubApi': api}, cache)
  const store = get('services/remoteStore.ts')
  const preload = get('services/preloader.ts')
  const app = mount(get('index.tsx').View)
  function visit(index) {
    app.tree.props.onTabIndexChanged(index)
    const page = mount(app.render().children[index].children[0].type)
    page.tree.props.onAppear()
    page.render()
    return page
  }
  function reset(next) {
    store.clearRemoteCaches()
    token = next
    preload.resetPreloadState()
  }
  return { store, preload, visit, reset, db, calls, get }
}
const text = page => JSON.stringify(page.render())
function more(page, title) {
  const tree = page.render()
  const nodes = all(tree)
  const buttons = [...nodes, ...nodes.flatMap(node => all(node.props?.footer))]
  return buttons.find(node => node.props?.title === title)?.props.action
}

const searchField = page => all(page.render()).find(node => node.type === 'TextField').props

async function searchFocus() {
  const {store, get} = setup()
  const {GitHubSearchPage} = get('pages/GitHubSearchPage.tsx')
  store.addSearchHistory('recent')
  const page = mount(GitHubSearchPage)
  const initialKey = searchField(page).key
  assert.equal(searchField(page).autofocus, false)
  page.tree.props.onAppear()
  const ready = searchField(page)
  assert.equal(ready.autofocus, true, 'request focus immediately on appearance, without advancing timers')
  assert.notEqual(ready.key, initialKey)
  ready.onFocus()
  ready.onChanged('owner/repo')
  page.tree.props.onDisappear()
  page.tree.props.onAppear()
  assert.equal(searchField(page).autofocus, false, 'returning from results must not reopen the keyboard')
  assert.equal(searchField(page).key, ready.key)
  assert.equal(searchField(page).value, 'owner/repo')
  page.unmount()

  const manual = mount(GitHubSearchPage)
  searchField(manual).onFocus()
  manual.tree.props.onAppear()
  assert.equal(searchField(manual).key, initialKey, 'manual focus keeps the original field')
  const history = mount(GitHubSearchPage)
  history.tree.props.onAppear()
  all(history.render()).find(n => n.props.key === 'recent').props.action()
  const shared = mount(GitHubSearchPage, {initialQuery:'swift'})
  shared.tree.props.onAppear()
  const closed = mount(GitHubSearchPage)
  closed.tree.props.onAppear()
  closed.tree.props.onDisappear()
  const unmounted = mount(GitHubSearchPage)
  unmounted.tree.props.onAppear()
  unmounted.unmount()
  await advance(600)
  assert.equal(unmounted.lateWrites, 0)
  assert.equal(searchField(history).value, 'recent')
  assert.equal(searchField(shared).value, 'swift')
  for (const h of [manual, history, shared, closed]) {
    assert.equal(searchField(h).autofocus, false)
    h.unmount()
  }
  console.log('PASS immediate one-shot search focus, manual tap, history, prefill and quick exit')
}

async function searchNavigation() {
  const {visit} = setup()
  const home = visit(0)
  let hides = 0
  global.Keyboard = {visible:true, hide() { hides++; this.visible = false }}
  const keys = new Set(), inputKeys = new Set()
  let search, previousExit
  for (let i = 0; i < 5; i++) {
    const toolbar = all(home.render().props.toolbar)
    toolbar.find(n => n.props.placement === 'topBarTrailing').children[0].props.action()
    const dest = home.render().props.navigationDestination
    assert.equal(home.tree.props.tabBarVisibility, 'hidden', 'do not expose the root tab bar underneath the keyboard')
    assert.equal(hides, i + 1)
    keys.add(dest.content.props.key)
    // 模拟宿主保留上次的导航目的地和组件状态。
    if (!search) search = mount(dest.content.type, dest.content.props)
    else search.render(dest.content.props)
    assert.equal(searchField(search).autofocus, false)
    const exitHome = home.tree.props.onDisappear
    if (i % 2 === 0) {
      search.tree.props.onAppear()
      previousExit?.()
      assert.equal(searchField(search).autofocus, false, 'no keyboard on the moving search page')
      exitHome()
    } else {
      exitHome()
      assert.equal(searchField(search).autofocus, false, 'wait for this search to appear')
      search.tree.props.onAppear()
    }
    previousExit = exitHome
    const input = searchField(search)
    assert.equal(search.tree.props.tabBarVisibility, 'hidden')
    assert.equal(input.autofocus, true, `opening ${i + 1} focuses without a timer when both views are ready`)
    inputKeys.add(input.key)
    input.onFocus()
    global.Keyboard.visible = true
    search.tree.props.onDisappear()
    if (i === 0) home.tree.props.onAppear()
    dest.onChanged(false)
    assert.equal(global.Keyboard.visible, false)
    assert.equal(home.render().props.tabBarVisibility, 'visible')
    assert.equal(home.tree.props.navigationDestination.isPresented, false)
    if (i !== 0) home.tree.props.onAppear()
    assert.equal(hides, i + 2, 'only dismiss once per return')
  }
  assert.equal(keys.size, 5)
  assert.equal(inputKeys.size, 5)
  search.unmount()
  for (const action of ['manual','exit','unmount']) {
    const toolbar = all(home.render().props.toolbar)
    toolbar.find(n => n.props.placement === 'topBarTrailing').children[0].props.action()
    const dest = home.render().props.navigationDestination
    const pending = mount(dest.content.type, dest.content.props)
    pending.tree.props.onAppear()
    if (action === 'manual') searchField(pending).onFocus()
    if (action === 'exit') pending.tree.props.onDisappear()
    if (action === 'unmount') pending.unmount()
    home.tree.props.onDisappear()
    if (action !== 'unmount') {
      assert.equal(searchField(pending).autofocus, false)
      pending.unmount()
    }
    assert.equal(pending.lateWrites, 0)
    dest.onChanged(false)
    home.render().props.onAppear()
  }
  home.unmount()
  delete global.Keyboard
  console.log('PASS five openings, both navigation event orders, stale callbacks, manual input, exit and tab visibility')
}

async function main() {
  await searchFocus()
  await searchNavigation()
  for (const next of ['second', null]) {
    const g = deferred(), n = deferred()
    const h = setup({ listMyGists: () => g.promise, listNotifications: () => n.promise })
    const gists = h.visit(1), inbox = h.visit(2)
    await advance(750)
    assert.equal(h.calls.listMyGists.length, 1)
    assert.equal(h.calls.listNotifications.length, 1)
    h.reset(next)
    g.resolve({ gists: first, hasMore: true })
    n.resolve({ notifications: first, hasMore: true })
    await drain()
    assert.equal(h.store.readCachedGists().length, 0)
    assert.equal(h.store.readCachedNotifications().length, 0)
    assert.equal(h.preload.cachedPagination('gists'), undefined)
    assert.equal(h.preload.cachedPagination('notifications'), undefined)
    assert.doesNotMatch(text(gists), /加载更多 Gist/)
    assert.doesNotMatch(text(inbox), /thread-0/)
  }
  console.log('PASS account change and sign-out discard pending responses')

  const h = setup()
  await advance(800)
  const gists = h.visit(1), inbox = h.visit(2)
  more(gists, '加载更多 Gist')()
  more(inbox, '加载更多消息')()
  await drain()
  assert.deepEqual(h.calls.listMyGists.map(([p]) => p), [1, 2])
  assert.deepEqual(h.calls.listNotifications.map(([o]) => o.page), [1, 2])
  assert.equal(h.store.readCachedGists().length, 51)
  assert.match(text(inbox), /thread-50/)
  inbox.tree.props.onAppear()
  assert.match(text(inbox), /thread-50/)
  assert.equal(more(gists, '加载更多 Gist'), undefined)
  assert.equal(more(inbox, '加载更多消息'), undefined)
  console.log('PASS preloaded Gist and inbox cursors fetch page two, retain results and stop at end')

  const second = deferred(), activities = deferred()
  const race = setup({
    listMyGists: async p => p === 1 ? {gists: first, hasMore:true} : second.promise,
    fetchNotificationActivities: () => activities.promise,
  })
  await advance(800)
  more(race.visit(1), '加载更多 Gist')()
  race.reset('second')
  race.store.writeCachedGists([row('new')])
  second.resolve({gists:[row('old')],hasMore:false})
  activities.resolve({old:{summaryText:'old'}})
  await drain()
  assert.deepEqual(race.store.readCachedGists().map(g => g.id), ['new'])
  assert.deepEqual(race.store.readCachedNotificationActivities(), {})
  console.log('PASS stale pagination and activity results do not overwrite new session')

  const early = setup()
  await advance(120)
  early.visit(1); early.visit(2)
  await advance(800)
  for (const key of ['listMyGists','listStarredGists','listNotifications','fetchNotificationActivities']) {
    assert.equal(early.calls[key].length, 1, key)
  }
  console.log('PASS early tabs skip redundant background loads')

  const slow = deferred()
  const state = setup({listAllMyRepos: () => slow.promise, listStarredRepos: async () => [repo('star')]})
  const home = state.visit(0)
  assert.doesNotMatch(text(home), /没有匹配的仓库/)
  assert.match(text(home), /正在从 GitHub 加载仓库/)
  await advance(3300)
  home.render().props.onAppear()
  assert.equal(state.calls.listAllMyRepos.length, 1)
  assert.equal(state.calls.listStarredRepos.length, 1)
  assert.equal(state.store.readCachedStarredRepos()[0].name, 'star')
  slow.reject(new Error('offline'))
  await drain()
  assert.match(text(home), /offline/)
  assert.equal(state.store.readCachedStarredRepos()[0].name, 'star')
  console.log('PASS no false empty state, no slow revisit duplication, star success survives repo failure')

  const page2 = deferred()
  const late = setup({ listNotifications: async ({ page }) => page === 1
    ? { notifications: first, hasMore: true } : page2.promise })
  await advance(800)
  const lateInbox = late.visit(2)
  more(lateInbox, '加载更多消息')()
  late.reset('second')
  page2.resolve({ notifications: [row('late')], hasMore: false })
  await drain()
  assert.doesNotMatch(text(lateInbox), /thread-late/)
  assert.equal(late.store.readCachedNotifications().length, 0)

  const widget = setup()
  const response = deferred()
  global.fetch = () => response.promise
  now += 300000
  const pending = load('utils/widgetData.ts').loadWidgetSnapshot({ allowNetwork: true })
  widget.reset('second')
  response.resolve({ ok: true, text: async () => JSON.stringify([{ id: 'old', unread: true, full_name: 'user/old' }]) })
  const snap = await pending
  assert.equal(snap.syncedLive, false)
  assert.equal(snap.unreadCount, 0)
  assert.equal(widget.db.has('gitgit.v2.cachedNotifications'), false)
  console.log('PASS stale inbox page and widget response after reset')

  const cold = setup()
  let signatures = 0
  const cached = {...repo('cached'), get topics() { signatures++; return ['topic'] }}
  cold.db.set('gitgit.v2.cachedRepos', [cached])
  cold.db.set('gitgit.v2.cachedStarredRepos', [cached])
  const cachedHome = cold.visit(0)
  assert.ok(all(cachedHome.tree).some(node => node.props?.key === 'all:user/cached'))
  assert.equal(signatures, 0)
  assert.equal(cold.store.writeCachedRepos([cached]), false)
  assert.ok(signatures > 0)
  console.log('PASS cold cache defers signature work and still avoids unchanged writes')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
