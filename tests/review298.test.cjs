const assert = require('node:assert/strict')
const { load, mount, all, deferred } = require('./testHarness.cjs')
const drain = () => new Promise(resolve => setImmediate(resolve))
const repo = { name:'r', fullName:'a/r', private:true, defaultBranch:'main', permissions:{admin:true, push:true, pull:true} }
const empty = async () => []
const offline = async () => { throw Error('offline') }
const response = data => ({ok:true, status:200, headers:new Map(), text:async () => JSON.stringify(data)})
const button = (root,title) => all(root).find(n => n.props.title === title).props.action
const segment = h => all(h.render()).find(n => n.type?.name === 'FilledSegmentedControl').props
function setup(api = {}) {
  const db = new Map(), cache = new Map()
  global.Device = {screen:{width:390}}
  global.Keychain = {get:()=>'mock', contains:()=>true}
  global.Dialog = {confirm:async()=>true, prompt:async()=>'new.txt'}
  global.fetch = offline
  global.Storage = {get:k=>db.get(k), set:(k,v)=>!!db.set(k,v), remove:k=>db.delete(k)}
  const get = path => load(path, {'../api/githubApi':api}, cache)
  const page = (name,props={}) => mount(get(`pages/${name}.tsx`)[name], props)
  return {db,get,page,store:get('services/remoteStore.ts')}
}

async function reviewBase() {
  let base='main', baseSha='A', files=0, merges=0, fail=false
  const {page}=setup({getRepo:async()=>repo, getIssueOrPull:async()=>({number:1,title:'PR',body:'',isPullRequest:true,
    state:'open',labels:[],assignees:[],author:{login:'test'},headRef:'fix',headSha:'H',baseRef:base,baseSha}),
    listIssueComments:empty, listIssueReactions:empty, listPullReviews:empty, listPullReviewComments:empty,
    listCommitCheckRuns:async()=>{
      if(fail) throw Error('offline')
      return Array.from({length:13},(_,i)=>({id:i,name:`ci-${i+1}`,status:'completed',conclusion:i===12?'failure':'success'}))
    },
    listPullFiles:async()=>{files++;return [{filename:`${base}.ts`,status:'modified',additions:1,deletions:0,patch:'@@ -0,0 +1 @@\n+ok'}]},
    mergePullRequest:async()=>{merges++;return {merged:false}}})
  const h=page('GitHubItemDetailPage',{fullName:'a/r',number:1,canWrite:true})
  await drain()
  const checks=JSON.stringify(h.render())
  assert.match(checks,/ci-13/)
  assert.ok(checks.indexOf('ci-13') < checks.indexOf('ci-12'))
  const tab=async v=>{segment(h).onChanged(v);await drain()}
  await tab('files'); await tab('discussion')
  base='release'; fail=true
  await h.render().props.refreshable(); await tab('files')
  assert.match(JSON.stringify(h.render()),/release\.ts/)
  assert.match(JSON.stringify(h.tree),/CI 检查读取失败/)
  await tab('discussion');baseSha='B'
  await h.render().props.refreshable();await tab('files')
  assert.equal(files,3)
  global.Dialog.confirm=async()=>{base='prod';return true}
  button(h.render().props.toolbar.topBarTrailing,'合并 PR（Merge）')();await drain()
  assert.equal(merges,0)
  h.unmount()
}

async function switchAccount() {
  setup()
  const api=load('api/githubApi.ts')
  for(const stop of [1,2,3]) {
    let current='A',calls=0
    global.Keychain.get=()=>current
    global.fetch=async (url,options)=>{
      assert.equal(options.headers.Authorization,'Bearer A')
      if(++calls===stop) current='B'
      return response({object:{sha:'X'},content:{sha:'Y'}})
    }
    await assert.rejects(api.commitRepoFileToNewBranchAndPr('a/r',{
      baseBranch:'main',newBranch:'fix',path:'x.txt',isNew:true,text:'one',commitMessage:'update'}),/账号/)
    assert.equal(calls,stop)
  }
  let current='A',deleted=false
  global.Keychain.get=()=>current
  global.fetch=async(url,o)=>{
    if(o.method==='DELETE') deleted=true
    if(o.method==='PUT'){current='B';return response({content:{sha:'new'}})}
    if(url.includes('contents/new.txt'))return {...response({message:'Not Found'}),ok:false,status:404}
    return response({type:'file',sha:'old',size:1,encoding:'base64',content:'Yg=='})
  }
  await assert.rejects(api.renameRepoFile('a/r',{oldPath:'old.txt',newPath:'new.txt',oldSha:'old',branch:'main',message:'move'}),/未删除/)
  assert.equal(deleted,false)
}

