const assert = require('node:assert/strict')
const {load, mount, all, deferred} = require('./testHarness.cjs')
const drain = () => new Promise(resolve => setImmediate(resolve))
const response = (data, next = false) => ({
  status: 200, ok: true, text: async () => JSON.stringify(data),
  headers: new Map(next ? [['link', '<https://api.github.com/ignored?page=2>; rel="next"']] : []),
})
const repo = { name:'r', fullName:'a/r', private:true, defaultBranch:'main', permissions:{admin:true, push:true, pull:true}, updatedAt:'2026-01-01' }
function setup(api = {}) {
  const db = new Map(), cache = new Map()
  global.Device = {screen:{width:390}}
  global.Storage = { get:k => db.get(k), set:(k,v) => !!db.set(k,v), remove:k => db.delete(k) }
  global.Keychain = {get:()=>'mock', contains:()=>true}
  global.fetch = async () => { throw Error('offline') }
  const get = path => load(path, {'../api/githubApi':api}, cache)
  const page = (name, props = {}) => mount(get(`pages/${name}.tsx`)[name], props)
  return {db, get, page, store:get('services/remoteStore.ts'), preload:get('services/preloader.ts')}
}

async function pagination() {
  setup()
  const api = load('api/githubApi.ts')
  for (const [name, field, arg] of [
    ['listPullCommits'], ['listPullFiles'], ['listPullReviews'], ['listPullReviewComments'],
    ['listWorkflowJobs','jobs'], ['listArtifacts','artifacts'], ['listWorkflows','workflows'],
    ['listRepoMilestones',null,'open'], ['listCommitComments',null,'abc'], ['getRepoCommit','files','abc'],
    ['listRepoCollaborators'], ['listRepoWebhooks'], ['listRepoAssignees'],
    ['listRepoActionsVariables','variables'], ['listRepoActionsSecrets','secrets'],
    ['listCommitCheckRuns','check_runs','abc'], ['listIssueReactions'], ['listCommentReactions'],
  ]) {
    const pages = []
    global.fetch = async url => {
      const page = Number(new URL(url).searchParams.get('page') || 1)
      pages.push(page)
      const rows = Array.from({length:page === 1 ? 100 : 1}, (_,i) => ({
        id:i+1, sha:'abc', name:'x', commit:{message:'m'}, login:'x', filename:`${i}.ts`, status:'modified',
      }))
      return response(field ? {sha:'abc',commit:{message:'m'},[field]:rows,total_count:101} : rows, page===1 && field !== 'jobs')
    }
    const result = await api[name]('a/r',arg || 1)
    assert.deepEqual(pages,[1,2],name)
    assert.equal((result.files || result).length,101,name)
  }
  global.fetch = async () => response({data:{repository:{discussion:{comments:{nodes:[{replies:{nodes:[],pageInfo:{hasNextPage:true}}}]}}}}})
  assert.equal((await api.getRepoDiscussion('a/r',1)).partialReplies,true)
  for (const [method,args] of [['searchAccounts',['demo','user']],['searchRepositories',['demo']],['searchRepoCode',['a/r','demo']],['listIssuesOrPulls',['a/r','issue','all']]]) {
    const urls = []
    global.fetch = async url => {
      const q = new URL(url).searchParams
      urls.push([q.get('page'),q.get('per_page')])
      return response({total_count:1000,items:Array.from({length:25},(_,id)=>({id,login:'x',name:'r',full_name:'a/r',path:'x.ts'}))})
    }
    const last = await api[method](...args,40,25)
    assert.equal(last.hasMore,false)
    assert.equal((last.items || last.repos).length,25)
    await api[method](...args,41,25)
    assert.deepEqual(urls,[['40','25']],method)
  }
  console.log('PASS 18 paginated endpoints, nested discussion limits and 4 search boundaries')
}

