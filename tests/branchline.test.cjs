const assert = require('node:assert/strict')
const fs = require('node:fs')
const { load, mount, all, expand, tick } = require('./testHarness.cjs')

const now = new Date().toISOString()
const old = '2020-03-02T00:00:00Z'
const repos = [now, old].map((updatedAt, i) => ({
  name: `demo${i}`, fullName: `test/demo${i}`, updatedAt, private: !!i,
  defaultBranch: 'main', stargazersCount: 6, forksCount: 12, description: 'Sample',
}))
const gists = repos.map(r => ({ id: r.name, public: !r.private, description: r.name,
  updatedAt: r.updatedAt, files: [{ filename: r.name + '.ts', language: 'TypeScript' }] }))
const messages = repos.map(r => ({ id: r.name, unread: true, updatedAt: r.updatedAt,
  repository: r, reason: 'mention', subject: { title: `thread-${r.name}`, type: 'Issue' } }))
const storage = new Map()
global.Device = { screen: { width: 390 } }
global.Storage = { get: k => storage.get(k), set: (k,v) => storage.set(k,v), remove: k => storage.delete(k) }
global.Keychain = { contains: () => true, get: () => 'mock' }
const pending = () => new Promise(() => {})
let readCalls = 0
const mocks = { '../api/githubApi': {
  listMyGists: pending, listStarredGists: pending, listNotifications: pending,
  listAllMyRepos: pending, listStarredRepos: pending, getRepoReadmeHtml: async () => null, parseNotificationTarget: () => ({kind:'repo'}),
  markAllNotificationsRead: async () => { readCalls++ }, getRepo: async () => repos[0],
  listCommitComments: async () => [], getRepoCommit: async () => ({
    sha: 'a'.repeat(40), message: 'Test commit', authorName: 'test', authorEmail: '', stats: { additions: 1, deletions: 1 },
    files: [{ filename: 'app.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ -4,2 +8,2 @@\n-old\n+new\n same' }],
  }),
} }
const cache = new Map()
const get = file => load(file, mocks, cache)
const store = get('services/remoteStore.ts')
const preload = get('services/preloader.ts')
const find = (tree, name) => all(tree).find(n => n.type?.name === name)
const keys = tree => all(tree).filter(n => n.props?.trailingSwipeActions).map(n => n.props.key)

function assertMonochrome(data) {
  const text = JSON.stringify(data)
  for (const [hex, r, g, b] of text.matchAll(/#([\da-f]{2})([\da-f]{2})([\da-f]{2})\b/gi)) {
    assert.ok(r === g && r === b, hex)
  }
  for (const [rgba, r, g, b] of text.matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),/g)) {
    assert.ok(r === g && r === b, rgba)
  }
  assert.doesNotMatch(text, /system(Green|Orange|Blue|Red|Purple|Yellow|Teal|Pink|Indigo|Mint)/)
}