async function addGistFile() {
  const {db}=setup(); db.set('gitgit.githubUser',{login:'a'})
  let writes=0, draft='draft'
  const g={id:'aa01',owner:{login:'a'},description:'demo',files:[{filename:'x.txt',content:'base',size:4}],updatedAt:'2026-01-01'}
  const mocks={
    '../api/githubApi':{getGist:async()=>g,updateGist:async(_,q)=>{
      writes++;g.files=[g.files[0],{filename:'new.txt',content:q.files['new.txt'].content}];return g
    },getGistEmbedCode:()=>'',isGistStarred:async()=>false,listGistComments:async()=>({comments:[],hasMore:false})},
    '../services/localCodeEditor':{createLocalCodeEditorController:()=>({getContent:async()=>draft,get content(){return draft},dispose(){}})}}
  const h=mount(load('pages/GistDetailPage.tsx',mocks).GistDetailPage,{gistId:'aa01',initialGist:g})
  await drain(); button(h.render().props.toolbar.topBarTrailing,'新增文件')();await drain()
  const view=h.render().props.navigationDestination.content,ed=mount(view.type,view.props)
  const save=async()=>{ed.render().props.toolbar.topBarTrailing.props.action();await drain()}
  g.files.push({filename:'NEW.txt',content:'theirs'});await save();assert.equal(writes,0)
  g.files.pop();await save();assert.equal(writes,1)
  draft='next';await save();assert.equal(writes,2)
  g.files.pop();await save();assert.equal(writes,2)
  ed.unmount();h.unmount()
}

async function directories() {
  let fail=true
  const {page}=setup({listRepoBranchDetails:async()=>fail?offline():[{name:'dev'}],
    listRepoTags:async()=>({tags:[]}),listRepoContents:async()=>[{type:'file',name:'ok.js',path:'ok.js'}]})
  const h=page('GitHubFilesPage',{fullName:'a/r',initialBranch:'dev',canWrite:true});await drain()
  assert.match(JSON.stringify(h.render()),/offline/)
  assert.doesNotMatch(JSON.stringify(h.tree),/尚未初始化|当前目录为空/)
  fail=false;await h.tree.props.refreshable();assert.match(JSON.stringify(h.render()),/ok.js/);h.unmount()
  const pending=deferred();let count=0
  const sub=setup({listRepoContents:async()=>count++?[]:[{type:'file',name:'README.md',path:'docs/README.md'}],
    getRepoFileHtml:async()=>pending.promise}).page('GitHubFilesPage',{fullName:'a/r',initialBranch:'dev',dirPath:'docs'})
  await drain();await sub.render().props.refreshable();pending.resolve({path:'docs/README.md',html:'OLD-DOC'});await drain()
  assert.doesNotMatch(JSON.stringify(sub.render()),/OLD-DOC/);sub.unmount()
}