async function dispatch() {
  const slow = deferred(), sent = []
  const yaml = name => ({ text:`on:\n  workflow_dispatch:\n    inputs:\n      ${name}:\n        type: string\n        required: true\n        default: ${name}-value` })
  const { page } = setup({
    listWorkflowRuns: async () => ({ runs: [], hasMore: false }),
    listRepoBranches: async () => ['main','dev','failed'],
    listWorkflows: async () => [{ id:7, state:'active', path:'ci.yml', displayName:'CI' }],
    loadRepoTextFile: async (_,ref) => {
      if (ref === 'main') return slow.promise
      if (ref === 'failed') throw Error('offline')
      return yaml(ref)
    },
    dispatchWorkflow: async (_,id,payload) => sent.push(payload),
  })
  const h = page('ActionsPage',{fullName:'a/r',canWrite:true})
  await drain()
  all(h.render().props.toolbar).find(n=>n.props.key==='disp-7').props.action()
  const sheet = () => h.render().props.sheet.content
  const form = mount(sheet().type,sheet().props)
  const select = ref => all(form.render(sheet().props)).find(n=>n.props.title==='运行分支').props.onChanged(ref)
  select('dev')
  await drain()
  slow.resolve(yaml('main'))
  await drain()
  assert.deepEqual(sheet().props.initialValues,{ dev:'dev-value' })
  sheet().props.onConfirm('main',{main:'old'})
  assert.equal(sent.length,0)
  select('failed')
  await drain()
  assert.equal(form.render(sheet().props).props.confirmDisabled,true)
  assert.ok(sheet().props.error.includes('offline'))
  select('dev')
  await drain()
  form.render(sheet().props)
  form.render(sheet().props).props.onConfirm()
  await drain()
  assert.deepEqual(sent,[{ref:'dev',inputs:{dev:'dev-value'}}])
  form.unmount()
  h.unmount()
  console.log('PASS workflow ref race, read error and submitted inputs')
}

async function partialFailures() {
  const blank = async () => []
  const {page} = setup({getRepoFeatureFlags:async()=>({}),listRepoCollaborators:blank,listRepoWebhooks:blank,
    listRepoActionsVariables:blank, listRepoActionsSecrets:async()=>{throw Error('offline')},listRepoDependabotAlerts:blank})
  const h = page('RepoAdvancedSettingsPage',{fullName:'a/r',canAdmin:true,initialTab:'actions'})
  await drain()
  const view = JSON.stringify(h.render())
  assert.ok(view.includes('暂无 Actions 明文变量') && !view.includes('暂无 Actions Secrets') && view.includes('offline'))
  h.unmount()
  global.fetch = async url => {
    if (url.endsWith('clones') || url.endsWith('paths')) throw Error('offline')
    return response(url.endsWith('/views') ? {count:17,uniques:0} : [])
  }
  const s = await load('api/githubApi.ts').getRepoTrafficSummary('a/r')
  assert.deepEqual([s.viewsTotal,s.viewsUniques,s.clonesTotal,s.pathsUnavailable,s.referrersUnavailable],[17,0,null,true,false])
  console.log('PASS partial metrics and failed secrets distinct from zero or empty')
}

async function accounts() {
  const late = deferred(), updates = []
  const {store,preload,page} = setup({
    updateRepoSettings: async (target,patch) => { updates.push([target,patch]); return late.promise },
    listAllMyRepos: async () => [], listStarredRepos: async () => [],
  })
  store.writeCachedRepos([repo])
  preload.markChannelSynced('repos')
  const h = page('RepoListPage')
  const action = all(h.tree).find(n=>n.props.key==='all:a/r').props.trailingSwipeActions.actions.find(n=>n.props.title==='设为公开').props.action
  global.Dialog = { confirm:async()=>false }
  action()
  await drain()
  assert.deepEqual(updates,[])
  global.Dialog.confirm = async () => true
  action()
  await drain()
  assert.deepEqual(updates,[['a/r',{private:false}]])
  store.clearRemoteCaches()
  global.Keychain.get = ()=>'second'
  preload.resetPreloadState()
  store.writeCachedRepos([{...repo,fullName:'b/r'}])
  h.render()
  late.resolve({...repo,private:false})
  await drain()
  assert.deepEqual(store.readCachedRepos().repos.map(r=>r.fullName),['b/r'])
  h.unmount()
  console.log('PASS publish confirmation and late account writes')
}