async function main() {
  const theme = get('constants/theme.ts')
  assertMonochrome([theme, get('constants/colors.ts'), theme.githubLabelPalette('00ff00')])
  const luminance = hex => Math.pow((parseInt(hex.slice(1,3),16) / 255 + 0.055) / 1.055, 2.4)
  for (const mode of ['light', 'dark']) {
    const palette = theme.BRANCH
    for (const [fg,bg] of [[palette.ink, palette.surface], [palette.muted, palette.paper],
      [palette.muted, palette.surface], [palette.accent, palette.wash]]) {
      const a = luminance(fg[mode]), b = luminance(bg[mode])
      assert.ok((Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05) >= 4.5)
    }
  }
  const { DiffViewer } = get('components/DiffViewer.tsx')
  for (const [compact, branchStyle] of [[false,false], [true,false], [true,true]]) {
    const viewer = mount(DiffViewer, { compact, branchStyle, nativeAppearance: !branchStyle, diff: { lines: [
      {type: 'del', content: 'old', oldLineNo: 1, segments: [{type: 'changed', text:'old'}]},
      {type: 'add', content: 'new', newLineNo: 1, segments: [{type: 'changed', text:'new'}]},
    ] } })
    const tree = expand(viewer.tree)
    const text = value => all(tree).find(n => n.type === 'Text' && n.children.includes(value)).props
    assert.deepEqual(tree.children[0].props.background, branchStyle ? {light:'#ffedeb', dark:'#3e2525'} : {light:'#ffebe9', dark:'#422b2b'})
    assert.deepEqual(tree.children[1].props.background, branchStyle ? {light:'#dbf6e8', dark:'#174335'} : {light:'#e6ffec', dark:'#203b27'})
    assert.deepEqual(text('+').foregroundStyle, branchStyle ? {light:'#007955', dark:'#71e6b2'} : {light:'#1a7f37', dark:'#3fb950'})
    assert.deepEqual(text('-').foregroundStyle, branchStyle ? {light:'#bf363b', dark:'#ff8984'} : {light:'#cf222e', dark:'#f85149'})
    assert.deepEqual(text('old').background, {light:'rgba(255, 129, 130, 0.4)', dark:'#683936'})
    assert.deepEqual(text('new').background, {light:'#abf2bc', dark:'#285438'})
    viewer.unmount()
  }
  console.log('PASS monochrome shell, original light/dark commit and standard diff colors, inline highlights')
  store.writeCachedRepos(repos)
  store.writeCachedGists(gists)
  store.writeCachedStarredRepos([repos[1]])
  store.writeCachedStarredGists([gists[1]])
  for (const [page, gist] of [['RepoListPage', false], ['GistsPage', true]]) {
    const h = mount(get(`pages/${page}.tsx`)[page])
    const group = all(h.tree).find(n => n.children?.[0]?.type?.name === 'BranchOverview')
    assert.equal(group.type, 'VStack')
    assert.equal(group.props.spacing, 16)
    assert.equal(group.props.listRowInsets, 0)
    assert.equal(group.children.length, 3)
    assert.equal(group.children[1].type.name, 'BranchSearch')
    assert.ok(find(group.children[2], 'ListOrder'))
    assert.equal(all(h.tree).filter(n => n.props.header?.type?.name === 'ListOrder').length, 0)
    const image = all(expand(find(h.tree, 'BranchOverview'))).find(n => n.props.filePath)
    assert.ok(image.props.filePath.endsWith(gist ? 'gist-stack.png' : 'branch-stack.png'))
    assert.ok(fs.existsSync(image.props.filePath))
    const summary = () => find(h.render(), 'BranchOverview')
    const options = ['pinned', 'starred', gist ? 'secret' : 'private']
    const labels = ['已置顶', '已星标', gist ? '私密' : '私有']
    const icons = ['pin', 'star', 'lock']
    function checkFilters(active) {
      const view = summary()
      assert.equal(view.props.activeFilter, active)
      const nodes = all(expand(view))
      assert.ok(!nodes.some(n => n.type === 'Picker' || n.type === 'GeometryReader'))
      const buttons = nodes.filter(n => n.type === 'Button' && n.props.key)
      assert.deepEqual(buttons.map(n => n.props.key), options)
      for (const [i, button] of buttons.entries()) {
        const selected = options[i] === active
        const layer = button.children[0]
        assert.equal(layer.type, 'ZStack')
        assert.deepEqual(layer.props.frame, {minWidth: 0, maxWidth: 'infinity', height: 36})
        const highlight = layer.children.find(n => n.type === 'Capsule')
        assert.equal(!!highlight, selected)
        if (selected) {
          assert.equal(highlight.props.glassEffect.cornerRadius, 18)
          assert.notEqual(highlight.props.fill.light, highlight.props.fill.dark)
          assertMonochrome(highlight.props)
        }
        const label = layer.children.find(n => n.type === 'HStack')
        assert.ok(label.props.padding.horizontal > 0)
        assert.equal(label.children[0].props.systemName, icons[i] + (selected ? '.fill' : ''))
        assert.deepEqual(label.children.slice(1).map(n => n.children[0]), [labels[i], i ? '1' : '0'])
      }
      return buttons
    }
    assert.equal(summary().props.myCount, 2)
    assert.equal(summary().props.restrictedCount, 1)
    for (const [index, key] of options.entries()) {
      checkFilters('all')[index].props.action()
      const selected = checkFilters(key)
      assert.equal(keys(h.tree).length, key === 'pinned' ? 0 : 1)
      selected[index].props.action()
    }
    checkFilters('all')[0].props.action()
    checkFilters('pinned')[1].props.action()
    checkFilters('starred')[2].props.action()
    checkFilters(options[2])
    assert.equal(keys(h.tree).length, 1)
    all(expand(summary())).find(n => n.type === 'Button').props.action()
    checkFilters('all')
    const recent = keys(h.render())
    assert.equal(recent.length, 2)
    const header = find(h.tree, 'ListOrder')
    header.props.onToggle()
    assert.deepEqual(keys(h.render()), [...recent].reverse())
    const search = () => all(expand(find(h.tree, 'BranchSearch')))
    search().find(n => n.type === 'TextField').props.onChanged('demo0')
    assert.equal(keys(h.render()).length, 1)
    search().find(n => n.type === 'Button').props.action()
    assert.equal(keys(h.render()).length, 2)
    const toolbar = all(h.tree.props.toolbar)
    const menu = toolbar.find(n => n.type === 'Menu' && n.props.systemImage === 'plus.circle.fill')
    if (gist) {
      assert.equal(menu.children.length, 4)
    } else {
      assert.equal(h.tree.props.tabBarVisibility, 'visible')
      const row = all(h.tree).find(n => n.props.key === `all:${repos[0].fullName}`)
      all(row).find(n => n.type === 'Button').props.action()
      const detail = h.render().props
      assert.equal(detail.navigationDestination.content.type.name, 'RepoDetailPage')
      assert.equal(detail.tabBarVisibility, 'hidden', 'hide the outer tabs throughout the repository route')
      detail.navigationDestination.onChanged(false)
      assert.equal(h.render().props.tabBarVisibility, 'visible')
      const principal = toolbar.find(n => n.props.placement === 'principal')
      assert.equal(all(principal).some(n => n.type === 'Image'), false)
      assert.equal(principal.children[0].children[0], 'scriptgit')
      assert.equal(menu, undefined)
      const plus = toolbar.find(n => n.props.placement === 'primaryAction').children[0]
      assert.equal(plus.type, 'Button')
      assert.equal(plus.children[0].props.systemName, 'plus.circle.fill')
      plus.props.action()
      assert.equal(h.render().props.sheet.content.type.name, 'CreateRepoSheet')
      h.tree.props.sheet.onChanged(false)
      toolbar.find(n => n.props.placement === 'topBarTrailing').children[0].props.action()
      assert.equal(h.render().props.navigationDestination.content.type.name, 'GitHubSearchPage')
    }
    h.unmount()
  }
  console.log('PASS native summary, local assets, filters, ordering and search')

  const fork = {...repos[1], fork:true, forksCount:0, ownerLogin:'test', ownerAvatarUrl:'https://example.org/avatar.png'}
  store.writeCachedRepos([{...repos[0], fork:false}, fork])
  store.writeCachedStarredRepos([fork])
  store.togglePinnedRepo(fork.fullName)
  const list = mount(get('pages/RepoListPage.tsx').RepoListPage)
  for (const filter of ['all', 'pinned', 'starred', 'private']) {
    if (filter !== 'all') find(list.tree, 'BranchOverview').props.onSelectFilter(filter)
    const rows = all(list.render()).filter(n => n.type?.name === 'RepoRow')
    assert.equal(rows.length, filter === 'all' ? 2 : 1)
    for (const row of rows) {
      const view = row.type(row.props)
      const lines = view.children[1].children
      const title = lines[row.props.repo.ownerLogin ? 1 : 0]
      assert.deepEqual(title.children[0].children, [row.props.repo.name])
      if (row.props.repo.ownerLogin) {
        assert.equal(lines[0].type, 'HStack')
        assert.deepEqual(lines[0].children[0].children, [row.props.repo.ownerLogin])
        assert.equal(lines[1], title)
        const own = row.type({...row.props,currentLogin:'test',forceFullName:false})
        assert.deepEqual(own.children[1].children[0].children[0].children, [row.props.repo.name])
        assert.equal(own.children[1].children[0].children.at(-1).type, 'Text')
      } else assert.equal(lines[0], title)
      assert.equal(title.children[0].props.font, 15)
      assert.equal(title.children[0].props.fontWeight, 'bold')
      const stats = view.children[1].children.at(-1)
      const isFork = row.props.repo.fork
      assert.equal(all(view).filter(n => n.type === 'Text' && n.children.includes('Fork')).length, isFork ? 1 : 0)
      const count = stats.children.find(n => find(n, 'ForkIcon'))
      assert.equal(count.children[1].children[0], isFork ? '0' : '12')
      const updated = get('utils/format.ts').relativeTime(row.props.repo.updatedAt)
      const time = lines[0].children.at(-1)
      assert.equal(stats.props.alignment, 'center')
      assert.ok(stats.children.some(n => all(n).some(c => c.props.systemName === 'star')))
      assert.equal(time.type, 'Text')
      assert.deepEqual(time.children, [updated])
      assert.equal(lines[0].children.at(-2).type, 'Spacer')
      assert.equal(time.props.lineLimit, 1)
      assert.equal(all(view).filter(n => n.children.includes(updated)).length, 1)
      if (filter === 'starred') {
        const repo = {...row.props.repo, fullName:'NginxProxyManager/nginx-proxy-manager',
          ownerLogin:undefined, name:'nginx-proxy-manager', language:'Jupyter Notebook',
          stargazersCount:278600, forksCount:64000, description:null, pushedAt:now, updatedAt:old}
        const content = row.type({...row.props,repo}).children[1]
        assert.equal(content.children.length, 3)
        assert.deepEqual(content.children[0].children[0].children, ['NginxProxyManager'])
        assert.deepEqual(content.children[1].children[0].children, [repo.name])
        const bottom = content.children[2]
        assert.equal(content.children[0].children.at(-1).children[0], get('utils/format.ts').relativeTime(now))
        const language = find(bottom,'LanguageDot')
        assert.equal(language.type(language.props).props.fixedSize, false)
        const undated = row.type({...row.props,repo:{...repo,pushedAt:null,updatedAt:'invalid'}})
        assert.equal(undated.children[1].children[0].children.at(-1).type, 'Spacer')
      }
      if (!isFork) continue
      const badge = title.children[1]
      assert.equal(badge.props.background.type, 'Capsule')
      assert.deepEqual(badge.props.padding, {horizontal:6, vertical:1})
      assert.equal(badge.children[0].props.size, 11)
      assert.equal(badge.children[1].props.font, 11)
      assert.equal(badge.children[0].type.name, 'ForkIcon')
      assert.equal(badge.children[1].children[0], 'Fork')
      assertMonochrome(expand(badge))
      assert.ok(find(view, 'AvatarView'))
      for (const icon of ['lock', 'pin.fill']) assert.ok(all(title).some(n => n.props.systemName === icon))
    }
  }
  list.unmount()
  console.log('PASS top-right update time and independent Fork badge in all four repository filters')

  store.writeCachedNotifications(messages)
  preload.markChannelSynced('notifications', {page: 1, hasMore: true})
  const inbox = mount(get('pages/NotificationsPage.tsx').NotificationsPage)
  const sections = all(inbox.tree).filter(n => n.type === 'Section' && n.props.key)
  assert.deepEqual(sections.map(n => n.props.key), ['今天','更早'])
  assert.deepEqual(sections.map(keys), [['demo0'],['demo1']])
  assert.equal(all(inbox.tree).filter(n => n.props.title === '加载更多消息').length, 1)
  const controls = all(inbox.tree).find(n => n.children?.[0]?.type?.name === 'FilledSegmentedControl')
  const controlSection = all(inbox.tree).find(n => n.type === 'Section' && n.children.includes(controls))
  assert.deepEqual(controlSection.props.listSectionMargins, {edges: 'horizontal', length: 0})
  assert.deepEqual(controls.props.padding, {horizontal: 16})
  assert.equal(controls.props.listRowBackground.props.fill, 'clear')
  assert.equal(controls.children[1].props.background.props.cornerRadius, 16)
  assert.ok(sections.every(section => section.props.listSectionMargins === undefined))
  assert.equal(controls.props.spacing, 16)
  assert.equal(controls.props.listRowInsets, 0)
  assert.equal(inbox.tree.props.listSectionSpacing, 16)
  const menu = () => all(inbox.tree).find(n => n.type === 'Menu' && n.props.label)
  const selection = () => all(menu().props.label).find(n => n.type === 'Text')
  assert.equal(selection().children[0], '全部仓库')
  assert.equal(selection().props.lineLimit, 1)
  assert.deepEqual(menu().children.map(n => n.props.title), ['全部仓库','test/demo0','test/demo1'])
  menu().children[2].props.action()
  assert.deepEqual(keys(inbox.render()), ['demo1'])
  assert.equal(selection().children[0], 'test/demo1')
  assert.equal(menu().children[2].props.systemImage, 'checkmark')
  assert.equal(readCalls, 0)
  menu().children[0].props.action()
  assert.deepEqual(keys(inbox.render()), ['demo0', 'demo1'])
  const mark = all(inbox.tree).find(n => n.type === 'Button' && JSON.stringify(n.children).includes('全部已读'))
  assert.equal(mark.props.disabled, false)
  mark.props.action()
  await tick()
  assert.equal(readCalls, 1)
  assert.equal(store.getCachedUnreadNotificationCount(), 0)
  assert.ok(all(inbox.render()).some(n => n.type === 'Button' && n.props.disabled && JSON.stringify(n.children).includes('全部已读')))
  inbox.unmount()
  console.log('PASS day grouping, single paging button, read all and tab cache')

  const commit = mount(get('pages/CommitDetailPage.tsx').CommitDetailPage, { fullName: repos[0].fullName, sha: 'a'.repeat(40) })
  await tick()
  const diff = () => find(commit.render(), 'DiffViewer').props.diff
  assert.deepEqual(diff().lines.map(l => l.type), ['hunk','del','add','context'])
  const counts = all(commit.tree).filter(n => n.type === 'Text' && ['+','-'].includes(n.children[0]))
  assert.deepEqual(counts.map(n => n.props.foregroundStyle), [{light:'#007955',dark:'#71e6b2'}, {light:'#bf363b',dark:'#ff8984'}])
  const switcher = all(commit.tree).find(n => n.props.options?.some(o => o.value === 'before'))
  for (const [mode, text, line] of [['before','old',4],['after','new',8]]) {
    switcher.props.onChanged(mode)
    assert.deepEqual(diff().lines.slice(1).map(l => [l.content, l.newLineNo]), [[text, line],['same',line+1]])
  }
  switcher.props.onChanged('changes')
  assert.equal(diff().lines.length, 4)
  commit.unmount()
  console.log('PASS before/after patch context line numbers, original diff preserved')

  const render = get('components/WidgetViews.tsx').renderWidgetView
  const snapshot = {total:6, pinnedCount:1, privateCount:2, publicCount:4, starredCount:5, unreadCount:50,
    hasMoreUnread:true, updatedAt:Date.now(), hasToken:true,
    displayRepos:Array.from({length:6}, (_, i) => ({repo:{...repos[0],fullName:`test/r${i}`, name:`r${i}`}, displayName:`r${i}`}))}
  for (const [family, size] of [['systemSmall',2],['systemMedium',3],['systemLarge',5]]) {
    const raw = render(snapshot,family)
    assert.notDeepEqual(raw.props.widgetBackground.light, raw.props.widgetBackground.dark)
    const nodes = all(expand(raw))
    assertMonochrome(nodes)
    assert.equal(nodes.filter(n => n.props.key?.startsWith('test/r')).length, size)
    assert.ok(nodes.some(n => n.props.filePath?.endsWith('icon-84.png')))
    assert.ok(JSON.stringify(nodes).includes('50+'))
  }
  console.log('PASS widget light/dark, 2/3/5 row limits, brand and capped unread count')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