async function fileOverlay() {
  const {ui}=require('./testHarness.cjs')
  const scheme=ui.useColorScheme
  let read=deferred(), calls=0
  const {page}=setup({
    listRepoContents:async()=>[{type:'file',name:'Caiyun.js',path:'Scripts/Caiyun.js',size:1024}],
    loadRepoTextFile:async()=>{ calls++;return read.promise },
  })
  const h=page('GitHubFilesPage',{fullName:'a/r',initialBranch:'main',dirPath:'Scripts',canWrite:true})
  try {
    await drain()
    const tap=()=>all(h.render()).find(n=>n.props.key==='Scripts/Caiyun.js').props.action()
    tap();tap();assert.equal(calls,1)
    const overlay=h.render().props.overlay
    assert.equal(overlay.alignment,'center')
    assert.equal(overlay.content.props.title,'正在读取 Caiyun.js…')
    for (const mode of ['light','dark']) {
      ui.useColorScheme=()=>mode
      const reading=mount(overlay.content.type,overlay.content.props)
      const normal=mount(overlay.content.type,{title:overlay.content.props.title})
      assert.equal(reading.tree.props.background,'clear')
      assert.notEqual(normal.tree.props.background[mode],'clear')
      const card=reading.tree.children[0], original=normal.tree.children[0]
      assert.equal(original.props.overlay.props.stroke.strokeStyle.lineWidth,0.5)
      assert.equal(card.props.overlay,undefined,`no file loading outline in ${mode} mode`)
      assert.deepEqual(card.children,original.children,'same spinner and filename')
      assert.deepEqual(card.props,{...original.props,overlay:card.props.overlay},'preserve material, corners and glow')
      assert.equal(reading.tree.children[0].props.background.style,'regularMaterial')
      assert.equal(reading.tree.children[0].props.shadow.radius,18)
      reading.unmount();normal.unmount()
    }
    read.reject(Error('offline'));await drain()
    assert.equal(h.render().props.overlay,undefined)
    assert.match(JSON.stringify(h.tree.props.toast),/offline/)
    read=deferred();tap();assert.equal(calls,2)
    read.resolve({path:'Scripts/Caiyun.js',sha:'test',text:'demo'});await drain()
    assert.equal(h.render().props.overlay,undefined)
    assert.equal(h.tree.props.navigationDestination.content.type.name,'GitHubFileEditor')
  } finally {ui.useColorScheme=scheme;h.unmount()}
}

async function search() {
  const lookups=[]
  const {page,get}=setup({listRepoTree:async()=>({items:Array.from({length:101},(_,i)=>({path:`thing${i}.ts`,type:'blob'})),truncated:false}),
    searchRepoCode:async()=>({items:[{name:'hit.ts',path:'hit.ts',sha:'H',textMatches:['demo']}],total:1,hasMore:false}),
    loadRepoTextFile:async(_,b,p)=>{lookups.push(b);if(lookups.length===1)throw Error('offline');return {path:p,text:'updated',sha:'other'}}})
  get('services/detailCache.ts').saveRepoSnapshot('a/r',{repo})
  const h=page('RepoCodeSearchPage',{fullName:'a/r',branch:'dev',canWrite:true});await drain()
  const field=()=>all(h.render()).find(n=>n.type==='TextField')
  field().props.onChanged('thing')
  button(h.render(),'加载更多文件（100/101）')()
  assert.equal(all(h.render()).filter(n=>n.type==='Button'&&n.props.key?.startsWith('thing')).length,101)
  segment(h).onChanged('code');field().props.onChanged('demo');button(h.render(),'搜索')();await drain()
  for(let i=0;i<2;i++){
    all(h.render()).find(n=>n.props.key==='hit.ts').props.action();await drain()
    assert.equal(h.render().props.navigationDestination.isPresented,false)
  }
  assert.deepEqual(lookups,['main','main']);h.unmount()
}

async function widgets() {
  const {store,get,db}=setup();const w=get('utils/widgetData.ts')
  const msg={id:'1',unread:true,subject:{title:'t'},repository:repo}
  store.writeCachedNotifications([msg]);const pending=deferred()
  global.fetch=async url=>url.includes('notifications')?pending.promise:response([])
  const task=w.loadWidgetSnapshot({allowNetwork:true})
  db.set('gitgit.v2.cachedNotifications',[{...msg,unread:false}])
  pending.resolve(response([{id:'1',unread:true}]))
  assert.equal((await task).unreadCount,0)
  assert.equal((await w.loadWidgetSnapshot({allowNetwork:false})).unreadCount,0)
  db.delete('gitgit.v2.widgetLastBgSyncAt')
  global.fetch=async url=>url.includes('notifications')?response([]):response([{name:'fresh',full_name:'a/fresh',updated_at:'2026-01-01'}])
  assert.equal((await w.loadWidgetSnapshot()).displayRepos[0].repo.fullName,'a/fresh')
  global.fetch=offline
  assert.equal((await load('utils/widgetData.ts').loadWidgetSnapshot()).displayRepos[0].repo.fullName,'a/fresh')
  assert.deepEqual(store.readCachedRepos().repos,[])
  store.clearRemoteCaches();assert.equal(db.has('gitgit.v2.widgetTopRepos'),false)
  store.writeCachedRepos([{...repo,fork:false}]);assert.ok(store.writeCachedRepos([{...repo,fork:true}]))
  assert.equal(load('services/remoteStore.ts').readCachedRepos().repos[0].fork,true)
}