async function credentialsAndSync() {
  let calls=0
  const fail=async()=>{ calls++;throw Error('offline') }
  const {page,store,db}=setup({checkTokenValidity:async()=>({status:'error'}),clearGitHubApiCaches:()=>{},
    listAllMyRepos:fail,listStarredRepos:fail,listMyGists:fail,listStarredGists:fail,listNotifications:fail})
  store.togglePinnedRepo('a/r')
  store.togglePinnedGist('g')
  store.upsertBookmarkedRepo(repo)
  store.upsertBookmarkedGist({id:'g',files:[]})
  store.addSearchHistory('keep')
  const preferences = [...db.keys()]
  store.writeCachedRepos([repo])
  const h=page('SettingsPage')
  await drain()
  const click=title=>all(h.render()).find(n=>n.type==='Button' && n.children[0]?.props?.title===title).props.action()
  click('立即同步远端数据')
  await drain()
  assert.equal(calls,5)
  assert.ok(JSON.stringify(h.render().props.toast).includes('同步未完成'))
  click('清理本地缓存')
  assert.deepEqual([...db.keys()],preferences)
  h.unmount()
  store.clearRemoteCaches()
  assert.equal(db.size,0)
  let attempts=0
  global.Storage.set=()=>++attempts>1
  assert.throws(()=>store.writeCachedStarredRepos([repo]))
  assert.equal(store.readCachedStarredRepos().length,0)
  assert.ok(store.writeCachedStarredRepos([repo]))
  assert.equal(attempts,2)
  const keyring=new Map()
  let failWrite=()=>false
  global.Keychain={get:k=>keyring.get(k)??null,set:(k,v)=>!failWrite(k,v)&&!!keyring.set(k,v),remove:k=>keyring.delete(k)}
  const auth=load('services/authStore.ts')
  auth.setToken('old','first')
  for(const field of ['username','token','restore']) {
    failWrite=(k,v)=>field==='restore' ? v==='first'||v==='new' : k.endsWith(field)
    assert.throws(()=>auth.setToken('new','second'),field==='restore'?/恢复失败/:/已保留/)
    assert.equal(auth.getToken(),'old')
    if(field!=='restore')assert.deepEqual([...keyring.values()],['first','old'])
  }
  console.log('PASS cache scope, failed manual sync, failed writes retry and Keychain rollback')
}

async function pullReview() {
  let head='A', reject=false
  const empty=async()=>[]
  const {page}=setup({getRepo:async()=>repo,getIssueOrPull:async()=>({number:1,title:`head-${head}`,body:'',isPullRequest:true,state:'open',labels:[],assignees:[],author:{login:'test'},headSha:head}),
    listIssueComments:empty,listIssueReactions:empty,listPullReviews:empty,listCommitCheckRuns:empty,listPullReviewComments:empty,
    listPullFiles:async()=>{
      if(reject)throw Error('offline')
      return [{filename:`${head}.ts`,status:'modified',additions:1,deletions:0,patch:`@@ -0,0 +1 @@\n+${head}`}]
    }})
  const h=page('GitHubItemDetailPage',{fullName:'a/r',number:1,canWrite:true})
  await drain()
  const tab=async v=>{all(h.render()).find(n=>n.type?.name==='FilledSegmentedControl').props.onChanged(v);await drain()}
  await tab('files')
  assert.match(JSON.stringify(h.render()),/A\.ts/)
  await tab('discussion')
  head='B'
  await h.render().props.refreshable()
  reject=true
  await tab('files')
  assert.doesNotMatch(JSON.stringify(h.render()),/正在加载 PR 文件改动|A\.ts/)
  reject=false
  all(h.tree).find(n=>n.props.title==='重新加载').props.action()
  await drain()
  assert.match(JSON.stringify(h.render()),/B\.ts/)
  h.unmount()
  const api=load('api/githubApi.ts'), writes=[]
  const branch={name:'dev',protected:false,commit:{sha:'B'}}
  global.fetch=async (url,options)=>{
    if(options.body)writes.push(JSON.parse(options.body))
    return response(url.endsWith('/branches/dev')?branch:{default_branch:'main',merged:true})
  }
  await api.mergePullRequest('a/r',1,'merge','B')
  await api.submitPullReview('a/r',1,{event:'APPROVE',commitId:'B'})
  assert.deepEqual(writes,[{merge_method:'merge',sha:'B'},{event:'APPROVE',commit_id:'B'}])
  await api.verifyMergedBranch('a/r','dev','B')
  await assert.rejects(api.verifyMergedBranch('a/r','dev','A'))
  branch.protected=true
  await assert.rejects(api.verifyMergedBranch('a/r','dev','B'))
  await assert.rejects(api.verifyMergedBranch('a/r','main','B'))
  console.log('PASS PR head change, retry, revision-bound requests and branch checks')
}

function watchEditor(page) {
  const layer = () => all(page.render()).find(n => n.type?.name === 'FileChangeSwitcher')
  const first = layer()
  const controller = first.props.content.props.controller
  const tabs = mount(first.type, first.props)
  function expect(modified) {
    const next = layer()
    assert.equal(page.tree.props.tabBarVisibility, 'hidden')
    assert.equal(next.type, first.type)
    assert.equal(next.props.content.props.controller, controller)
    const view = tabs.render(next.props)
    assert.equal(view.children[0].children[0].props.controller, controller)
    assert.ok(!all(view).some(n => n.type === 'TabView'))
    const buttons = all(view).filter(n => n.type === 'Button')
    assert.equal(buttons.length, modified ? 2 : 0)
    if (modified) {
      assert.deepEqual(buttons.map(b => b.children[0].children[1].children[0]), ['原内容','改动项'])
    } else {
      assert.equal(view.children.length, 1)
      assert.equal(next.props.selection.value, 0)
    }
  }
  expect(false)
  return { expect, change: () => controller.onContentChanged(), close: () => tabs.unmount(),
    showDiff: () => all(tabs.tree).filter(n => n.type === 'Button')[1].props.action() }
}

async function fileBaselines() {
  const patch=load('utils/patchDiff.ts')
  for(const [a,b] of [['line','line\n'],['line\n','line']]) {
    const diff=patch.diffTextsToFileDiff('f',a,b)
    assert.deepEqual(patch.countDiffLines(diff),{added:1,deleted:1})
    assert.ok(diff.lines.some(x=>x.content.includes('末尾换行')))
  }
  for (const isNew of [true,false]) {
    let live='',sha,direct
    const mocks={
      '../services/localCodeEditor':{createLocalCodeEditorController:()=>({getContent:async()=>live,get content(){return live},dispose(){}})},
      '../api/githubApi':{createRepoTextFile:async()=> 'blob2',saveRepoTextFile:async(_,q)=>{direct=q;return 'blob2'},
        commitRepoFileToNewBranchAndPr:async(_,q)=>{sha=q.sha;return {branchName:'dev',fileSha:'prBlob',pullRequest:{number:1}}}},
    }
    const h=mount(load('pages/GitHubFileEditor.tsx',mocks).GitHubFileEditor,{
      fullName:'a/r',file:{path:'new.txt',sha:isNew?'':'blob1',text:''},branch:'main',isNew})
    assert.equal(h.tree.props.tabBarVisibility,'hidden')
    const submit=async commitToPr=>{
      h.render().props.sheet.content.props.onConfirm({newBranch:'demo',prTitle:'',commitToPr,message:'update'})
      await drain()
    }
    const bar=watchEditor(h)
    live='first';bar.change();bar.expect(true)
    live='';bar.change();bar.expect(false)
    live='alpha\nbeta\n';bar.change();bar.expect(true)
    await submit(false)
    bar.expect(false)
    live='alpha\ngamma\n'
    bar.change();bar.expect(true)
    const layer=()=>all(h.render()).find(n=>n.type?.name==='FileChangeSwitcher').props
    bar.showDiff()
    await new Promise(resolve=>setTimeout(resolve,10))
    assert.deepEqual(layer().stats,{added:1,deleted:1})
    await submit(true)
    assert.equal(sha,'blob2')
    assert.equal(h.render().props.sheet.content.props.branch,'dev')
    bar.expect(false)
    live+='delta\n';bar.change();bar.expect(true)
    await submit(false)
    assert.equal(direct.branch,'dev')
    assert.equal(direct.sha,'prBlob')
    bar.expect(false)
    bar.close()
    h.unmount()
  }
  console.log('PASS saved file versions, new file diff and final newline differences')
}