async function inbox() {
  const row={id:'1',subject:{title:'thread-all'},repository:repo,updatedAt:'2026-01-01',unread:true}
  const {page}=setup({listNotifications:async({participating})=>participating?offline():{notifications:[row],hasMore:true},
    parseNotificationTarget:()=>({kind:'repo'}),fetchNotificationActivities:async()=>({})})
  const h=page('NotificationsPage');await drain();segment(h).onChanged('participating');await drain()
  const out=JSON.stringify(h.render());assert.match(out,/offline/);assert.doesNotMatch(out,/thread-all|加载更多消息/)
  segment(h).onChanged('all');await drain();assert.match(JSON.stringify(h.render()),/thread-all/);h.unmount()
}

async function releases() {
  const pending=deferred();const {page}=setup({listRepoReleases:async()=>({releases:[],hasMore:false}),generateReleaseNotes:()=>pending.promise})
  const h=page('ReleasesPage',{fullName:'a/r',canWrite:true,defaultBranch:'main'});await drain()
  h.render().props.toolbar.topBarTrailing.props.action()
  const sheet=h.render().props.sheet.content,ed=mount(sheet.type,sheet.props)
  const obs=label=>all(ed.render()).find(n=>n.props.label===label).props.observable
  obs('Tag 版本').setValue('v1');button(ed.render(),'一键自动生成更新日志')()
  obs('Tag 版本').setValue('v2');obs('内容').setValue('manual');pending.resolve({name:'one',body:'generated v1'});await drain()
  assert.equal(obs('内容').value,'manual');assert.equal(obs('标题').value,'');ed.unmount();h.unmount()
}

async function workflow() {
  const parse=load('utils/workflowDispatch.ts').parseWorkflowDispatchInputs
  const [target,confirm]=parse(`on:
  workflow_dispatch:
    inputs:
      target:
        type: choice
        options: ["HK, CN", US, 'it''s #1'] # comment
      confirm: {type: boolean, default: true, required: true}`)
  assert.deepEqual(target.options,['HK, CN','US',"it's #1"])
  assert.deepEqual([confirm.type,confirm.defaultValue,confirm.required],['boolean','true',true])
  assert.throws(()=>parse('on:\n  workflow_dispatch:\n    inputs:\n      test: {type: boolean'),/无法可靠解析/)
}

async function pagination() {
  setup();const api=load('api/githubApi.ts')
  let calls=0
  global.fetch=async()=>response(Array.from({length:++calls<=10?100:1},(_,i)=>({name:`r${calls}_${i}`,full_name:`u/r${calls}_${i}`})))
  assert.equal((await api.listStarredRepos()).length,1001)
  const pages=[]
  global.fetch=async url=>{
    const page=Number(new URL(url).searchParams.get('page'));pages.push(page)
    return response({total_commits:251,commits:Array.from({length:page===3?51:100},(_,i)=>({sha:`${page}-${i}`})),
      files:page===1?Array.from({length:300},(_,i)=>({filename:i+'.ts'})):undefined})
  }
  const cmp=await api.compareRepoBranches('a/r','main','dev')
  assert.deepEqual(pages,[1,2,3]);assert.equal(cmp.commits.length,251);assert.equal(cmp.files.length,300);assert.ok(cmp.filesPartial)
  global.fetch=async url=>url.includes('/pulls?')?offline():response([])
  assert.equal((await api.getRepoHomeSummary('a/r','main',7)).openIssuesCount,null)
}

async function documentLink() {
  let copied;global.Pasteboard={setString:async v=>{copied=v}}
  const {page}=setup();const h=page('RepoMarkdownDocPage',{fullName:'a/r',filePath:'README.en.md',branch:'dev/test',preloadedHtml:'<p>Test</p>',initialAnchor:'a b'})
  button(h.render().props.toolbar,'复制文档链接')()
  assert.equal(copied,'https://github.com/a/r/blob/dev/test/README.en.md#a%20b');h.unmount()
}

async function main() {
  for(const test of [reviewBase,switchAccount,addGistFile,directories,fileOverlay,search,widgets,inbox,releases,workflow,pagination,documentLink]) {
    await test();console.log('PASS',test.name)
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