async function lateData() {
  const slow=deferred()
  const {page,get,store}=setup({getRepo:async()=>repo,listRepoBranchDetails:async()=>[{name:'main'},{name:'dev'}],
    isRepoStarred:async()=>false,getRepoSubscription:async()=> 'participating',getRepoReadmeHtml:async(_,ref)=>({html:`readme-${ref}`,path:'README.md'}),
    getRepoHomeSummary:ref=>slow.promise,getBranchCommitStats:async()=>({commitsCount:42,latestCommit:null})})
  const h=page('RepoDetailPage',{fullName:'a/r',initialRepo:repo})
  await drain()
  all(h.render()).find(n=>n.props.title==='当前分支'&&n.type==='Picker').props.onChanged('dev')
  await drain()
  slow.resolve({commitsCount:3,latestCommit:null})
  await drain()
  const snap=get('services/detailCache.ts').getRepoSnapshot('a/r')
  assert.equal(snap.branch,'dev')
  assert.equal(snap.readmeHtml.html,'readme-dev')
  h.unmount()
  const delay=deferred()
  global.fetch=async url=>url.includes('notifications')?delay.promise:null
  const message=id=>({id,unread:true,subject:{title:id}})
  store.writeCachedNotifications([message('first')])
  const pending=get('utils/widgetData.ts').loadWidgetSnapshot({allowNetwork:true})
  store.writeCachedNotifications([message('second'),message('first')])
  delay.resolve(response([]))
  await pending
  assert.deepEqual(store.readCachedNotifications().map(x=>x.id),['second','first'])
  console.log('PASS late main summary and widget responses cannot replace newer app data')
}

async function inboxAndStars() {
  const row = i => ({id:String(i),description:'item',public:true,files:[],owner:{login:'a'},subject:{title:'test',type:'Issue'},repository:repo,updatedAt:'2026-01-01',unread:i===51})
  const first = Array.from({length:50},(_,i)=>row(i))
  const {page,store,preload} = setup({
    listAllMyRepos:async()=>[], listStarredRepos:async()=>[],
    listMyGists:async()=>({gists:[],hasMore:false}),
    listStarredGists:async n=>({gists:n===1 ? first:[row(51)],hasMore:n===1}),
    listNotifications:async ({page:n})=>({notifications:n===1?first:[row(51)],hasMore:n===1}),
    fetchNotificationActivities:async()=>({}),parseNotificationTarget:()=>({kind:'repo'}),
  })
  await preload.startAppPreload(true,false)
  const g=page('GistsPage'), n=page('NotificationsPage')
  const card=()=>all(g.render()).find(node=>node.type?.name==='BranchOverview').props
  card().onSelectFilter('starred')
  const more=()=>all(g.render()).flatMap(node=>all(node.props.footer)).find(node=>node.props.title==='加载更多星标 Gist')
  more().props.action()
  await drain()
  assert.equal(card().starredCount,51)
  assert.equal(more(),undefined)
  all(n.render()).find(node=>node.type?.name==='FilledSegmentedControl').props.onChanged('unread')
  assert.doesNotMatch(JSON.stringify(n.render()),/全部消息已读/)
  all(n.tree).find(node=>node.props.title==='加载更多消息').props.action()
  await drain()
  assert.equal(store.getCachedUnreadNotificationCount(),1)
  g.unmount()
  n.unmount()
  console.log('PASS page 2 for starred Gists and unread messages outside the first page')
}

async function gistConflict() {
  const {db}=setup()
  db.set('gitgit.githubUser',{login:'a'})
  let content='base', live='base', writes=0
  const gist=()=>({id:'aa01',owner:{login:'a'},description:'demo',files:[{filename:'x.txt',content,size:4}],updatedAt:'2026-01-01'})
  const mocks={
    '../api/githubApi':{getGist:async()=>gist(),updateGist:async()=>{writes++;return gist()},
      getGistEmbedCode:()=>'',isGistStarred:async()=>false,listGistComments:async()=>({comments:[],hasMore:false})},
    '../services/localCodeEditor':{createLocalCodeEditorController:()=>({getContent:async()=>live,get content(){return live},dispose(){}})},
  }
  const h=mount(load('pages/GistDetailPage.tsx',mocks).GistDetailPage,{gistId:'aa01',initialGist:gist()})
  await drain()
  all(h.render()).find(n=>n.props.key==='x.txt').props.action()
  const view=h.render().props.navigationDestination.content
  const editor=mount(view.type,view.props)
  assert.equal(editor.tree.props.tabBarVisibility,'hidden')
  const bar=watchEditor(editor)
  live='base\n';bar.change();bar.expect(true)
  live='base';bar.change();bar.expect(false)
  live='draft';bar.change();bar.expect(true)
  content='changed'
  editor.tree.props.toolbar.topBarTrailing.props.action()
  await drain()
  assert.match(JSON.stringify(editor.render()),/未覆盖/)
  assert.equal(writes,0)
  bar.expect(true)
  content='base'
  editor.tree.props.toolbar.topBarTrailing.props.action()
  await drain()
  assert.equal(writes,1)
  bar.expect(false)
  bar.close()
  editor.unmount()
  h.unmount()
  console.log('PASS Gist changed remotely: no overwrite; unchanged: save once')
}

async function partialWrites() {
  const {page}=setup({createRepo:async()=>repo,createRepoTextFile:async()=>{throw Error('offline')}})
  const h=page('RepoListPage')
  all(h.tree.props.toolbar).find(n=>n.props.placement==='primaryAction').children[0].props.action()
  h.render().props.sheet.content.props.onConfirm({name:'r',initReadme:true,isPrivate:true})
  await drain()
  assert.match(JSON.stringify(h.render().props.toast),/已创建.*README 初始化未确认/)
  assert.equal(h.tree.props.sheet.isPresented,false)
  h.unmount()
  const api=load('api/githubApi.ts')
  const calls=[]
  global.fetch=async (url,options)=>{
    calls.push(options.method)
    if(url.endsWith('/pulls') || options.method==='DELETE') throw Error('offline')
    if(url.includes('contents/new.txt') && options.method==='GET') return {...response({message:'Not Found'}),ok:false,status:404}
    return response({object:{sha:'head'},content:options.method==='GET'?'Yg==':{sha:'newblob'},type:'file',sha:'B',encoding:'base64',size:1})
  }
  const input={oldPath:'old.txt',newPath:'new.txt',oldSha:'A',message:'move',branch:'main'}
  await assert.rejects(api.renameRepoFile('a/r',input),/源文件已更新/)
  assert.deepEqual(calls,['GET','GET'])
  await assert.rejects(api.renameRepoFile('a/r',{...input,oldSha:'B'}),/已创建.*删除未确认/)
  await assert.rejects(api.commitRepoFileToNewBranchAndPr('a/r',{
    baseBranch:'main',newBranch:'demo',path:'x.txt',sha:'blobA',text:'changed',commitMessage:'sample',isNew:false,
  }),/已提交到.*PR 未确认/)
  console.log('PASS partial repository creation, rename and commit-to-PR outcomes')
}

async function main() {
  await inboxAndStars()
  await gistConflict()
  await partialWrites()
  await accounts()
  await credentialsAndSync()
  await pullReview()
  await fileBaselines()
  await lateData()
  await dispatch()
  await partialFailures()
  await pagination()
}
main().catch(e=>{ console.error(e); process.exitCode = 1 })
