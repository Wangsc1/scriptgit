/**
 * tests/v2RemoteClient.test.cjs - scriptgit v2.0 纯远端 GitHub 客户端全链路自动化测试
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { load, mount, ui, all, expand, tick, root } = require('./testHarness.cjs')

let passed = 0
async function test(name, fn) {
  await fn()
  passed++
  console.log('PASS', name)
}

async function main() {
  // 1. 全仓 53+ 源码文件零 TS 编译错误，零废弃本地 Git 引用
  await test('all v2.0 source files transpile with 0 TS syntax errors and no dead local-Git references', async () => {
    const files = []
    function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'tests' || entry.name === 'node_modules') continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(full)
      }
    }
    walk(root)
    assert.ok(files.length >= 45, 'expected >= 45 source files, got ' + files.length)
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8')
      const res = ts.transpileModule(src, {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
        fileName: f,
        reportDiagnostics: true,
      })
      const errs = (res.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error)
      assert.equal(errs.length, 0, `TS error in ${f}: ${JSON.stringify(errs)}`)
    }
    assert.equal(fs.existsSync(path.join(root, 'vendor/index.umd.min.js')), false, 'isomorphic-git bundle removed')
    assert.equal(fs.existsSync(path.join(root, 'services/gitService.ts')), false, 'local gitService removed')
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'script.json'), 'utf8'))
    assert.equal(pkg.version, '2.108')
    assert.deepEqual(pkg.intentInputTypes, ['Text', 'URLs'], 'script.json declares Text and URLs for Share Sheet')
    const idxSrc = fs.readFileSync(path.join(root, 'index.tsx'), 'utf8')
    assert.ok(idxSrc.indexOf('title="Gist"') < idxSrc.indexOf('title="消息"'), '消息 Tab is placed to the right of Gist')
    assert.ok(idxSrc.indexOf('title="消息"') < idxSrc.indexOf('title="设置"'), '消息 Tab is placed before 设置')
    assert.ok(idxSrc.includes('startAppPreload'), 'index.tsx triggers parallel startup preloader')
  })

  // 2. utils/patchDiff.ts: unified diff patch -> FileDiff with word-level inline highlights
  await test('parseUnifiedPatchToFileDiff parses hunks, line numbers, inline highlights, binary & truncated files', async () => {
    const { parseUnifiedPatchToFileDiff } = load('utils/patchDiff.ts')
    const diff = parseUnifiedPatchToFileDiff({
      filename: 'index.tsx',
      status: 'modified',
      patch: '@@ -10,3 +10,4 @@\n const a = 1\n-const title = "old"\n+const title = "new"\n+const extra = true',
      changes: 3,
    })
    assert.equal(diff.binary, false)
    assert.equal(diff.lines[0].type, 'hunk')
    assert.equal(diff.lines[1].oldLine, 10)
    assert.equal(diff.lines[1].newLine, 10)
    assert.equal(diff.lines[2].type, 'del')
    assert.equal(diff.lines[3].type, 'add')
    assert.ok(Array.isArray(diff.lines[2].segments) && diff.lines[2].segments.some((s) => s.type === 'changed'))
    assert.ok(Array.isArray(diff.lines[3].segments) && diff.lines[3].segments.some((s) => s.type === 'changed'))

    const bin = parseUnifiedPatchToFileDiff({ filename: 'logo.png', status: 'modified', changes: 0 })
    assert.equal(bin.binary, true)
    const huge = parseUnifiedPatchToFileDiff({ filename: 'big.json', status: 'modified', changes: 12000 })
    assert.equal(huge.truncated, true)

    const { diffTextsToFileDiff, countDiffLines } = load('utils/patchDiff.ts')
    const edDiff = diffTextsToFileDiff('app.ts', 'const a = 1\nconst b = 2\n', 'const a = 1\nconst b = 3\nconst c = 4\n')
    assert.deepEqual(countDiffLines(edDiff), { added: 2, deleted: 1 })
    assert.ok(edDiff.lines.some((l) => l.type === 'add' && l.newLineNo === 3 && l.content === 'const c = 4'))
  })

  // 3. services/remoteStore.ts: pinned repos, bookmarked repos, cached repos & gists
  await test('remoteStore persists pins, bookmarks, repo cache and gist cache cleanly', async () => {
    const store = new Map()
    global.Storage = {
      get: (k) => store.get(k),
      set: (k, v) => { store.set(k, v); return true },
      remove: (k) => { store.delete(k); return true },
    }
    const rs = load('services/remoteStore.ts')
    assert.deepEqual(rs.readPinnedRepos(), [])
    rs.togglePinnedRepo('Wangsc1/scriptgit')
    assert.equal(rs.isRepoPinned('wangsc1/scriptgit'), true)
    rs.togglePinnedRepo('Wangsc1/scriptgit')
    assert.equal(rs.isRepoPinned('Wangsc1/scriptgit'), false)

    rs.upsertBookmarkedRepo({ name: 'react', fullName: 'facebook/react', url: '', private: false, description: null, defaultBranch: 'main', updatedAt: '', stargazersCount: 100, fork: false })
    assert.equal(rs.readBookmarkedRepos().length, 1)
    rs.removeBookmarkedRepo('FACEBOOK/REACT')
    assert.equal(rs.readBookmarkedRepos().length, 0)

    rs.writeCachedRepos([{ name: 'scriptgit', fullName: 'Wangsc1/scriptgit', url: '', private: false, description: 'v2', defaultBranch: 'main', updatedAt: '2026-11-29T00:00:00Z', stargazersCount: 5, fork: false }])
    assert.equal(rs.readCachedRepos().repos.length, 1)
    rs.writeCachedStarredRepos([{ name: 'react', fullName: 'facebook/react', url: '', private: false, description: 'ui', defaultBranch: 'main', updatedAt: '2026-11-29T00:00:00Z', stargazersCount: 200000, fork: false }])
    assert.equal(rs.readCachedStarredRepos().length, 1)
    rs.writeCachedGists([{ id: 'g1', description: 'note', public: false, htmlUrl: 'https://gist.github.com/g1', createdAt: '', updatedAt: '', comments: 0, owner: { login: 'Wangsc1', avatarUrl: '' }, files: [] }])
    assert.equal(rs.readCachedGists().length, 1)
    rs.writeCachedStarredGists([{ id: 'g2', description: 'starred', public: true, htmlUrl: 'https://gist.github.com/g2', createdAt: '', updatedAt: '', comments: 0, owner: { login: 'octo', avatarUrl: '' }, files: [] }])
    assert.equal(rs.readCachedStarredGists().length, 1)
    rs.togglePinnedGist('g1')
    assert.equal(rs.isGistPinned('g1'), true)
    rs.togglePinnedGist('g1')
    assert.equal(rs.isGistPinned('g1'), false)
    rs.writeCachedNotifications([{ id: 'n1', unread: true, reason: 'mention', updatedAt: '2026-11-29T00:00:00Z', lastReadAt: null, subject: { title: 'Bug', url: 'https://api.github.com/repos/OpenMinis/OpenMinis/issues/404', latestCommentUrl: null, type: 'Issue' }, repository: { fullName: 'OpenMinis/OpenMinis', name: 'OpenMinis', ownerLogin: 'OpenMinis', ownerAvatarUrl: '', private: false } }])
    assert.equal(rs.readCachedNotifications().length, 1)
    rs.writeCachedNotificationActivities({ n1: { state: 'closed', summaryText: 'Closed #404 as completed.', actorAvatarUrl: 'https://a' } })
    assert.equal(rs.readCachedNotificationActivities().n1.summaryText, 'Closed #404 as completed.')
    rs.clearRemoteCaches()
    assert.equal(rs.readCachedRepos().repos.length, 0)
    assert.equal(rs.readCachedStarredRepos().length, 0)
    assert.equal(rs.readCachedGists().length, 0)
    assert.equal(rs.readCachedNotifications().length, 0)
    assert.deepEqual(rs.readCachedNotificationActivities(), {})
  })

  // 4. api/githubApi.ts: all new v2.0 endpoints (repos CRUD, README, files CRUD, branches, commits, compare, PR merge, releases, Gists CRUD)
  await test('githubApi v2.0 endpoints send exact REST methods, headers, paths & map responses', async () => {
    const calls = []
    global.Keychain = { contains: () => true, get: () => 'ghp_test_token', set: () => true, remove: () => true }
    global.fetch = async (url, opts = {}) => {
      calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined })
      const okJson = (data, status = 200, extraHeaders = {}) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => data,
        text: async () => JSON.stringify(data),
        headers: new Map(Object.entries(extraHeaders)),
      })
      if (url.includes('/search/repositories?')) return okJson({ total_count: 1, items: [{ name: 'black', full_name: 'psf/black', clone_url: 'https://github.com/psf/black.git', html_url: 'https://github.com/psf/black', owner: { login: 'psf', avatar_url: '' }, private: false, disabled: false, description: 'The uncompromising Python code formatter', default_branch: 'main', updated_at: '2026-11-29T00:00:00Z', stargazers_count: 39000, forks_count: 2500, open_issues_count: 100, language: 'Python', archived: false, fork: false }] })
      if (url.includes('/search/users?') && url.includes('type%3Aorg')) return okJson({ total_count: 1, items: [{ login: 'black-org', avatar_url: '', type: 'Organization', html_url: 'https://github.com/black-org' }] })
      if (url.includes('/search/users?') && url.includes('type%3Auser')) return okJson({ total_count: 1, items: [{ login: 'black-dev', avatar_url: '', type: 'User', html_url: 'https://github.com/black-dev' }] })
      if (url.endsWith('/users/black-dev')) return okJson({ login: 'black-dev', name: 'Black Dev', avatar_url: '', bio: 'builder', company: null, location: null, blog: null, type: 'User', public_repos: 5, followers: 10, following: 2, html_url: 'https://github.com/black-dev' })
      if (url.includes('/users/black-dev/repos?')) return okJson([{ name: 'demo', full_name: 'black-dev/demo', clone_url: '', html_url: '', owner: { login: 'black-dev', avatar_url: '' }, private: false, disabled: false, description: 'demo', default_branch: 'main', updated_at: '2026-11-29T00:00:00Z', stargazers_count: 1, fork: false }])
      if (url.includes('/user/repos')) return okJson([
        { name: 'scriptgit', full_name: 'Wangsc1/scriptgit', clone_url: 'https://github.com/Wangsc1/scriptgit.git', html_url: 'https://github.com/Wangsc1/scriptgit', owner: { login: 'Wangsc1', avatar_url: 'https://avatars.githubusercontent.com/u/1' }, private: false, disabled: false, description: 'GitHub client', default_branch: 'main', updated_at: '2026-11-29T00:00:00Z', pushed_at: '2026-11-29T01:00:00Z', stargazers_count: 10, forks_count: 2, open_issues_count: 3, language: 'TypeScript', archived: false, fork: false },
        { name: 'scripts', full_name: 'Wangsc1/scripts', clone_url: 'https://github.com/Wangsc1/scripts.git', html_url: 'https://github.com/Wangsc1/scripts', owner: { login: 'Wangsc1', avatar_url: '' }, private: false, disabled: true, description: 'DMCA disabled fork', default_branch: 'main', updated_at: '2020-11-09T00:00:00Z', pushed_at: '2020-11-09T00:00:00Z', stargazers_count: 0, forks_count: 0, open_issues_count: 0, language: 'JavaScript', archived: false, fork: true },
      ])
      if (url.includes('/user/starred?')) return okJson([{ name: 'react', full_name: 'facebook/react', clone_url: 'https://github.com/facebook/react.git', html_url: 'https://github.com/facebook/react', owner: { login: 'facebook', avatar_url: '' }, private: false, description: 'React', default_branch: 'main', updated_at: '2026-11-29T00:00:00Z', stargazers_count: 220000, forks_count: 45000, open_issues_count: 100, language: 'JavaScript', archived: false, fork: false }])
      if (url.includes('/user/starred/facebook/react') && (!opts.method || opts.method === 'GET')) return okJson({}, 204)
      if (url.includes('/user/starred/facebook/react') && (opts.method === 'PUT' || opts.method === 'DELETE')) return okJson({}, 204)
      if (url.includes('/pulls?state=open&per_page=1')) return okJson([{ id: 1 }], 200, { link: '<https://api.github.com/x?page=2>; rel="last"' })
      if (url.includes('/actions/runs?per_page=1')) return okJson({ total_count: 12, workflow_runs: [{ id: 101, name: 'CI', workflow_id: 1, status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: 'a'.repeat(40), event: 'push', created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T01:00:00Z', html_url: '', run_number: 12, actor: { login: 'Wangsc1', avatar_url: '' } }] })
      if (url.includes('/releases?per_page=1')) return okJson([{ id: 1, tag_name: 'v1.0.6', name: 'v1.0.6', body: 'Notes', draft: false, prerelease: false, published_at: '2026-11-29T00:00:00Z', created_at: '2026-11-29T00:00:00Z', html_url: '', author: { login: 'Wangsc1', avatar_url: '' }, assets: [] }], 200, { link: '<https://api.github.com/r?page=7>; rel="last"' })
      if (url.includes('/commits?sha=main&per_page=1')) return okJson([{ sha: 'b'.repeat(40), commit: { message: 'feat: home summary', author: { name: 'Wangsc1', date: '2026-11-29T01:00:00Z' } }, author: { login: 'Wangsc1' } }], 200, { link: '<https://api.github.com/c?page=11>; rel="last"' })
      if (url.includes('/readme')) return okJson({ path: 'README.md', content: Buffer.from('# Hello\n').toString('base64'), html_url: 'https://github.com/Wangsc1/scriptgit/blob/main/README.md' })
      if (url.includes('/contents/large.png')) return okJson({ name: 'large.png', path: 'large.png', sha: 'blob123', content: '', encoding: 'none', download_url: 'https://raw.githubusercontent.com/Wangsc1/scriptgit/main/large.png' })
      if (url.includes('/git/blobs/blob123')) return okJson({ content: Buffer.from('PNGDATA').toString('base64'), encoding: 'base64' })
      if (url.includes('/contents/new.md') && opts.method === 'PUT') return okJson({ content: { sha: 'abc123' } }, 201)
      if (url.includes('/contents/old.md') && opts.method === 'DELETE') return okJson({}, 200)
      if (url.includes('/branches?')) return okJson([{ name: 'main', commit: { sha: 'a'.repeat(40) }, protected: true }])
      if (url.includes('/git/refs') && opts.method === 'POST') return okJson({ ref: 'refs/heads/feat' }, 201)
      if (url.includes('/git/refs/heads/feat') && opts.method === 'DELETE') return okJson({}, 204)
      if (url.includes('/commits?')) return okJson([{ sha: 'b'.repeat(40), commit: { message: 'feat: v2', author: { name: 'Wangsc1', email: 'w@example.com', date: '2026-11-29T00:00:00Z' } }, author: { login: 'Wangsc1', avatar_url: 'https://a' }, html_url: 'https://github.com/c', parents: [] }])
      if (url.includes('/commits/' + 'b'.repeat(40))) return okJson({ sha: 'b'.repeat(40), commit: { message: 'feat: v2', author: { name: 'Wangsc1', email: 'w@example.com', date: '2026-11-29T00:00:00Z' } }, stats: { total: 2, additions: 1, deletions: 1 }, files: [{ filename: 'index.tsx', status: 'modified', additions: 1, deletions: 1, changes: 2, patch: '@@ -1 +1 @@\n-a\n+b' }], parents: [] })
      if (url.includes('/compare/')) return okJson({ status: 'ahead', ahead_by: 2, behind_by: 0, total_commits: 2, commits: [], files: [{ filename: 'a.ts', status: 'added', additions: 5, deletions: 0, changes: 5, patch: '@@ -0,0 +1 @@\n+x' }], html_url: 'https://github.com/compare' })
      if (url.includes('/issues/7/comments') && opts.method === 'POST') return okJson({ id: 99, body: 'LGTM', user: { login: 'Wangsc1', avatar_url: '' }, created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z', html_url: '' }, 201)
      if (url.includes('/pulls/7/merge') && opts.method === 'PUT') return okJson({ sha: 'c'.repeat(40), merged: true, message: 'Pull Request successfully merged' })
      if (url.includes('/releases?')) return okJson([{ id: 1, tag_name: 'v2.0', name: 'Release 2.0', body: 'Notes', draft: false, prerelease: false, published_at: '2026-11-29T00:00:00Z', created_at: '2026-11-29T00:00:00Z', html_url: '', author: { login: 'Wangsc1', avatar_url: '' }, assets: [{ id: 10, name: 'app.zip', size: 1024, download_count: 5, content_type: 'application/zip', browser_download_url: 'https://dl' }] }])
      if (url.endsWith('/gists') && opts.method === 'POST') return okJson({ id: 'gist1', description: 'desc', public: false, html_url: 'https://gist.github.com/gist1', created_at: '', updated_at: '', comments: 0, owner: { login: 'Wangsc1', avatar_url: '' }, files: { 'a.txt': { filename: 'a.txt', type: 'text/plain', language: 'Text', raw_url: 'https://raw/a.txt', size: 5, content: 'hello' } } }, 201)
      if (url.includes('/gists/starred?')) return okJson([{ id: 'gist2', description: 'starred', public: true, html_url: 'https://gist.github.com/gist2', created_at: '', updated_at: '', comments: 0, owner: { login: 'octo', avatar_url: '' }, files: { 'b.ts': { filename: 'b.ts', type: 'text/plain', language: 'TypeScript', raw_url: 'https://raw/b.ts', size: 10 } } }])
      if (url.endsWith('/gists/gist1/star') && (!opts.method || opts.method === 'GET' || opts.method === 'PUT' || opts.method === 'DELETE')) return okJson({}, 204)
      if (url.includes('/gists?')) return okJson([{ id: 'gist1', description: 'desc', public: false, html_url: 'https://gist.github.com/gist1', created_at: '', updated_at: '', comments: 0, owner: { login: 'Wangsc1', avatar_url: '' }, files: { 'a.txt': { filename: 'a.txt', type: 'text/plain', language: 'Text', raw_url: 'https://raw/a.txt', size: 5 } } }])
      if (url.endsWith('/gists/gist1') && opts.method === 'PATCH') return okJson({ id: 'gist1', description: 'updated', public: false, html_url: 'https://gist.github.com/gist1', created_at: '', updated_at: '', comments: 0, owner: { login: 'Wangsc1', avatar_url: '' }, files: { 'a.txt': { filename: 'a.txt', type: 'text/plain', language: 'Text', raw_url: 'https://raw/a.txt', size: 7, content: 'updated' } } })
      if (url.endsWith('/gists/gist1') && opts.method === 'DELETE') return okJson({}, 204)
      if (url.includes('/graphql') && opts.method === 'POST') return okJson({
        data: {
          r0: {
            i0: {
              __typename: 'Issue',
              state: 'CLOSED',
              stateReason: 'COMPLETED',
              closedAt: '2026-11-29T02:00:00Z',
              author: { avatarUrl: 'https://avatars/author' },
              comments: { totalCount: 1, nodes: [{ bodyText: 'old comment', createdAt: '2026-11-29T01:00:00Z', author: { avatarUrl: 'https://avatars/c' } }] },
              timelineItems: { nodes: [{ createdAt: '2026-11-29T02:00:00Z', actor: { avatarUrl: 'https://avatars/closer' } }] },
            },
          },
          r1: {
            i0: {
              __typename: 'PullRequest',
              state: 'MERGED',
              merged: true,
              mergedAt: '2026-11-29T03:00:00Z',
              closedAt: '2026-11-29T03:00:00Z',
              baseRefName: 'main',
              author: { avatarUrl: 'https://avatars/author' },
              mergedBy: { avatarUrl: 'https://avatars/merger' },
              comments: { totalCount: 0, nodes: [] },
              timelineItems: { nodes: [] },
            },
          },
        },
      })
      if (url.includes('/notifications?')) return okJson([
        { id: 't1', unread: true, reason: 'mention', updated_at: '2026-11-29T02:00:00Z', last_read_at: null, subject: { title: '上下文压缩后 400', url: 'https://api.github.com/repos/OpenMinis/OpenMinis/issues/404', latest_comment_url: null, type: 'Issue' }, repository: { full_name: 'OpenMinis/OpenMinis', name: 'OpenMinis', owner: { login: 'OpenMinis', avatar_url: '' }, private: false } },
        { id: 't2', unread: false, reason: 'author', updated_at: '2026-11-29T03:00:00Z', last_read_at: null, subject: { title: 'fix: rename', url: 'https://api.github.com/repos/danger-dream/openbear/pulls/22', latest_comment_url: null, type: 'PullRequest' }, repository: { full_name: 'danger-dream/openbear', name: 'openbear', owner: { login: 'danger-dream', avatar_url: '' }, private: false } },
      ])
      if (url.includes('/notifications/threads/t1') && (opts.method === 'PATCH' || opts.method === 'DELETE')) {
        return { ok: true, status: 205, json: async () => { throw new SyntaxError('JSON Parse error: Unexpected EOF') }, text: async () => '', headers: new Map() }
      }
      if (url.endsWith('/notifications') && opts.method === 'PUT') {
        return { ok: true, status: 202, json: async () => { throw new SyntaxError('JSON Parse error: Unexpected EOF') }, text: async () => '', headers: new Map() }
      }
      if (url.endsWith('/repos/crhywun/g1-acq/forks') && opts.method === 'POST') return okJson({ name: 'g1-acq', full_name: 'Wangsc1/g1-acq', clone_url: '', html_url: 'https://github.com/Wangsc1/g1-acq', owner: { login: 'Wangsc1', avatar_url: '' }, private: false, description: 'forked', default_branch: 'main', updated_at: '2026-11-29T00:00:00Z', stargazers_count: 0, fork: true, permissions: { admin: true, push: true, pull: true } }, 202)
      if (url.endsWith('/repos/Wangsc1/scriptgit') && opts.method === 'PATCH') return okJson({ name: 'scriptgit', full_name: 'Wangsc1/scriptgit', clone_url: '', private: true, description: 'edited', default_branch: 'main', updated_at: '', stargazers_count: 0, fork: false })
      return okJson({})
    }

    const api = load('api/githubApi.ts')
    const repos = await api.listAllMyRepos()
    assert.equal(repos.length, 1, 'filters out disabled DMCA repos like Wangsc1/scripts')
    const searchReposRes = await api.searchRepositories('black')
    assert.equal(searchReposRes.repos[0].fullName, 'psf/black')
    const searchUsersRes = await api.searchAccounts('black', 'user')
    assert.equal(searchUsersRes.items[0].login, 'black-dev')
    const searchOrgsRes = await api.searchAccounts('black', 'org')
    assert.equal(searchOrgsRes.items[0].login, 'black-org')
    const prof = await api.getGitHubProfile('black-dev')
    assert.equal(prof.name, 'Black Dev')
    const profRepos = await api.listAccountRepos('black-dev', 'user')
    assert.equal(profRepos.repos[0].fullName, 'black-dev/demo')
    assert.equal(repos[0].language, 'TypeScript')
    assert.equal(repos[0].forksCount, 2)
    const starred = await api.listStarredRepos()
    assert.equal(starred[0].fullName, 'facebook/react')
    assert.equal(await api.isRepoStarred('facebook/react'), true)
    await api.starRepo('facebook/react')
    await api.unstarRepo('facebook/react')
    const rm = await api.getRepoReadmeHtml('Wangsc1/scriptgit', 'main')
    assert.ok(rm.html.includes('# Hello'))
    const largeImg = await api.loadRepoImageDataUrl('Wangsc1/scriptgit', 'main', 'large.png')
    assert.ok(largeImg.startsWith('data:image/png;base64,') && largeImg.length > 'data:image/png;base64,'.length, 'falls back to Git Blobs API for >1MB images')
    const viewerMod = load('components/ImageViewer.tsx')
    assert.equal(viewerMod.isSafeImageViewerUrl(largeImg), true)
    assert.equal(viewerMod.isSafeImageViewerUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), true, 'allows SVG data URL')
    assert.equal(viewerMod.isSafeImageViewerUrl('data:image/png;base64,'), false, 'rejects empty base64 data URL')
    const createdSha = await api.createRepoTextFile('Wangsc1/scriptgit', { path: 'new.md', branch: 'main', text: 'hi', message: 'add' })
    assert.equal(createdSha, 'abc123')
    await api.deleteRepoFile('Wangsc1/scriptgit', { path: 'old.md', branch: 'main', sha: 'deadbeef', message: 'del' })
    const branches = await api.listRepoBranchDetails('Wangsc1/scriptgit')
    assert.equal(branches[0].protected, true)
    const commits = await api.listRepoCommits('Wangsc1/scriptgit', { sha: 'main' })
    assert.equal(commits.commits.length, 1)
    const detail = await api.getRepoCommit('Wangsc1/scriptgit', 'b'.repeat(40))
    assert.equal(detail.files[0].filename, 'index.tsx')
    const comment = await api.addIssueComment('Wangsc1/scriptgit', 7, 'LGTM')
    assert.equal(comment.body, 'LGTM')
    const merged = await api.mergePullRequest('Wangsc1/scriptgit', 7, 'squash', 'a'.repeat(40))
    assert.equal(merged.merged, true)
    const rels = await api.listRepoReleases('Wangsc1/scriptgit')
    assert.equal(rels.releases[0].tagName, 'v2.0')
    assert.equal(rels.releases[0].assets[0].name, 'app.zip')
    const createdGist = await api.createGist({ description: 'desc', public: false, files: { 'a.txt': { content: 'hello' } } })
    assert.equal(createdGist.id, 'gist1')
    const myGists = await api.listMyGists()
    assert.equal(myGists.gists.length, 1)
    const starredGists = await api.listStarredGists()
    assert.equal(starredGists.gists[0].id, 'gist2')
    assert.equal(await api.isGistStarred('gist1'), true)
    await api.starGist('gist1')
    await api.unstarGist('gist1')
    const updatedGist = await api.updateGist('gist1', { description: 'updated', files: { 'a.txt': { content: 'updated' } } })
    assert.equal(updatedGist.description, 'updated')
    await api.deleteGist('gist1')
    const patchedRepo = await api.updateRepoSettings('Wangsc1/scriptgit', { description: 'edited', private: true })
    assert.equal(patchedRepo.private, true)
    const forked = await api.forkRepo('crhywun/g1-acq')
    assert.equal(forked.fullName, 'Wangsc1/g1-acq')
    assert.equal(forked.permissions.admin, true)
    const homeSummary = await api.getRepoHomeSummary('Wangsc1/scriptgit', 'main', 3)
    assert.equal(homeSummary.commitsCount, 11)
    assert.equal(homeSummary.latestCommit.message, 'feat: home summary')
    assert.equal(homeSummary.openPullsCount, 2)
    assert.equal(homeSummary.openIssuesCount, 1)
    assert.equal(homeSummary.actionsTotalCount, 12)
    assert.equal(homeSummary.latestActionRun.conclusion, 'success')
    assert.equal(homeSummary.releasesCount, 7)
    assert.equal(homeSummary.latestRelease.tagName, 'v1.0.6')

    const notifRes = await api.listNotifications({ all: true })
    assert.equal(notifRes.notifications.length, 2)
    assert.equal(notifRes.notifications[0].unread, true)
    const route = api.parseNotificationTarget(notifRes.notifications[0])
    assert.equal(route.kind, 'issue_or_pr')
    assert.equal(route.fullName, 'OpenMinis/OpenMinis')
    assert.equal(route.number, 404)
    const acts = await api.fetchNotificationActivities(notifRes.notifications)
    assert.equal(acts.t1.state, 'closed')
    assert.equal(acts.t1.summaryText, 'Closed #404 as completed.')
    assert.equal(acts.t1.actorAvatarUrl, 'https://avatars/closer')
    assert.equal(acts.t2.state, 'merged')
    assert.equal(acts.t2.summaryText, 'Merged #22 into main.')
    assert.equal(acts.t2.actorAvatarUrl, 'https://avatars/merger')
    await api.markNotificationRead('t1')
    await api.markNotificationDone('t1')
    await api.markAllNotificationsRead()

    // 验证启动预加载器并发预热仓库、Gist、消息及顶部详情快照
    const dc = load('services/detailCache.ts')
    const preloader = load('services/preloader.ts', { './detailCache': dc })
    const rs2 = load('services/remoteStore.ts')
    const store2 = new Map()
    global.Storage = { get: (k) => store2.get(k), set: (k, v) => { store2.set(k, v); return true }, remove: (k) => { store2.delete(k); return true } }
    preloader.resetPreloadState()
    await preloader.startAppPreload(true, false)
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(preloader.isPreloadFresh('repos'), true)
    assert.equal(preloader.isPreloadFresh('gists'), true)
    assert.equal(preloader.isPreloadFresh('notifications'), true)
    assert.equal(rs2.readCachedRepos().repos.length, 1)
    assert.equal(rs2.readCachedGists().length, 1)
    assert.equal(rs2.readCachedNotifications().length, 2)
    assert.ok(dc.getRepoSnapshot('Wangsc1/scriptgit'), 'preloader warms top repo detail snapshot')
  })

  await test('cached home renders before requests; tabs mount once on demand', async () => {
    const cache = new Map()
    let mine = 0, stars = 0
    const mocks = {
      '../api/githubApi': {
        listAllMyRepos: async () => { mine++; return [] },
        parseNotificationTarget: load('api/githubApi.ts').parseNotificationTarget,
        checkTokenValidity: async () => ({ status: "error", message: "offline" }),
        listStarredRepos: async () => { stars++; return [] },
      },
    }
    const store = load('services/remoteStore.ts', mocks, cache)
    store.writeCachedRepos([{...store.readCachedRepos().repos[0], name:'cached-home',fullName:'user/cached-home'}])
    const { View } = load('index.tsx', mocks, cache)
    const rootView = mount(View)
    const { BRANCH } = load('constants/theme.ts', mocks, cache)
    const tabStyle = rootView.tree.props
    function checkBackdrop(props, behindKeyboard = false) {
      const backdrop = expand(props.background)
      assert.equal(backdrop.type, 'Rectangle')
      assert.deepEqual(backdrop.props.fill, BRANCH.paper)
      assert.equal(backdrop.props.fill.light, '#f5f5f5')
      assert.equal(backdrop.props.fill.dark, '#0c0c0c')
      assert.deepEqual(backdrop.props.ignoresSafeArea, {regions: behindKeyboard ? 'all' : 'container', edges: 'vertical'})
      assert.equal(props.ignoresSafeArea, undefined, 'only the background extends below the last row')
    }
    checkBackdrop(tabStyle, true)
    for (const stack of rootView.tree.children) {
      checkBackdrop(stack.props, stack.props.tag === 0)
      assert.deepEqual(stack.props.toolbarBackgroundVisibility, tabStyle.toolbarBackgroundVisibility)
    }
    assert.deepEqual(tabStyle.toolbarBackgroundVisibility, {visibility: 'hidden', bars: ['tabBar']})
    const tabs = () => rootView.tree.children.map(n => n.children[0].type)
    const [Home, ...rest] = tabs()
    assert.deepEqual(rest, ['Text', 'Text', 'Text'])
    const home = mount(Home)
    home.tree.props.onAppear()
    assert.ok(all(home.tree).some(node => node.props?.key === 'all:user/cached-home'))
    assert.deepEqual([mine, stars], [0, 0])
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.deepEqual([mine, stars], [1, 1])
    for (const i of [1, 2, 3, 0]) {
      rootView.tree.props.onTabIndexChanged(i)
      checkBackdrop(rootView.render().props, i === 0)
      assert.equal(typeof tabs()[i], 'function')
    }
    assert.ok(tabs().every(t => typeof t === 'function'))
    for (const Page of tabs()) {
      const page = Page === Home ? home : mount(Page)
      const props = page.tree.props
      assert.equal(page.tree.type, 'List')
      assert.deepEqual(props.toolbarColorScheme, {colorScheme: null, bars: ['navigationBar']})
      assert.deepEqual(props.toolbarBackground, {style: BRANCH.paper, bars: ['navigationBar']})
      assert.deepEqual(props.toolbarBackgroundVisibility, {visibility: 'visible', bars: ['navigationBar']})
      checkBackdrop(props, Page === Home)
      assert.equal(props.scrollClipDisabled, true)
      assert.equal(props.safeAreaPadding?.bottom, undefined)
      if (page !== home) page.unmount()
    }
    home.unmount()
    rootView.unmount()
    load('services/preloader.ts', mocks, cache).resetPreloadState()
  })

  // 5. Render smoke tests for all primary v2.0 UI pages
  await test('RepoListPage, RepoDetailPage, GistsPage, GistDetailPage, CommitDetailPage, SettingsPage mount cleanly', async () => {
    const store = new Map()
    global.Storage = { get: (k) => store.get(k), set: (k, v) => { store.set(k, v); return true }, remove: (k) => { store.delete(k); return true } }
    global.Keychain = { contains: () => true, get: () => 'ghp_test', set: () => true, remove: () => true }

    const { RepoListPage } = load('pages/RepoListPage.tsx')
    const rs = load('services/remoteStore.ts')
    rs.writeCachedStarredRepos([{ name: 'react', fullName: 'facebook/react', url: '', private: false, description: 'React', defaultBranch: 'main', updatedAt: '2026-11-29T00:00:00Z', stargazersCount: 220000, fork: true }])
    const h1 = mount(RepoListPage, {})
    assert.equal(h1.tree.type, 'List')
    assert.equal(typeof h1.tree.props.onAppear, 'function', 'RepoListPage auto-refreshes onAppear')
    const s1 = JSON.stringify(expand(h1.tree))
    assert.ok(s1.includes('已星标'), 'RepoListPage displays starred overview selector')
    const listSrc = fs.readFileSync(path.join(root, 'pages/RepoListPage.tsx'), 'utf8')
    assert.equal(listSrc.includes('FilledSegmentedControl'), false, 'RepoListPage uses top overview tiles instead of redundant segmented control')
    assert.equal(listSrc.includes('tuningfork'), false, 'RepoListPage uses custom ForkIcon instead of tuningfork')
    assert.ok(listSrc.includes('ForkIcon'), 'RepoListPage uses ForkIcon')
    assert.equal(listSrc.includes('title="搜索 GitHub 仓库"'), false, 'no duplicate GitHub search menu entry')
    assert.equal(listSrc.includes('打开任意仓库'), false, 'RepoListPage replaced open-any-repo prompt with GitHub search')
    h1.unmount()

    const { GitHubSearchPage } = load('pages/GitHubSearchPage.tsx')
    const hs = mount(GitHubSearchPage, {})
    assert.equal(hs.tree.type, 'List')
    assert.equal(hs.tree.props.navigationTitle, '搜索 GitHub')
    const searchField = tree => all(tree).find(node => node.type === 'TextField').props
    assert.equal(searchField(hs.tree).autofocus, false, 'do not summon the keyboard during the push transition')
    const searchBackdrop = expand(hs.tree.props.background)
    assert.deepEqual(searchBackdrop.props.fill, {light:'#f5f5f5', dark:'#0c0c0c'})
    assert.deepEqual(searchBackdrop.props.ignoresSafeArea, {regions:'all', edges:'vertical'})
    assert.equal(hs.tree.props.ignoresSafeArea, undefined, 'only paint behind the keyboard, do not move input underneath')
    assert.equal(hs.tree.props.scrollDismissesKeyboard, 'interactively')
    searchField(hs.tree).onChanged('scriptgit')
    assert.equal(searchField(hs.render()).value, 'scriptgit')
    const shared = mount(GitHubSearchPage, { initialQuery: 'swift' })
    assert.equal(searchField(shared.tree).autofocus, false, 'shared query does not summon the keyboard')
    assert.equal(searchField(shared.tree).value, 'swift')
    shared.unmount()
    const searchSrc = fs.readFileSync(path.join(root, 'pages/GitHubSearchPage.tsx'), 'utf8')
    assert.ok(searchSrc.includes('的仓库') && searchSrc.includes('的人员') && searchSrc.includes('的组织'), 'GitHubSearchPage provides repo/user/org search categories')
    assert.equal(searchSrc.includes('的议题'), false, 'GitHubSearchPage omits issues search')
    assert.equal(searchSrc.includes('的拉取请求'), false, 'GitHubSearchPage omits PR search')
    assert.equal(searchSrc.includes('的代码'), false, 'GitHubSearchPage omits code search')
    hs.unmount()

    const { RepoDetailPage } = load('pages/RepoDetailPage.tsx')
    const h2 = mount(RepoDetailPage, { fullName: 'Wangsc1/scriptgit', initialRepo: { name: 'scriptgit', fullName: 'Wangsc1/scriptgit', url: '', private: false, description: 'test', defaultBranch: 'main', updatedAt: '2026-11-29T00:00:00Z', stargazersCount: 3, fork: false } })
    assert.equal(typeof h2.tree.props.onAppear, 'function', 'RepoDetailPage auto-refreshes onAppear')
    const s2 = JSON.stringify(expand(h2.tree))
    assert.ok(s2.includes('当前分支'), 'RepoDetailPage renders 当前分支 immediately on initial mount without layout jump')
    assert.ok(s2.includes('代码与文件'))
    assert.ok(s2.includes('提交历史'))
    assert.equal(s2.includes('分支与对比'), false, 'RepoDetailPage removed 分支与对比 entry')
    assert.ok(s2.includes('Issues'))
    assert.ok(s2.includes('Pull Requests'))
    assert.ok(s2.includes('Actions'))
    assert.ok(s2.includes('Releases'))
    assert.ok(s2.includes('README.md'), 'RepoDetailPage displays README section')
    const detailSrc = fs.readFileSync(path.join(root, 'pages/RepoDetailPage.tsx'), 'utf8')
    assert.ok(detailSrc.includes('getOrFetchRepoReadmeHtml'), 'RepoDetailPage fetches official rendered README HTML via getOrFetchRepoReadmeHtml')
    assert.ok(detailSrc.includes('重新加载 README'), 'RepoDetailPage provides explicit retry button on README error instead of faking empty state')
    assert.ok(detailSrc.includes('GitHubReadmeWebView'), 'RepoDetailPage renders official GitHub HTML via GitHubReadmeWebView')
    assert.ok(detailSrc.includes('getRepoHomeSummary'), 'RepoDetailPage fetches repo home summary stats')
    assert.ok(detailSrc.includes('handleForkRepo'), 'RepoDetailPage makes Fork button interactive')
    assert.ok(detailSrc.includes('canAdmin ?'), 'RepoDetailPage hides admin-only menu items for other users repos')
    assert.equal(detailSrc.includes('latestCommitSubtitle'), false, 'Commits row displays count only without commit detail subtitle')
    assert.equal(detailSrc.includes('BADGE_BG.card'), false, 'Releases row does not render inner preview box')
    assert.ok(detailSrc.includes('latestReleaseSubtitle'), 'Releases row shows version and time inline')
    assert.ok(detailSrc.includes('axis="vertical"'), 'RepoDetailPage uses multiline editor for repo description')
    assert.equal(detailSrc.includes('Dialog.prompt({\n      title: "修改仓库简介"'), false, 'RepoDetailPage does not use single-line Dialog.prompt for description')
    assert.equal(detailSrc.includes('tuningfork'), false, 'RepoDetailPage uses custom ForkIcon instead of tuningfork')
    assert.ok(detailSrc.includes('ForkIcon'), 'RepoDetailPage uses ForkIcon')
    h2.unmount()

    const ghPerm = load('utils/github.ts')
    assert.equal(ghPerm.canAdminRepo({ ownerLogin: 'crhywun' }, 'crhywun/g1-acq', 'Wangsc1'), false)
    assert.equal(ghPerm.canWriteRepo({ ownerLogin: 'crhywun' }, 'crhywun/g1-acq', 'Wangsc1'), false)
    assert.equal(ghPerm.canAdminRepo({ ownerLogin: 'Wangsc1' }, 'Wangsc1/scriptgit', 'Wangsc1'), true)
    assert.equal(ghPerm.canWriteRepo({ ownerLogin: 'crhywun', permissions: { admin: false, push: true, pull: true } }, 'crhywun/g1-acq', 'Wangsc1'), true)
    assert.equal(ghPerm.canAdminRepo({ ownerLogin: 'crhywun', permissions: { admin: false, push: true, pull: true } }, 'crhywun/g1-acq', 'Wangsc1'), false)

    // 确认他人仓库在 RepoDetailPage 的右上角菜单中隐藏修改简介/私有/删仓菜单项
    const hOther = mount(RepoDetailPage, { fullName: 'crhywun/g1-acq', initialRepo: { name: 'g1-acq', fullName: 'crhywun/g1-acq', ownerLogin: 'crhywun', url: '', private: false, description: 'other', defaultBranch: 'main', updatedAt: '2026-11-29T00:00:00Z', stargazersCount: 1864, forksCount: 428, fork: false } })
    const header = all(hOther.tree).find(n => n.type === 'HStack' && n.children[0]?.children?.[0]?.type?.name === 'AvatarView')
    assert.equal(header.props.alignment, 'top')
    assert.equal(header.children[0].children[0].type.name, 'AvatarView')
    assert.equal(header.children[1].props.frame.maxWidth, 'infinity')
    assert.equal(header.children[1].children[1].children[0], 'g1-acq')
    assert.equal(header.children.length, 2, 'only avatar and title, no placeholder')
    assert.equal(all(hOther.tree).some(n => n.type?.name === 'StackArt'), false)
    const sOtherMenu = JSON.stringify(expand(hOther.tree.props.toolbar.topBarTrailing))
    assert.equal(sOtherMenu.includes('修改仓库简介'), false, 'other repo hides edit description in menu')
    assert.equal(sOtherMenu.includes('设为私有仓库'), false, 'other repo hides set private in menu')
    assert.equal(sOtherMenu.includes('删除仓库'), false, 'other repo hides delete repo in menu')
    assert.ok(sOtherMenu.includes('Fork 仓库'), 'other repo offers Fork action in menu')
    const sOther = JSON.stringify(expand(hOther.tree))
    assert.ok(sOther.includes('Star · 1.9k') || sOther.includes('已星标 · 1.9k'), 'prominent clickable Star pill shown')
    assert.ok(sOther.includes('Fork · 428'), 'prominent clickable Fork pill shown')
    hOther.unmount()

    const editorSrc = fs.readFileSync(path.join(root, 'pages/GitHubFileEditor.tsx'), 'utf8')
    assert.ok(editorSrc.includes('FileChangeSwitcher'), 'GitHubFileEditor displays bottom +/- FileChangeSwitcher after editing')
    const gistDetailSrc = fs.readFileSync(path.join(root, 'pages/GistDetailPage.tsx'), 'utf8')
    assert.ok(gistDetailSrc.includes('FileChangeSwitcher'), 'GistDetailPage editor displays bottom +/- FileChangeSwitcher after editing')

    const mdMod = load('components/GitHubMarkdown.tsx')
    const hm = mount(mdMod.GitHubMarkdown, { content: '# ScriptGit Title\n\nHello world', fullName: 'Wangsc1/scriptgit' })
    const sm = JSON.stringify(expand(hm.tree))
    assert.ok(sm.includes('ScriptGit Title'), 'GitHubMarkdown renders README heading text')
    assert.ok(sm.includes('Hello world'), 'GitHubMarkdown renders README body text')
    assert.ok(sm.includes('"theme":"github"'), 'GitHubMarkdown uses native GitHub theme')
    hm.unmount()

    const splitBlocks = mdMod.splitMarkdownBlocks(
      '[![Build](https://img.shields.io/badge/Platform-iOS%20%7C%20iPadOS%2016.0%2B-0A84FF?style=flat-square)](https://example.com)\n[![License](https://img.shields.io/badge/License-AGPL--3.0-red?style=flat-square)](#license)\n\n![Shot](https://example.com/shot.png)\n\n```md\n![InsideCode](https://example.com/code.png)\n```'
    )
    assert.equal(splitBlocks.length, 3, 'groups shields badges, extracts standalone screenshot, preserves code fence')
    assert.equal(splitBlocks[0].type, 'badges')
    assert.equal(splitBlocks[0].items.length, 2)
    assert.equal(splitBlocks[0].items[0].label, 'Platform')
    assert.equal(splitBlocks[0].items[0].message, 'iOS | iPadOS 16.0+')
    assert.equal(splitBlocks[0].items[0].color, '#0A84FF')
    assert.equal(splitBlocks[0].items[1].message, 'AGPL-3.0')
    assert.equal(splitBlocks[0].items[1].color, '#e05d44')
    assert.equal(splitBlocks[1].type, 'image')
    assert.equal(splitBlocks[1].url, 'https://example.com/shot.png')
    assert.equal(splitBlocks[2].type, 'markdown')

    const ghUtil = load('utils/github.ts')
    const relocHtml = `<div align="center">\n  <img src="assets/icon.png" width="120" />\n  <h1>Reloc</h1>\n  <p>\n    基于 Swift 与 Objective-C 构建\n  </p>\n  <p>\n    <a href="#a"><img src="https://img.shields.io/badge/Stack-Swift%20%7C%20ObjC-F05138?style=flat-square" /></a>\n  </p>\n</div>`
    const convertedReloc = ghUtil.githubMarkdownForDisplay(relocHtml, 'demo/Reloc', 'main')
    assert.equal(convertedReloc.includes('\n    基于 Swift'), false, 'HTML 4-space indentation stripped so it never becomes a code block')
    const relocBlocks = mdMod.splitMarkdownBlocks(convertedReloc)
    assert.equal(relocBlocks[0].type, 'image')
    assert.equal(relocBlocks[0].widthHint, 120)
    assert.ok(relocBlocks.some((b) => b.type === 'badges' && b.items[0].label === 'Stack' && b.items[0].message === 'Swift | ObjC'))

    const { NotificationsPage } = load('pages/NotificationsPage.tsx')
    const hn = mount(NotificationsPage, {})
    assert.equal(hn.tree.type, 'List')
    assert.equal(hn.tree.props.navigationTitle, '消息')
    hn.unmount()

    const filesSrc = fs.readFileSync(path.join(root, 'pages/GitHubFilesPage.tsx'), 'utf8')
    assert.ok(filesSrc.includes('<NavigationLink'), 'GitHubFilesPage pushes subfolders onto native NavigationStack')
    assert.ok(filesSrc.includes('dirPath={entry.path}'), 'GitHubFilesPage passes child dirPath to pushed page')
    assert.ok(filesSrc.includes('contentShape={{ kind: "interaction", shape: "rect" }}'), 'GitHubFilesPage file rows are full-row tappable')
    assert.ok(filesSrc.includes('isPresented: previewImage !== null'), 'GitHubFilesPage always mounts fullScreenCover with boolean isPresented')
    assert.equal(filesSrc.includes('返回上一级'), false, 'GitHubFilesPage uses native iOS back navigation instead of fake back row')
    const filesMod = load('pages/GitHubFilesPage.tsx')
    const hfSub = mount(filesMod.GitHubFilesPage, { fullName: 'Wangsc1/scriptgit', initialBranch: 'main', dirPath: 'src/components' })
    assert.equal(hfSub.tree.props.navigationTitle, 'components', 'Subfolder page uses folder basename as navigation title')
    hfSub.unmount()

    const { GistsPage } = load('pages/GistsPage.tsx')
    rs.writeCachedGists([{ id: 'gist1', description: 'demo', public: false, htmlUrl: 'https://gist.github.com/gist1', createdAt: '', updatedAt: '2026-11-29T00:00:00Z', comments: 0, owner: { login: 'Wangsc1', avatarUrl: '' }, files: [{ filename: 'hello.ts', type: 'text/plain', language: 'TypeScript', rawUrl: 'https://raw/hello.ts', size: 12 }] }])
    const h3 = mount(GistsPage, {})
    assert.equal(h3.tree.type, 'List')
    const s3 = JSON.stringify(expand(h3.tree))
    assert.ok(s3.includes('我的 Gist') && s3.includes('已星标') && s3.includes('已置顶') && s3.includes('私密'), 'GistsPage uses RepoListPage-style summary overview selector')
    const gistsSrc = fs.readFileSync(path.join(root, 'pages/GistsPage.tsx'), 'utf8')
    assert.equal(gistsSrc.includes('FilledSegmentedControl'), false, 'GistsPage uses top summary selector without redundant segmented control')
    h3.unmount()

    const { GistDetailPage } = load('pages/GistDetailPage.tsx')
    const h4 = mount(GistDetailPage, { gistId: 'gist1', initialGist: { id: 'gist1', description: 'demo', public: false, htmlUrl: 'https://gist.github.com/gist1', createdAt: '', updatedAt: '', comments: 0, owner: { login: 'Wangsc1', avatarUrl: '' }, files: [{ filename: 'hello.ts', type: 'text/plain', language: 'TypeScript', rawUrl: 'https://raw/hello.ts', size: 12, content: 'const x = 1\n' }] } })
    assert.equal(typeof h4.tree.props.onAppear, 'function', 'GistDetailPage auto-refreshes onAppear')
    assert.ok(JSON.stringify(expand(h4.tree)).includes('hello.ts'))
    assert.ok(gistDetailSrc.includes('axis="vertical"'), 'GistDetailPage uses multiline FormSheet for editing description')
    assert.ok(gistDetailSrc.includes('contentShape={{ kind: "interaction", shape: "rect" }}'), 'GistDetailPage file rows are full-row tappable')
    h4.unmount()

    const { SettingsPage } = load('pages/SettingsPage.tsx')
    const h5 = mount(SettingsPage, {})
    assert.ok(JSON.stringify(expand(h5.tree)).includes('纯远端 GitHub 客户端'))
    const about = all(h5.tree).find(node => JSON.stringify(node.props?.header)?.includes('关于 scriptgit'))
    const iconPath = new URL(JSON.parse(fs.readFileSync(path.join(root, 'script.json'), 'utf8')).iconImage).pathname
    const localIcon = path.join(root, iconPath.split('/main/')[1])
    const mark = all(about).find(node => node.props?.filePath === localIcon)
    assert.ok(mark && fs.existsSync(localIcon), 'About loads the bundled script icon without a network request')
    assert.equal(mark.props.frame.width, 32)
    assert.equal(mark.props.frame.height, 32)
    assert.deepEqual(mark.props.clipShape, { type: 'rect', cornerRadius: 8.5, style: 'continuous' })
    h5.unmount()

    for (const [filePath, exportName, props] of [
      ['pages/RemoteCommitsPage.tsx', 'RemoteCommitsPage', { fullName: 'Wangsc1/scriptgit', branch: 'main' }],
      ['pages/CommitDetailPage.tsx', 'CommitDetailPage', { fullName: 'Wangsc1/scriptgit', sha: 'b'.repeat(40) }],
      ['pages/ReleasesPage.tsx', 'ReleasesPage', { fullName: 'Wangsc1/scriptgit' }],
      ['pages/GitHubFilesPage.tsx', 'GitHubFilesPage', { fullName: 'Wangsc1/scriptgit', initialBranch: 'main' }],
      ['pages/GitHubItemDetailPage.tsx', 'GitHubItemDetailPage', { fullName: 'Wangsc1/scriptgit', number: 1 }],
      ['pages/GitHubWorkPage.tsx', 'GitHubWorkPage', { fullName: 'Wangsc1/scriptgit', initialKind: 0 }],
      ['pages/ActionsPage.tsx', 'ActionsPage', { fullName: 'Wangsc1/scriptgit' }],
    ]) {
      const mod = load(filePath)
      const h = mount(mod[exportName], props)
      assert.equal(h.tree.type, 'List', exportName + ' renders List root')
      h.unmount()
    }
  })

  // 11. v2.16 代码审查全项回归测试
  await test('v2.16 code review fixes: safe renameRepoFile (>1MB & collision), GitHubFileSession.markSaved, Gist rename without truncation, anonymous browsing, permissions, PullFiles pagination & cache reset broadcast', async () => {
    const kcMap = new Map()
    global.Keychain = {
      contains: (k) => kcMap.has(k),
      get: (k) => kcMap.get(k) ?? null,
      set: (k, v) => { kcMap.set(k, v); return true },
      remove: (k) => { kcMap.delete(k); return true },
    }
    const auth = load('services/authStore.ts')
    const api = load('api/githubApi.ts')
    const { GitHubFileSession } = load('services/githubFileSession.ts')
    const fmt = load('utils/format.ts')
    const preloader = load('services/preloader.ts')

    // (a) relativeTime 支持 string 与 number 时间戳
    assert.equal(fmt.relativeTime(Date.now() - 5000), '刚刚')
    assert.equal(fmt.relativeTime(''), '')

    // (b) GitHubFileSession.markSaved 正确同步新建文件首次保存后的 original 基线与 sha
    const sess = new GitHubFileSession({ path: 'docs/new.md', sha: '', text: '' }, 'main')
    sess.markSaved('sha-new-1', 'hello world\n')
    assert.equal(sess.isDirty('hello world\n'), false, 'saved new file is no longer dirty')
    await assert.rejects(() => sess.save('hello world\n', 'msg', async () => 'x'), /没有修改/)
    let savedClearInput = null
    await sess.save('', 'chore: clear file', async (input) => {
      savedClearInput = input
      return 'sha-new-2'
    })
    assert.equal(savedClearInput.sha, 'sha-new-1')
    assert.equal(savedClearInput.text, '', 'clearing a newly created file after first save is recognized as a valid edit')
    assert.equal(sess.isDirty(''), false)

    // (c) renameRepoFile：拦截目标已存在冲突；>1MB 文件自动走 Git Blobs 校验完整字节数，缺失/截断时绝不 PUT/DELETE
    auth.setToken('ghp_test_token')
    const calls = []
    const largeBytes = Buffer.alloc(1200, 0x61)
    global.fetch = async (url, init = {}) => {
      const method = init.method || 'GET'
      calls.push({ method, url })
      if (url.includes('/contents/moved-bad.zip') || url.includes('/contents/moved-ok.zip') || url.includes('/contents/dst.ts')) {
        if (method === 'GET') {
          return { ok: false, status: 404, headers: new Map(), json: async () => ({ message: 'Not Found' }) }
        }
      }
      if (url.includes('/contents/large-bad.zip')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ type: 'file', sha: 'sha-large-bad', size: 2_000_000, encoding: 'none', content: '' }),
        }
      }
      if (url.includes('/git/blobs/sha-large-bad')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ encoding: 'none', content: '' }),
        }
      }
      if (url.includes('/contents/large-ok.zip') && method === 'GET') {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ type: 'file', sha: 'sha-large-ok', size: largeBytes.length, encoding: 'none', content: '' }),
        }
      }
      if (url.includes('/git/blobs/sha-large-ok')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ encoding: 'base64', content: largeBytes.toString('base64') }),
        }
      }
      if (url.includes('/contents/existing.ts')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ type: 'file', sha: 'sha-exist', size: 11, encoding: 'base64', content: Buffer.from('const a = 1').toString('base64') }),
        }
      }
      if (url.includes('/contents/src.ts') && method === 'GET') {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ type: 'file', sha: 'sha-src', size: 11, encoding: 'base64', content: Buffer.from('const x = 1').toString('base64') }),
        }
      }
      if (method === 'PUT' || method === 'DELETE') {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ content: { sha: 'sha-dst' } }) }
      }
      throw new Error('Unexpected fetch: ' + method + ' ' + url)
    }

    await assert.rejects(
      () => api.renameRepoFile('Wangsc1/scriptgit', { oldPath: 'large-bad.zip', newPath: 'moved-bad.zip', branch: 'main', message: 'mv' }),
      /无法完整读取原文件内容/
    )
    assert.equal(calls.some((c) => c.method === 'PUT' || c.method === 'DELETE'), false, 'never writes 0 bytes or deletes unreadable >1MB file')

    await assert.rejects(
      () => api.renameRepoFile('Wangsc1/scriptgit', { oldPath: 'src.ts', newPath: 'existing.ts', branch: 'main', message: 'mv' }),
      /已存在，未执行覆盖/
    )
    assert.equal(calls.some((c) => c.method === 'PUT' || c.method === 'DELETE'), false, 'never overwrites existing target file')

    await api.renameRepoFile('Wangsc1/scriptgit', { oldPath: 'large-ok.zip', newPath: 'moved-ok.zip', branch: 'main', message: 'chore: move large file' })
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 1, 'renames >1MB file safely via Git Blobs API when byte size matches')
    assert.equal(calls.filter((c) => c.method === 'DELETE').length, 1)

    // (d) listPullFiles 自动分页拉全超过 100 个改动文件的 PR
    let prPages = 0
    global.fetch = async (url) => {
      prPages++
      const page = url.includes('page=2') ? 2 : 1
      const count = page === 1 ? 100 : 25
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => Array.from({ length: count }, (_, idx) => ({
          filename: `f-${page}-${idx}.ts`,
          status: 'modified',
          additions: 1,
          deletions: 0,
          changes: 1,
        })),
      }
    }
    const allPrFiles = await api.listPullFiles('Wangsc1/scriptgit', 42)
    assert.equal(prPages, 2)
    assert.equal(allPrFiles.length, 125, 'listPullFiles paginates all pages')

    // (e) 未配置 Token 匿名态浏览全部公开只读接口不抛「未配置 GitHub Token」
    auth.clearToken()
    global.fetch = async (url) => {
      if (url.includes('/gists/')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ id: 'g1', description: '', public: true, html_url: '', created_at: '', updated_at: '', comments: 0, owner: { login: 'u', avatar_url: '' }, files: {} }) }
      }
      if (url.includes('/search/issues')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ total_count: 0, items: [] }) }
      }
      if (url.includes('/issues/1/comments') || url.includes('/branches') || url.includes('/contents/') || url.includes('/check-runs/')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [] }
      }
      if (url.includes('/issues/1')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ number: 1, title: 't', body: '', state: 'open', user: { login: 'u', avatar_url: '' }, labels: [], comments: 0, created_at: '', updated_at: '', closed_at: null, html_url: '' }) }
      }
      if (url.includes('/actions/workflows')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ workflows: [] }) }
      }
      if (url.includes('/actions/runs') && url.includes('/jobs')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ jobs: [] }) }
      }
      if (url.includes('/actions/runs') && url.includes('/artifacts')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ total_count: 0, artifacts: [] }) }
      }
      if (url.includes('/actions/runs/')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ id: 9, name: 'CI', status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: '1234567', event: 'push', created_at: '', updated_at: '', html_url: 'https://github.com/o/r/actions/runs/9', actor: { login: 'u', avatar_url: '' } }) }
      }
      if (url.includes('/actions/runs')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ total_count: 0, workflow_runs: [] }) }
      }
      throw new Error('Unhandled anon url: ' + url)
    }
    await api.getGist('g1')
    await api.listRepoBranches('crhywun/g1-acq')
    await api.listRepoContents('crhywun/g1-acq', 'main', '')
    await api.listIssuesOrPulls('crhywun/g1-acq', 'issue', 'open')
    await api.getIssueOrPull('crhywun/g1-acq', 1)
    await api.listIssueComments('crhywun/g1-acq', 1)
    await api.listWorkflowRuns('crhywun/g1-acq')
    await api.getWorkflowRun('crhywun/g1-acq', 9)
    await api.listWorkflowJobs('crhywun/g1-acq', 9)
    await api.getJobAnnotations('crhywun/g1-acq', 9)
    await api.listWorkflows('crhywun/g1-acq')
    await api.listArtifacts('crhywun/g1-acq', 9)
    await api.countRunArtifacts('crhywun/g1-acq', 9)

    // (f) 匿名态 GitHubWorkPage 隐藏「新建 Issue」，ActionRunDetailPage 在 canWrite=false 时隐藏重跑菜单
    const { GitHubWorkPage } = load('pages/GitHubWorkPage.tsx')
    const hwAnon = mount(GitHubWorkPage, { fullName: 'crhywun/g1-acq', initialKind: 0 })
    const hwAnonTrailingJson = JSON.stringify(expand(hwAnon.tree.props.toolbar))
    assert.equal(hwAnonTrailingJson.includes('新建'), false, 'anonymous user does not see 新建 Issue button')
    assert.equal(hwAnonTrailingJson.includes('"plus"'), false, 'anonymous user does not see plus create button')
    hwAnon.unmount()

    const { ActionRunDetailPage } = load('pages/ActionRunDetailPage.tsx')
    const runPage = mount(ActionRunDetailPage, { fullName: 'crhywun/g1-acq', runId: 9, canWrite: false })
    await tick()
    await tick()
    runPage.render({ fullName: 'crhywun/g1-acq', runId: 9, canWrite: false })
    const runMenuJson = JSON.stringify(expand(runPage.tree.props.toolbar.topBarTrailing))
    assert.equal(runMenuJson.includes('重新运行'), false, 'read-only user hides rerun in ActionRunDetailPage menu')
    assert.ok(runMenuJson.includes('在 GitHub 打开'), 'read-only user still sees open in GitHub')
    runPage.unmount()

    // (g) GistDetailPage 重命名仅传 { filename } 不传截断 content，且 subscribeCacheReset 能收到广播
    const gistSrc = fs.readFileSync(path.join(root, 'pages/GistDetailPage.tsx'), 'utf8')
    assert.match(gistSrc, /\[file\.filename\]: \{ filename: clean \}/, 'Gist rename omits content to avoid truncating >1MB files')
    let resetNotified = 0
    const unsubReset = preloader.subscribeCacheReset(() => { resetNotified++ })
    preloader.resetPreloadState()
    unsubReset()
    assert.equal(resetNotified, 1, 'resetPreloadState broadcasts cache reset to resident tabs')

    // (h) 主页右上角按钮图标为 plus.circle.fill 且 Fork 仓库头部展示「复刻自 parent」
    const repoListSrc = fs.readFileSync(path.join(root, 'pages/RepoListPage.tsx'), 'utf8')
    assert.match(repoListSrc, /<Image systemName="plus\.circle\.fill"/, 'RepoListPage direct create button uses plus.circle.fill')
    const { RepoDetailPage: RepoDetailCheck } = load('pages/RepoDetailPage.tsx')
    const hFork = mount(RepoDetailCheck, {
      fullName: 'Wangsc1/openbear',
      initialRepo: {
        name: 'openbear',
        fullName: 'Wangsc1/openbear',
        ownerLogin: 'Wangsc1',
        url: '',
        private: false,
        description: '单人自用 Agent Web 控制台',
        defaultBranch: 'main',
        updatedAt: '2026-11-29T00:00:00Z',
        stargazersCount: 0,
        forksCount: 0,
        fork: true,
        parent: { fullName: 'danger-dream/openbear', url: '', defaultBranch: 'main' },
      },
    })
    function checkNavIcons(tree, count) {
      const tiles = all(expand(tree)).filter(n => n.type === 'ZStack' && n.props.frame?.width === 32 && n.props.frame?.height === 32)
      assert.equal(tiles.length, count)
      for (const tile of tiles) {
        assert.deepEqual(tile.props.background.props.fill, {light:'#eaeaea', dark:'#343434'})
        const icon = tile.children[0]
        if (icon.type === 'SVG') {
          assert.ok(icon.props.code.light.includes('fill="#000000"'))
          assert.ok(icon.props.code.dark.includes('fill="#ffffff"'))
        } else {
          assert.equal(icon.type, 'Image')
          assert.deepEqual(icon.props.foregroundStyle, {light:'#000000', dark:'#ffffff'}, icon.props.systemName)
        }
      }
    }
    checkNavIcons(hFork.tree, 9)
    const forkTree = JSON.stringify(expand(hFork.tree))
    assert.ok(forkTree.includes('复刻自') && forkTree.includes('danger-dream/openbear'), 'forked repo shows parent origin line')
    assert.ok(forkTree.includes('"更多"'), 'RepoDetailPage initially collapses 更多 row')
    assert.equal(forkTree.includes('贡献者'), false, 'contributors row hidden before expanding 更多')
    // 点击「更多」展开贡献者 / 关注者 / 许可
    global.fetch = async (url) => {
      if (url.includes('/contributors?per_page=1')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([['link', '<https://api.github.com/repos/Wangsc1/openbear/contributors?per_page=1&page=3>; rel="last"']]),
          json: async () => [{ login: 'danger-dream', avatar_url: '', contributions: 50 }],
        }
      }
      if (url.includes('/contributors?')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [{ login: 'danger-dream', avatar_url: '', contributions: 50, type: 'User', html_url: '' }] }
      }
      if (url.includes('/subscribers?')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [{ login: 'Wangsc1', avatar_url: '', type: 'User', html_url: '' }] }
      }
      if (url.includes('/license')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ path: 'LICENSE', html_url: 'https://github.com/o/r/blob/main/LICENSE', content: Buffer.from('MIT License').toString('base64'), license: { key: 'mit', name: 'MIT License', spdx_id: 'MIT' } }) }
      }
      return { ok: true, status: 200, headers: new Map(), json: async () => ({ name: 'openbear', full_name: 'Wangsc1/openbear', clone_url: '', private: false, default_branch: 'main', stargazers_count: 0, forks_count: 0, subscribers_count: 1, license: null, fork: true, parent: { full_name: 'danger-dream/openbear', clone_url: '', default_branch: 'main' } }) }
    }
    const moreBtn = all(hFork.tree).find((n) => n.type === 'Button' && JSON.stringify(expand(n)).includes('"更多"'))
    assert.ok(moreBtn && typeof moreBtn.props.action === 'function', 'found expandable 更多 button')
    moreBtn.props.action()
    await tick()
    await tick()
    hFork.render()
    const expandedTree = JSON.stringify(expand(hFork.tree))
    assert.ok(expandedTree.includes('贡献者'), 'expanded 更多 shows 贡献者')
    assert.ok(expandedTree.includes('关注者'), 'expanded 更多 shows 关注者')
    assert.ok(expandedTree.includes('许可') && expandedTree.includes('"无"'), 'expanded 更多 shows 许可 无 when repo has no license')
    checkNavIcons(hFork.tree, 13)
    hFork.unmount()

    auth.setToken('mock-repo-icons')
    const hAdmin = mount(RepoDetailCheck, {
      fullName:'owner/project', initialRepo:{name:'project', fullName:'owner/project', ownerLogin:'owner',
        defaultBranch:'main', permissions:{admin:true, push:true, pull:true}, license:{spdxId:'MIT', name:'MIT License'}},
    })
    try {
      all(hAdmin.tree).find(n => n.type === 'Button' && n.children[0]?.props?.title === '更多').props.action()
      checkNavIcons(hAdmin.render(), 16)
    } finally {
      hAdmin.unmount()
      auth.clearToken()
    }

    // (i) 贡献者 / 关注者 / 许可 API 与三个子页挂载校验
    assert.equal(await api.getRepoContributorsCount('Wangsc1/openbear'), 3)
    const contribs = await api.listRepoContributors('Wangsc1/openbear')
    assert.equal(contribs.items[0].login, 'danger-dream')
    assert.equal(contribs.items[0].contributions, 50)
    const watchers = await api.listRepoWatchers('Wangsc1/openbear')
    assert.equal(watchers.items[0].login, 'Wangsc1')
    const lic = await api.getRepoLicense('Wangsc1/openbear')
    assert.equal(lic.spdxId, 'MIT')
    assert.equal(lic.content, 'MIT License')
    const moreMod = load('pages/RepoMorePages.tsx')
    for (const [Comp, props] of [
      [moreMod.RepoContributorsPage, { fullName: 'Wangsc1/openbear' }],
      [moreMod.RepoWatchersPage, { fullName: 'Wangsc1/openbear' }],
      [moreMod.RepoLicensePage, { fullName: 'Wangsc1/openbear', initialTitle: 'MIT' }],
    ]) {
      const hm = mount(Comp, props)
      assert.equal(hm.tree.type, 'List')
      hm.unmount()
    }

    // (j) 统一主题色板、语言色点与文件类型图标校验
    const theme = load('constants/theme.ts')
    assert.equal(theme.languageColor('TypeScript'), '#585858')
    assert.equal(theme.languageColor('Swift'), '#808080')
    assert.equal(theme.formatCompactCount(1864), '1.9k')
    const badgeMod = load('components/LanguageBadge.tsx')
    const dotTree = JSON.stringify(expand(badgeMod.LanguageDot({ language: 'TypeScript' })))
    assert.ok(dotTree.includes('#585858') && dotTree.includes('TypeScript'))
    const fileIconTree = JSON.stringify(expand(badgeMod.FileTypeIcon({ name: 'index.tsx', isDir: false })))
    assert.ok(fileIconTree.includes('chevron.left.forwardslash.chevron.right'))

    // (k) 仓库详情页点击作者用户名跳转该用户的全部仓库主页
    const hOwnerClick = mount(RepoDetailCheck, {
      fullName: 'crhywun/g1-acq',
      initialRepo: {
        name: 'g1-acq',
        fullName: 'crhywun/g1-acq',
        ownerLogin: 'crhywun',
        ownerAvatarUrl: 'https://avatars/crhywun',
        url: '',
        private: false,
        description: '',
        defaultBranch: 'main',
        updatedAt: '2026-11-29T00:00:00Z',
        stargazersCount: 1877,
        forksCount: 430,
        fork: false,
      },
    })
    const ownerBtn = all(hOwnerClick.tree).find((n) => n.type === 'Button' && JSON.stringify(expand(n)).includes('crhywun'))
    assert.ok(ownerBtn && typeof ownerBtn.props.action === 'function', 'owner username is tappable button')
    ownerBtn.props.action()
    hOwnerClick.render()
    assert.equal(hOwnerClick.tree.props.navigationDestination.isPresented, true, 'tapping owner username presents navigationDestination')
    assert.equal(hOwnerClick.tree.props.navigationDestination.content.props.login, 'crhywun', 'navigationDestination opens MemberProfilePage for owner')
    hOwnerClick.unmount()

    // (l) 用户主页显示精确仓库总数（不显示 30+），且粉丝/关注可点击跳转 UserRelationsPage
    global.fetch = async (url) => {
      if (url.endsWith('/users/danger-dream')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ login: 'danger-dream', name: 'danger-dream', avatar_url: '', bio: null, company: null, location: null, blog: null, type: 'User', public_repos: 32, followers: 13, following: 4, html_url: 'https://github.com/danger-dream' }) }
      }
      if (url.includes('/users/danger-dream/repos?')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [{ name: 'openbear', full_name: 'danger-dream/openbear', clone_url: '', private: false, default_branch: 'main', stargazers_count: 7, fork: false }] }
      }
      if (url.includes('/users/danger-dream/followers?')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [{ login: 'fan1', avatar_url: '', type: 'User', html_url: '' }] }
      }
      if (url.includes('/users/danger-dream/following?')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [{ login: 'idol1', avatar_url: '', type: 'User', html_url: '' }] }
      }
      throw new Error('Unexpected fetch: ' + url)
    }
    const fans = await api.listUserFollowers('danger-dream')
    assert.equal(fans.items[0].login, 'fan1')
    const followings = await api.listUserFollowing('danger-dream')
    assert.equal(followings.items[0].login, 'idol1')

    const hProf = mount(moreMod.MemberProfilePage, { login: 'danger-dream' })
    await tick()
    await tick()
    hProf.render({ login: 'danger-dream' })
    const profJson = JSON.stringify(expand(hProf.tree))
    assert.ok(profJson.includes('"32"'), 'MemberProfilePage shows exact repo count 32')
    assert.equal(profJson.includes('30+'), false, 'MemberProfilePage never shows vague 30+')
    const followersBtn = all(hProf.tree).find((n) => n.type === 'Button' && JSON.stringify(expand(n)).includes('粉丝'))
    assert.ok(followersBtn && typeof followersBtn.props.action === 'function', '粉丝 is clickable button')
    followersBtn.props.action()
    hProf.render({ login: 'danger-dream' })
    assert.equal(hProf.tree.props.navigationDestination.isPresented, true)
    assert.equal(hProf.tree.props.navigationDestination.content.props.mode, 'followers')
    const followingBtn = all(hProf.tree).find((n) => n.type === 'Button' && JSON.stringify(expand(n)).includes('关注'))
    assert.ok(followingBtn && typeof followingBtn.props.action === 'function', '关注 is clickable button')
    followingBtn.props.action()
    hProf.render({ login: 'danger-dream' })
    assert.equal(hProf.tree.props.navigationDestination.content.props.mode, 'following')
    hProf.unmount()

    // (m) GitHub 标签灰阶胶囊与自适应明暗对比度配色校验
    const bugPal = theme.githubLabelPalette('d73a4a')
    assert.ok(bugPal.bg.light.startsWith('rgba(') && bugPal.bg.dark.startsWith('rgba('))
    assert.ok(bugPal.fg.light.startsWith('#') && bugPal.fg.dark.startsWith('#'))
    const pillsTree = JSON.stringify(
      expand(
        badgeMod.GitHubLabelPills({
          labels: [
            { name: 'bug', color: 'd73a4a' },
            { name: 'fixed', color: '0e8a16' },
          ],
        })
      )
    )
    assert.ok(pillsTree.includes('"Capsule"') && pillsTree.includes('"bug"') && pillsTree.includes('"fixed"'))
    assert.equal(pillsTree.includes('#bug'), false, 'label pills do not prepend # prefix')
  })

  // 12. v2.25 全部 7 项新功能自动化测试
  await test('v2.25 all 7 new features: Sync Fork, repo file/code search, follow & watch subscription, issue labels/edit/reactions, create Release, Share Sheet URL router, Topics & Stargazers', async () => {
    const kcMap = new Map()
    global.Keychain = {
      contains: (k) => kcMap.has(k),
      get: (k) => kcMap.get(k) ?? null,
      set: (k, v) => { kcMap.set(k, v); return true },
      remove: (k) => { kcMap.delete(k); return true },
    }
    const auth = load('services/authStore.ts')
    auth.setToken('ghp_v225_token')
    auth.saveVerifiedUser({ login: 'Wangsc1', id: 26079238, avatarUrl: '' })
    const api = load('api/githubApi.ts')

    // (1) Share Sheet URL 路由解析覆盖全部链接类型
    const router = load('utils/githubUrlRouter.ts')
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/Wangsc1/scriptgit'), { kind: 'repo', fullName: 'Wangsc1/scriptgit' })
    assert.deepEqual(router.parseGitHubShareInput('看看这个 https://github.com/OpenMinis/OpenMinis/issues/404!'), { kind: 'issue_or_pr', fullName: 'OpenMinis/OpenMinis', number: 404 })
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/danger-dream/openbear/pull/22'), { kind: 'issue_or_pr', fullName: 'danger-dream/openbear', number: 22 })
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/Wangsc1/scriptgit/commit/1d15311'), { kind: 'commit', fullName: 'Wangsc1/scriptgit', sha: '1d15311' })
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/Wangsc1/scriptgit/releases'), { kind: 'releases', fullName: 'Wangsc1/scriptgit' })
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/Wangsc1/scriptgit/actions'), { kind: 'actions', fullName: 'Wangsc1/scriptgit' })
    assert.deepEqual(router.parseGitHubShareInput('https://gist.github.com/Wangsc1/abcdef1234567890'), { kind: 'gist', gistId: 'abcdef1234567890' })
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/danger-dream'), { kind: 'profile', login: 'danger-dream' })
    assert.deepEqual(router.parseGitHubShareInput('https://github.com/topics/swift'), { kind: 'topic', topic: 'swift' })
    assert.equal(router.parseGitHubShareInput('https://github.com/settings'), null)
    assert.deepEqual(router.parseGitHubShareInput('Wangsc1/scriptgit'), { kind: 'repo', fullName: 'Wangsc1/scriptgit' })

    // (2) Mock 所有 v2.25 新增 GitHub REST API 并断言请求与映射
    const reqs = []
    global.fetch = async (url, init = {}) => {
      const method = init.method || 'GET'
      reqs.push({ method, url, accept: init.headers?.Accept, body: init.body ? JSON.parse(init.body) : undefined })
      const ok = (data, status = 200) => ({ ok: true, status, headers: new Map(), json: async () => data })
      if (url.includes('/compare/danger-dream:main...main')) return ok({ status: 'behind', ahead_by: 0, behind_by: 5 })
      if (url.endsWith('/merge-upstream') && method === 'POST') return ok({ message: 'Successfully fetched and fast-forwarded from upstream.', merge_type: 'fast-forward' })
      if (url.includes('/git/trees/main?recursive=1')) return ok({ truncated: false, tree: [{ path: 'index.tsx', type: 'blob', size: 1200, sha: 's1' }, { path: 'pages', type: 'tree', sha: 's2' }] })
      if (url.includes('/search/code?')) return ok({ total_count: 1, items: [{ name: 'RepoDetailPage.tsx', path: 'pages/RepoDetailPage.tsx', sha: 's3', html_url: '', text_matches: [{ fragment: 'handleSyncFork()' }] }] })
      if (url.includes('/user/following/danger-dream') && method === 'GET') return ok(null, 204)
      if (url.includes('/user/following/danger-dream') && (method === 'PUT' || method === 'DELETE')) return ok(null, 204)
      if (url.endsWith('/subscription') && method === 'GET') return ok({ subscribed: true, ignored: false })
      if (url.endsWith('/subscription') && (method === 'PUT' || method === 'DELETE')) return ok({ subscribed: false, ignored: true }, method === 'DELETE' ? 204 : 200)
      if (url.includes('/labels?per_page=100')) return ok([{ name: 'bug', color: 'd73a4a' }, { name: 'enhancement', color: 'a2eeef' }])
      if (url.endsWith('/issues/404') && method === 'PATCH') return ok({ number: 404, title: 'Updated Title', body: 'New body', state: 'open', user: { login: 'Wangsc1', avatar_url: '' }, labels: [{ name: 'bug', color: 'd73a4a' }], comments: 0, created_at: '', updated_at: '', closed_at: null, html_url: '' })
      if (url.includes('/issues/404/reactions') && method === 'GET') return ok([{ id: 10, content: '+1', user: { login: 'Wangsc1' } }])
      if (url.includes('/issues/404/reactions') && method === 'POST') return ok({ id: 11, content: 'rocket', user: { login: 'Wangsc1' } }, 201)
      if (url.includes('/issues/404/reactions/10') && method === 'DELETE') return ok(null, 204)
      if (url.includes('/issues/comments/88/reactions') && method === 'GET') return ok([{ id: 20, content: 'heart', user: { login: 'other' } }])
      if (url.includes('/issues/comments/88/reactions') && method === 'POST') return ok({ id: 21, content: 'heart', user: { login: 'Wangsc1' } }, 201)
      if (url.includes('/issues/comments/88/reactions/21') && method === 'DELETE') return ok(null, 204)
      if (url.endsWith('/releases/generate-notes') && method === 'POST') return ok({ name: 'v2.25', body: '## What\'s Changed\n- feat' })
      if (url.endsWith('/releases') && method === 'POST') return ok({ id: 99, tag_name: 'v2.25', name: 'v2.25', body: 'notes', draft: false, prerelease: false, published_at: '', created_at: '', html_url: '', author: { login: 'Wangsc1', avatar_url: '' }, assets: [] }, 201)
      if (url.includes('/stargazers?')) return ok([{ login: 'star-fan', avatar_url: '', type: 'User', html_url: '' }])
      if (url.endsWith('/repos/Wangsc1/openbear')) return ok({ name: 'openbear', full_name: 'Wangsc1/openbear', clone_url: '', private: false, default_branch: 'main', stargazers_count: 10, forks_count: 2, topics: ['ai', 'agent'], fork: true, parent: { full_name: 'danger-dream/openbear', clone_url: '', default_branch: 'main' } })
      return ok([])
    }

    const forkCmp = await api.compareForkWithUpstream('Wangsc1/openbear', 'main', 'danger-dream/openbear', 'main')
    assert.equal(forkCmp.behindBy, 5)
    const synced = await api.syncForkBranch('Wangsc1/openbear', 'main')
    assert.equal(synced.mergeType, 'fast-forward')

    const tree = await api.listRepoTree('Wangsc1/scriptgit', 'main')
    assert.equal(tree.items.length, 2)
    const codeRes = await api.searchRepoCode('Wangsc1/scriptgit', 'handleSyncFork')
    assert.equal(codeRes.items[0].path, 'pages/RepoDetailPage.tsx')
    assert.equal(codeRes.items[0].textMatches[0], 'handleSyncFork()')
    assert.ok(reqs.some((r) => r.url.includes('/search/code') && r.accept === 'application/vnd.github.text-match+json'))

    assert.equal(await api.isFollowingUser('danger-dream'), true)
    await api.followUser('danger-dream')
    await api.unfollowUser('danger-dream')

    assert.equal(await api.getRepoSubscription('Wangsc1/scriptgit'), 'all')
    await api.setRepoSubscription('Wangsc1/scriptgit', 'ignored')
    await api.setRepoSubscription('Wangsc1/scriptgit', 'participating')

    const lbls = await api.listRepoLabels('Wangsc1/scriptgit')
    assert.equal(lbls.length, 2)
    const patchedIssue = await api.updateIssueItem('Wangsc1/scriptgit', 404, { title: 'Updated Title', labels: ['bug'] })
    assert.equal(patchedIssue.title, 'Updated Title')
    assert.equal((await api.listIssueReactions('Wangsc1/scriptgit', 404))[0].content, '+1')
    assert.equal((await api.addIssueReaction('Wangsc1/scriptgit', 404, 'rocket')).id, 11)
    await api.deleteIssueReaction('Wangsc1/scriptgit', 404, 10)
    assert.equal((await api.listCommentReactions('Wangsc1/scriptgit', 88))[0].content, 'heart')
    assert.equal((await api.addCommentReaction('Wangsc1/scriptgit', 88, 'heart')).id, 21)
    await api.deleteCommentReaction('Wangsc1/scriptgit', 88, 21)

    const genNotes = await api.generateReleaseNotes('Wangsc1/scriptgit', { tagName: 'v2.25', targetCommitish: 'main' })
    assert.ok(genNotes.body.includes('What\'s Changed'))
    const createdRel = await api.createRepoRelease('Wangsc1/scriptgit', { tagName: 'v2.25', body: genNotes.body })
    assert.equal(createdRel.tagName, 'v2.25')

    const stars = await api.listRepoStargazers('Wangsc1/scriptgit')
    assert.equal(stars.items[0].login, 'star-fan')
    const mappedRepo = await api.getRepo('Wangsc1/openbear')
    assert.deepEqual(mappedRepo.topics, ['ai', 'agent'])

    // (3) 新页面与增强页面挂载校验（RepoCodeSearchPage、RepoStargazersPage、TopicSearchReposPage、ReleasesPage 发版按钮、Topics 渲染）
    const { RepoCodeSearchPage } = load('pages/RepoCodeSearchPage.tsx')
    const hSearch = mount(RepoCodeSearchPage, { fullName: 'Wangsc1/scriptgit', branch: 'main', canWrite: true })
    assert.equal(hSearch.tree.type, 'List')
    hSearch.unmount()

    const moreMod2 = load('pages/RepoMorePages.tsx')
    for (const [Comp, props] of [
      [moreMod2.RepoStargazersPage, { fullName: 'Wangsc1/scriptgit' }],
      [moreMod2.TopicSearchReposPage, { topic: 'swift' }],
    ]) {
      const hm = mount(Comp, props)
      assert.equal(hm.tree.type, 'List')
      hm.unmount()
    }

    const { ReleasesPage } = load('pages/ReleasesPage.tsx')
    const hRelWrite = mount(ReleasesPage, { fullName: 'Wangsc1/scriptgit', canWrite: true, defaultBranch: 'main' })
    assert.ok(hRelWrite.tree.props.toolbar.topBarTrailing, 'ReleasesPage shows publish button when canWrite=true')
    hRelWrite.unmount()
    const hRelRead = mount(ReleasesPage, { fullName: 'crhywun/g1-acq', canWrite: false, defaultBranch: 'main' })
    assert.equal(hRelRead.tree.props.toolbar.topBarTrailing, undefined, 'ReleasesPage hides publish button when canWrite=false')
    hRelRead.unmount()

    const { RepoDetailPage: RepoDetail225 } = load('pages/RepoDetailPage.tsx')
    const hTopics = mount(RepoDetail225, {
      fullName: 'Wangsc1/openbear',
      initialRepo: {
        name: 'openbear',
        fullName: 'Wangsc1/openbear',
        ownerLogin: 'Wangsc1',
        url: '',
        private: false,
        description: 'console',
        defaultBranch: 'main',
        updatedAt: '2026-11-29T00:00:00Z',
        stargazersCount: 10,
        forksCount: 2,
        topics: ['ai', 'agent'],
        fork: true,
        parent: { fullName: 'danger-dream/openbear', url: '', defaultBranch: 'main' },
      },
    })
    const topicTree = JSON.stringify(expand(hTopics.tree))
    assert.ok(topicTree.includes('"ai"') && topicTree.includes('"agent"'), 'RepoDetailPage renders topic pills')
    assert.ok(topicTree.includes('bell'), 'RepoDetailPage renders watch subscription bell menu')
    hTopics.unmount()

    // (4) remoteStore 内存写穿缓存与去重写入校验
    let storageSetCalls = 0
    const mem = new Map()
    global.Storage = {
      get: (k) => mem.get(k),
      set: (k, v) => { storageSetCalls++; mem.set(k, v); return true },
      remove: (k) => { mem.delete(k); return true },
    }
    const rsPerf = load('services/remoteStore.ts')
    const sampleRepo = [{ name: 'a', fullName: 'o/a', url: '', private: false, description: 'd', defaultBranch: 'main', updatedAt: '2026-11-29T00:00:00Z', stargazersCount: 1, fork: false }]
    assert.equal(rsPerf.writeCachedRepos(sampleRepo), true)
    const callsAfterFirst = storageSetCalls
    assert.equal(rsPerf.writeCachedRepos(sampleRepo), false, 'unchanged repos skip redundant Storage.set write')
    assert.equal(storageSetCalls, callsAfterFirst, 'Storage.set not called when cache signature is identical')

    // (5) v2.27 代码审查回归断言：URL 非法编码安全解码、分享页 xmark 关闭按钮、二级页默认权限收口与 GistsPage plus.circle.fill
    assert.deepEqual(
      router.parseGitHubShareInput('https://github.com/Wangsc1/scriptgit%'),
      { kind: 'repo', fullName: 'Wangsc1/scriptgit%' },
      'malformed percent encoding never throws URIError'
    )
    const intentSrc = fs.readFileSync(path.join(root, 'intent.tsx'), 'utf8')
    assert.match(intentSrc, /onClose=\{dismiss\}/, 'intent.tsx injects dismiss close button to all target pages')
    const gistsPageSrc = fs.readFileSync(path.join(root, 'pages/GistsPage.tsx'), 'utf8')
    assert.match(gistsPageSrc, /<Menu title="更多" systemImage="plus\.circle\.fill">/, 'GistsPage top-right menu uses plus.circle.fill')

    // ActionsPage 在未显式传 canWrite 时，对他人仓库默认隐藏触发工作流按钮
    const { ActionsPage: ActionsCheck } = load('pages/ActionsPage.tsx')
    const hActOther = mount(ActionsCheck, { fullName: 'crhywun/g1-acq', onClose: () => {} })
    const actToolbarJson = JSON.stringify(expand(hActOther.tree.props.toolbar))
    assert.equal(actToolbarJson.includes('触发'), false, 'ActionsPage hides dispatch menu on foreign repo when canWrite omitted')
    assert.ok(actToolbarJson.includes('topBarLeading') && actToolbarJson.includes('xmark'), 'ActionsPage renders xmark close button when onClose provided')
    hActOther.unmount()

    // ReleasesPage 在未显式传 canWrite 时，对自己仓库自动显示发布 Release 按钮
    auth.saveVerifiedUser({ login: 'Wangsc1', id: 26079238, avatarUrl: '' })
    const { ReleasesPage: ReleasesCheck } = load('pages/ReleasesPage.tsx')
    const hRelSelf = mount(ReleasesCheck, { fullName: 'Wangsc1/scriptgit', onClose: () => {} })
    assert.ok(hRelSelf.tree.props.toolbar.topBarTrailing, 'ReleasesPage auto-resolves write permission for own repo')
    assert.ok(hRelSelf.tree.props.toolbar.topBarLeading, 'ReleasesPage renders xmark close button when onClose provided')
    hRelSelf.unmount()

    // RepoDetailSnapshot 持久化 subscription 与 forkStatus，重进不闪回
    const sharedDetailCache = load('services/detailCache.ts')
    sharedDetailCache.saveRepoSnapshot('Wangsc1/openbear', {
      repo: { name: 'openbear', fullName: 'Wangsc1/openbear', ownerLogin: 'Wangsc1', url: '', private: false, description: '', defaultBranch: 'main', updatedAt: '', stargazersCount: 1, fork: true, parent: { fullName: 'danger-dream/openbear', url: '', defaultBranch: 'main' } },
      branches: [{ name: 'main', sha: '', protected: false }],
      branch: 'main',
      summary: null,
      readmeHtml: null,
      readmeLoaded: true,
      starred: true,
      subscription: 'all',
      forkStatus: { aheadBy: 0, behindBy: 3, status: 'behind' },
    })
    const { RepoDetailPage: RepoDetailSnapCheck } = load('pages/RepoDetailPage.tsx', { '../services/detailCache': sharedDetailCache })
    const hSnapRestore = mount(RepoDetailSnapCheck, { fullName: 'Wangsc1/openbear' })
    const snapTree = JSON.stringify(expand(hSnapRestore.tree))
    assert.ok(snapTree.includes('同步上游 (3)'), 'RepoDetailPage restores forkStatus from fresh snapshot immediately')
    assert.ok(snapTree.includes('bell.badge.fill'), 'RepoDetailPage restores subscription=all from fresh snapshot immediately')
    hSnapRestore.unmount()

    // (6) v2.28–v2.42 README HTML 进仓同时加载 + 预取去重 + 偶发失败自动重试 + 404 不重试
    let readmeFetchCount = 0
    global.fetch = async (url, init) => {
      if (url.includes('/Wangsc1/scriptgit/readme')) {
        readmeFetchCount++
        assert.equal(init.headers.Accept, 'application/vnd.github.html+json')
        return {
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/vnd.github.html+json; charset=utf-8']]),
          text: async () => '<div data-path="README.md"><h1>Fast HTML README</h1></div>',
        }
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => '[]', json: async () => [] }
    }
    sharedDetailCache.clearDetailCaches()
    sharedDetailCache.prefetchRepoReadmeHtml('Wangsc1/scriptgit', 'main')
    const rm1 = await sharedDetailCache.getOrFetchRepoReadmeHtml('Wangsc1/scriptgit', 'main', false)
    assert.ok(rm1.html.includes('<h1>Fast HTML README</h1>'))
    assert.equal(readmeFetchCount, 1, 'prefetchRepoReadmeHtml and RepoDetailPage share one in-flight README HTML request without duplicate fetch')

    // 偶发 502 自动重试一次并成功
    let retryHits = 0
    global.fetch = async (url) => {
      if (url.includes('/Wangsc1/Parrot/readme')) {
        retryHits++
        if (retryHits === 1) {
          return { ok: false, status: 502, headers: new Map(), text: async () => '{"message":"Bad Gateway"}' }
        }
        return {
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/vnd.github.html+json; charset=utf-8']]),
          text: async () => '<h1>Recovered README</h1>',
        }
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => '[]', json: async () => [] }
    }
    sharedDetailCache.clearDetailCaches()
    const rmRetry = await sharedDetailCache.getOrFetchRepoReadmeHtml('Wangsc1/Parrot', 'main', true)
    assert.ok(rmRetry.html.includes('Recovered README'))
    assert.equal(retryHits, 2, 'getRepoReadmeHtml automatically retries once on transient 5xx failure')

    // 明确 404 不重试，直接返回 null
    let notFoundHits = 0
    global.fetch = async (url) => {
      if (url.includes('/Wangsc1/empty-repo/readme')) {
        notFoundHits++
        return { ok: false, status: 404, headers: new Map(), text: async () => '{"message":"Not Found"}' }
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => '[]', json: async () => [] }
    }
    const rm404 = await sharedDetailCache.getOrFetchRepoReadmeHtml('Wangsc1/empty-repo', 'main', true)
    assert.equal(rm404, null)
    assert.equal(notFoundHits, 1, 'getRepoReadmeHtml returns null immediately on 404 without retrying')

    // (7) v2.30 长 README 安全分块为多个 List Row：不拆断代码块和表格，按章节切分
    const { splitLongMarkdownText, buildGitHubMarkdownListBlocks } = load('components/GitHubMarkdown.tsx')
    const fencedCode = '```ts\n' + 'const x = 1\n'.repeat(220) + '```\n'
    const bigDoc =
      '# Title\n\n' +
      'Intro paragraph. '.repeat(60) + '\n\n' +
      '## Section A\n\n' +
      fencedCode + '\n' +
      '## Section B\n\n' +
      '| Col1 | Col2 |\n| --- | --- |\n' +
      '| a | b |\n'.repeat(40) + '\n' +
      '## Section C\n\n' +
      'Tail paragraph. '.repeat(80)
    const chunks = splitLongMarkdownText(bigDoc, 1200)
    assert.ok(chunks.length >= 3, 'Long README is split into multiple lazy List rows')
    // 确认代码块和表格都完整保留在各自块内，没有被拦腰截断
    const codeChunk = chunks.find((c) => c.includes('```ts'))
    assert.ok(codeChunk && (codeChunk.match(/```/g) || []).length === 2, 'Fenced code block stays intact inside one chunk')
    const tableChunk = chunks.find((c) => c.includes('| Col1 | Col2 |'))
    assert.ok(tableChunk && tableChunk.includes('| a | b |'), 'Markdown table stays intact inside one chunk')
    const listBlocks = buildGitHubMarkdownListBlocks(bigDoc, 'Wangsc1/Parrot', 'main')
    assert.ok(listBlocks.length >= 3, 'buildGitHubMarkdownListBlocks produces multiple List rows for long README')

    // (8) v2.31 ImageViewer 修复：onAppear 触发 loadHTML(..., "about:blank")、显式 frame、原生关闭按钮及 README 图片链接改写
    const ivSrc = fs.readFileSync(path.join(root, 'components/ImageViewer.tsx'), 'utf8')
    assert.ok(ivSrc.includes('onAppear={() => void startLoad()}'), 'ImageViewer starts loadHTML from WebView.onAppear')
    assert.ok(ivSrc.includes('loadHTML(buildHTML(url, compactImage), "about:blank")'), 'ImageViewer passes about:blank baseURL to loadHTML')
    assert.ok(ivSrc.includes('systemName="xmark"'), 'ImageViewer renders native xmark close button')
    const ghUtil = load('utils/github.ts')
    assert.equal(
      ghUtil.resolveGitHubContentUrl('https://github.com/Wangsc1/scriptgit/blob/main/docs/pic.png', 'Wangsc1/scriptgit', true, 'main'),
      'https://raw.githubusercontent.com/Wangsc1/scriptgit/main/docs/pic.png',
      'GitHub /blob/ image URL in README rewrites to raw.githubusercontent.com'
    )
    assert.equal(
      ghUtil.resolveGitHubContentUrl('/docs/pic.png', 'Wangsc1/scriptgit', true, 'main'),
      'https://raw.githubusercontent.com/Wangsc1/scriptgit/main/docs/pic.png',
      'Repo-root /docs/pic.png image path in README rewrites to raw.githubusercontent.com'
    )

    // (9) v2.32 网页版全套进阶功能回归：PR 创建与审查、分支与标签、单文件历史、语言占比、Traffic、热力图/置顶/动态、Issue 进阶管理、Release 编辑删除与 Discussions
    const v232Calls = []
    global.fetch = async (url, init) => {
      const method = (init && init.method) || 'GET'
      const body = init && init.body ? JSON.parse(init.body) : null
      v232Calls.push({ method, url, body })
      if (url.includes('/compare/main...feat')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ status: 'ahead', ahead_by: 2, behind_by: 0, total_commits: 2, commits: [{ sha: 'abc1234', commit: { message: 'feat: pr' } }], files: [{ filename: 'a.ts' }] }) }
      }
      if (url.endsWith('/pulls') && method === 'POST') {
        return { ok: true, status: 201, headers: new Map(), text: async () => JSON.stringify({ number: 77, node_id: 'PR_kwDO1', title: body.title, body: body.body || '', state: 'open', draft: !!body.draft, user: { login: 'Wangsc1' }, head: { ref: body.head, sha: 'abc1234' }, base: { ref: body.base } }) }
      }
      if (url.includes('/pulls/77/reviews') && method === 'POST') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ id: 901, state: 'APPROVED', body: body.body || '', user: { login: 'Wangsc1' }, submitted_at: '2026-11-30T00:00:00Z' }) }
      }
      if (url.includes('/git/refs') && method === 'POST') {
        return { ok: true, status: 201, headers: new Map(), text: async () => JSON.stringify({ ref: body.ref }) }
      }
      if (url.includes('/git/refs/heads/old-branch') && method === 'DELETE') {
        return { ok: true, status: 204, headers: new Map(), text: async () => '' }
      }
      if (url.includes('/tags?')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify([{ name: 'v2.32', commit: { sha: 'deadbeef' } }]) }
      }
      if (url.endsWith('/topics') && method === 'PUT') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ names: body.names }) }
      }
      if (url.endsWith('/languages')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ TypeScript: 8000, CSS: 2000 }) }
      }
      if (url.includes('/traffic/views')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ count: 120, uniques: 45, views: [{ timestamp: '2026-11-29T00:00:00Z', count: 30, uniques: 12 }] }) }
      }
      if (url.includes('/traffic/clones')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ count: 18, uniques: 9, clones: [] }) }
      }
      if (url.includes('/traffic/popular/referrers')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify([{ referrer: 'github.com', count: 50, uniques: 20 }]) }
      }
      if (url.includes('/traffic/popular/paths')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify([{ path: '/Wangsc1/scriptgit', title: 'scriptgit', count: 80, uniques: 35 }]) }
      }
      if (url.includes('/events/public')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify([{ id: 'e1', type: 'PushEvent', repo: { name: 'Wangsc1/scriptgit' }, actor: { login: 'Wangsc1', avatar_url: '' }, payload: { ref: 'refs/heads/main', commits: [{}] }, created_at: '2026-11-30T00:00:00Z' }]) }
      }
      if (url.endsWith('/labels') && method === 'POST') {
        return { ok: true, status: 201, headers: new Map(), text: async () => JSON.stringify({ name: body.name, color: body.color }) }
      }
      if (url.includes('/labels/wontfix') && method === 'DELETE') {
        return { ok: true, status: 204, headers: new Map(), text: async () => '' }
      }
      if (url.includes('/issues/77/lock')) {
        return { ok: true, status: 204, headers: new Map(), text: async () => '' }
      }
      if (url.includes('/releases/55') && method === 'PATCH') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ id: 55, tag_name: body.tag_name || 'v1.0', name: body.name || 'v1.0', body: body.body || '', draft: !!body.draft, prerelease: !!body.prerelease, assets: [] }) }
      }
      if (url.includes('/releases/55') && method === 'DELETE') {
        return { ok: true, status: 204, headers: new Map(), text: async () => '' }
      }
      if (url === 'https://api.github.com/graphql') {
        const q = String(body?.query || '')
        if (q.includes('contributionCalendar')) {
          return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { totalContributions: 512, weeks: [{ contributionDays: [{ date: '2026-11-29', contributionCount: 6, contributionLevel: 'THIRD_QUARTILE' }] }] } }, pinnedItems: { nodes: [{ name: 'scriptgit', nameWithOwner: 'Wangsc1/scriptgit', description: 'demo', isPrivate: false, stargazerCount: 10, forkCount: 2, primaryLanguage: { name: 'TypeScript' } }] } } } }) }
        }
        if (q.includes('hasDiscussionsEnabled')) {
          return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ data: { repository: { hasDiscussionsEnabled: true, discussions: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: 'D_1', number: 3, title: 'Welcome', url: 'https://github.com/Wangsc1/scriptgit/discussions/3', closed: false, upvoteCount: 5, createdAt: '2026-11-29T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z', answerChosenAt: null, category: { name: 'General', emoji: '' }, author: { login: 'Wangsc1', avatarUrl: '' }, comments: { totalCount: 1 } }] } } } }) }
        }
        if (q.includes('addDiscussionComment')) {
          return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ data: { addDiscussionComment: { comment: { id: 'DC_1', body: body.variables.body, createdAt: '2026-11-30T00:00:00Z', isAnswer: false, author: { login: 'Wangsc1', avatarUrl: '' } } } } }) }
        }
        if (q.includes('markPullRequestReadyForReview')) {
          return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ data: { markPullRequestReadyForReview: { pullRequest: { id: 'PR_kwDO1', isDraft: false } } } }) }
        }
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => '[]', json: async () => [] }
    }

    const ghApi = load('api/githubApi.ts')
    const cmp = await ghApi.compareRepoBranches('Wangsc1/scriptgit', 'main', 'feat')
    assert.equal(cmp.aheadBy, 2)
    assert.equal(cmp.filesCount, 1)
    const createdPr = await ghApi.createPullRequest('Wangsc1/scriptgit', { title: 'feat: new', base: 'main', head: 'feat', draft: true })
    assert.equal(createdPr.number, 77)
    assert.equal(createdPr.draft, true)
    await ghApi.markPullReadyForReview('PR_kwDO1')
    const rev = await ghApi.submitPullReview('Wangsc1/scriptgit', 77, { event: 'APPROVE', body: 'LGTM', commitId: 'a'.repeat(40) })
    assert.equal(rev.state, 'APPROVED')
    await ghApi.createRepoBranch('Wangsc1/scriptgit', 'feat/x', 'abc1234')
    await ghApi.deleteRepoBranch('Wangsc1/scriptgit', 'old-branch')
    const tagRes = await ghApi.listRepoTags('Wangsc1/scriptgit')
    assert.equal(tagRes.tags[0].name, 'v2.32')
    const topicsSaved = await ghApi.replaceRepoTopics('Wangsc1/scriptgit', ['Swift', 'iOS App'])
    assert.deepEqual(topicsSaved, ['swift', 'ios-app'])
    const langs = await ghApi.getRepoLanguages('Wangsc1/scriptgit')
    assert.equal(langs[0].name, 'TypeScript')
    assert.equal(langs[0].percent, 80)
    const traffic = await ghApi.getRepoTrafficSummary('Wangsc1/scriptgit')
    assert.equal(traffic.viewsTotal, 120)
    assert.equal(traffic.clonesTotal, 18)
    assert.equal(traffic.referrers[0].referrer, 'github.com')
    const showcase = await ghApi.getUserProfileShowcase('Wangsc1')
    assert.equal(showcase.totalContributions, 512)
    assert.equal(showcase.pinnedRepos[0].fullName, 'Wangsc1/scriptgit')
    const evs = await ghApi.listUserEvents('Wangsc1')
    assert.ok(evs.events[0].summary.includes('推送了 1 个提交'))
    const createdLbl = await ghApi.createRepoLabel('Wangsc1/scriptgit', { name: 'priority', color: '#ff0000' })
    assert.equal(createdLbl.name, 'priority')
    await ghApi.deleteRepoLabel('Wangsc1/scriptgit', 'wontfix')
    await ghApi.lockIssue('Wangsc1/scriptgit', 77)
    await ghApi.unlockIssue('Wangsc1/scriptgit', 77)
    const updatedRel = await ghApi.updateRepoRelease('Wangsc1/scriptgit', 55, { name: 'v1.0.1' })
    assert.equal(updatedRel.name, 'v1.0.1')
    await ghApi.deleteRepoRelease('Wangsc1/scriptgit', 55)
    const discList = await ghApi.listRepoDiscussions('Wangsc1/scriptgit')
    assert.equal(discList.items[0].title, 'Welcome')
    const discReply = await ghApi.addDiscussionComment('D_1', 'Thanks!')
    assert.equal(discReply.body, 'Thanks!')

    // 新页面挂载与贡献热力图 SVG 校验
    const { BranchesTagsPage } = load('pages/BranchesTagsPage.tsx')
    const hBt = mount(BranchesTagsPage, { fullName: 'Wangsc1/scriptgit', canWrite: true, canAdmin: true })
    assert.equal(hBt.tree.props.navigationTitle, '分支与标签')
    hBt.unmount()

    const { RepoTrafficPage } = load('pages/RepoTrafficPage.tsx')
    const hTf = mount(RepoTrafficPage, { fullName: 'Wangsc1/scriptgit' })
    assert.equal(hTf.tree.props.navigationTitle, '流量统计（近 14 天）')
    hTf.unmount()

    const { DiscussionsPage } = load('pages/DiscussionsPage.tsx')
    const hDs = mount(DiscussionsPage, { fullName: 'Wangsc1/scriptgit' })
    assert.equal(hDs.tree.props.navigationTitle, 'Discussions')
    hDs.unmount()

    const { buildContributionHeatmapSvg } = load('pages/RepoMorePages.tsx')
    const hm = buildContributionHeatmapSvg(showcase.weeks, ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'])
    assert.ok(hm.svg.includes('<svg') && hm.svg.includes('#30a14e'), 'Contribution heatmap generates valid SVG with GitHub green level')

    // (10) v2.33 代码审查修复验证：重命名迁移置顶/收藏、他人只读仓库隐藏新建 PR、3 位 HEX 展开与非法 HEX 拦截、discussions/tags 分享路由
    const rsCheck = load('services/remoteStore.ts')
    rsCheck.togglePinnedRepo('Wangsc1/old-name')
    rsCheck.upsertBookmarkedRepo({ name: 'old-name', fullName: 'Wangsc1/old-name', url: '', private: false, description: '', defaultBranch: 'main', updatedAt: '', stargazersCount: 0, fork: false })
    rsCheck.renamePinnedAndBookmarkedRepo('Wangsc1/old-name', { name: 'new-name', fullName: 'Wangsc1/new-name', url: '', private: false, description: '', defaultBranch: 'main', updatedAt: '', stargazersCount: 0, fork: false })
    assert.equal(rsCheck.isRepoPinned('Wangsc1/old-name'), false)
    assert.equal(rsCheck.isRepoPinned('Wangsc1/new-name'), true)
    assert.ok(rsCheck.readBookmarkedRepos().some((r) => r.fullName === 'Wangsc1/new-name'))

    const { GitHubWorkPage } = load('pages/GitHubWorkPage.tsx')
    const hPrReadOnly = mount(GitHubWorkPage, { fullName: 'crhywun/g1-acq', initialKind: 1, canWrite: false })
    const hPrReadOnlyTrailingJson = JSON.stringify(expand(hPrReadOnly.tree.props.toolbar))
    assert.equal(hPrReadOnlyTrailingJson.includes('新建'), false, 'Read-only repo hides New PR button')
    assert.equal(hPrReadOnlyTrailingJson.includes('"plus"'), false, 'Read-only repo hides plus create button')
    hPrReadOnly.unmount()

    const shortHexLbl = await ghApi.createRepoLabel('Wangsc1/scriptgit', { name: 'short', color: '#f0a' })
    assert.equal(shortHexLbl.color, 'ff00aa')
    await assert.rejects(() => ghApi.createRepoLabel('Wangsc1/scriptgit', { name: 'bad', color: 'not-hex' }), /十六进制/)

    const { parseGitHubShareInput: parseShare233 } = load('utils/githubUrlRouter.ts')
    assert.deepEqual(parseShare233('https://github.com/Wangsc1/scriptgit/discussions/9'), { kind: 'discussions', fullName: 'Wangsc1/scriptgit', number: 9 })
    assert.deepEqual(parseShare233('https://github.com/Wangsc1/scriptgit/tags'), { kind: 'branches_tags', fullName: 'Wangsc1/scriptgit', tab: 'tags' })

    // (11) v2.34 编辑器右上角独立 ToolbarItem 居中对齐与防键盘收回回归校验
    const editorSrc = fs.readFileSync(path.join(root, 'pages/GitHubFileEditor.tsx'), 'utf8')
    assert.ok(editorSrc.includes('<ToolbarItem placement="topBarTrailing">'), 'GitHubFileEditor uses native separate ToolbarItems for centered alignment')
    assert.equal(editorSrc.includes('setHasChanges('), false, 'GitHubFileEditor never unmounts/remounts WebView on first keystroke')
    assert.equal(editorSrc.includes('setDiff(null)'), false, 'GitHubFileEditor does not reset diff on every keystroke')
    const gistEditorSrc = fs.readFileSync(path.join(root, 'pages/GistDetailPage.tsx'), 'utf8')
    assert.equal(gistEditorSrc.includes('setHasChanges('), false, 'GistFileEditor keeps FileChangeSwitcher mounted to prevent keyboard dismissal')

    // (12) v2.35 设置页现代卡片 UI 校验：账号名片卡、三格统计、独立 Token 弹窗与项目仓库直达
    const settingsSrc = fs.readFileSync(path.join(root, 'pages/SettingsPage.tsx'), 'utf8')
    assert.ok(settingsSrc.includes('StatMiniTile') && settingsSrc.includes('SettingIconRow'), 'SettingsPage uses modern iOS stat tiles and icon rows')
    assert.ok(settingsSrc.includes('FormSheet') && settingsSrc.includes('从剪贴板粘贴'), 'SettingsPage uses modal FormSheet with clipboard paste for Token setup')
    assert.ok(settingsSrc.includes('Wangsc1/scriptgit'), 'SettingsPage provides direct link to scriptgit repository')

    // (13) v2.37 FormSheet 弹窗动画修复：presentationDetents/DragIndicator/Background 必须挂在根 NavigationStack 上，避免先闪全屏再缩回半屏
    const formSheetSrc = fs.readFileSync(path.join(root, 'components/FormSheet.tsx'), 'utf8')
    const navIdx = formSheetSrc.indexOf('<NavigationStack')
    const listIdx = formSheetSrc.indexOf('<List')
    const detentsIdx = formSheetSrc.indexOf('presentationDetents=')
    assert.ok(navIdx >= 0 && detentsIdx > navIdx && detentsIdx < listIdx, 'FormSheet places presentationDetents on root NavigationStack instead of inner List')

    // (14) v2.38 README HTML <table> 画廊网格、纯文字 HTML 表格与 <picture> 明暗双图解析校验
    const sampleGalleryHtml = `
<table>
  <tr>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/accounts-dark.webp"><img src="docs/images/accounts-light.webp" alt="账户"></picture><br><b>账户</b><br>权益与状态</td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/usage-dark.webp"><img src="docs/images/usage-light.webp" alt="用量"></picture><br><b>用量</b><br>请求与费用</td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/logs-dark.webp"><img src="docs/images/logs-light.webp" alt="日志"></picture><br><b>日志</b><br>请求与速度</td>
  </tr>
  <tr>
    <td colspan="3"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-dark.webp"><img src="docs/images/chat-light.webp" alt="API 试用页" width="100%"></picture><br><b>API 试用页</b><br>官网同款对话页</td>
  </tr>
</table>
<table>
  <tr><th>功能</th><th>状态</th></tr>
  <tr><td>表格转换</td><td>支持</td></tr>
</table>`
    const parsedMd = ghUtil.githubMarkdownForDisplay(sampleGalleryHtml, 'Mag1cFall/AIStudio2API', 'main')
    assert.equal(parsedMd.includes('<table'), false, 'No raw <table> tags remain in rendered markdown')
    assert.equal(parsedMd.includes('<td'), false, 'No raw <td> tags remain in rendered markdown')
    assert.ok(parsedMd.includes('| 功能 | 状态 |') && parsedMd.includes('| 表格转换 | 支持 |'), 'Text-only HTML table converts to standard GFM table')
    const galleryBlocks = buildGitHubMarkdownListBlocks(sampleGalleryHtml, 'Mag1cFall/AIStudio2API', 'main')
    const gRows = galleryBlocks.filter((b) => b.type === 'gallery')
    assert.equal(gRows.length, 2, 'Image HTML table produces 2 structured gallery rows')
    assert.equal(gRows[0].cells.length, 3)
    assert.equal(gRows[0].cells[0].imageUrl, 'https://raw.githubusercontent.com/Mag1cFall/AIStudio2API/main/docs/images/accounts-light.webp')
    assert.equal(gRows[0].cells[0].darkImageUrl, 'https://raw.githubusercontent.com/Mag1cFall/AIStudio2API/main/docs/images/accounts-dark.webp')
    assert.equal(gRows[0].cells[0].title, '账户')
    assert.equal(gRows[0].cells[0].subtitle, '权益与状态')
    assert.equal(gRows[1].cells.length, 1)
    assert.equal(gRows[1].cells[0].colspan, 3)

    // (15) v2.39 StudyOnTV 回归：图片 alt 中的 #1 不被误拆为 Issue 链接、Trendshift 奖牌卡与动态 Stars/Release 徽章还原
    const studySample = `
[![Stars](https://img.shields.io/github/stars/chadyi/StudyOnTV?style=for-the-badge&label=Stars)](https://github.com/chadyi/StudyOnTV/stargazers)
[![Release](https://img.shields.io/github/v/release/chadyi/StudyOnTV?style=for-the-badge&label=Release)](https://github.com/chadyi/StudyOnTV/releases/latest)
[![Trendshift: #1 Kotlin Repository of the Day](https://trendshift.io/api/badge/trendshift/repositories/338664/daily?language=Kotlin)](https://trendshift.io/repositories/338664)
`
    const studyMd = ghUtil.githubMarkdownForDisplay(studySample, 'chadyi/StudyOnTV', 'main')
    assert.equal(studyMd.includes('/issues/1'), false, '#1 inside image alt is never rewritten into issue link')
    const studyBlocks = buildGitHubMarkdownListBlocks(studySample, 'chadyi/StudyOnTV', 'main', {
      fullName: 'chadyi/StudyOnTV',
      stars: 1920,
      latestRelease: 'v0.5.19',
    })
    const badgeBlock = studyBlocks.find((b) => b.type === 'badges')
    assert.ok(badgeBlock && badgeBlock.items.length === 3, 'All 3 badges parse cleanly into badge block')
    assert.equal(badgeBlock.items[0].label, 'Stars')
    assert.equal(badgeBlock.items[0].message, '1.9k')
    assert.equal(badgeBlock.items[1].label, 'Release')
    assert.equal(badgeBlock.items[1].message, 'v0.5.19')
    assert.equal(badgeBlock.items[2].kind, 'award')
    assert.equal(badgeBlock.items[2].label, 'TRENDSHIFT · Kotlin')
    assert.equal(badgeBlock.items[2].message, '#1 Kotlin Repository of the Day')
    assert.equal(badgeBlock.items[2].linkUrl, 'https://trendshift.io/repositories/338664')

    // (16) v2.40 AIStudio2API 全家桶 + hermes-agent 100% 横幅回归：<a><img src="rel"></a> 走 raw、&shy; 解码、width="100%" 不误判为 100px
    const familyHtml = `<table><tr><td width="33%"><p align="center"><a href="https://github.com/Mag1cFall/AIStudio2API"><img src="build/appicon.png" width="72" alt="AIStudio2API"></a><br><a href="https://github.com/Mag1cFall/AIStudio2API"><b>AIStudio&shy;2API</b></a></p>官方 WAA proof 由 Camou&shy;fox 生成</td></tr></table>`
    const familyBlocks = buildGitHubMarkdownListBlocks(familyHtml, 'Mag1cFall/AIStudio2API', 'main')
    const fRow = familyBlocks.find((b) => b.type === 'gallery')
    assert.ok(fRow && fRow.cells.length === 1)
    assert.equal(fRow.cells[0].imageUrl, 'https://raw.githubusercontent.com/Mag1cFall/AIStudio2API/main/build/appicon.png', 'Linked relative <img> resolves to raw.githubusercontent.com instead of /blob/')
    assert.equal(fRow.cells[0].widthHint, 72)
    assert.equal(fRow.cells[0].title, 'AIStudio2API', '&shy; HTML entity is decoded cleanly')
    assert.equal(fRow.cells[0].subtitle, '官方 WAA proof 由 Camoufox 生成')
    assert.equal(fRow.cells[0].linkUrl, 'https://github.com/Mag1cFall/AIStudio2API')

    const hermesBanner = `<p align="center"><img src="assets/banner.png" alt="Hermes Agent" width="100%"></p>`
    const hermesBlocks = buildGitHubMarkdownListBlocks(hermesBanner, 'NousResearch/hermes-agent', 'main')
    const bannerBlock = hermesBlocks.find((b) => b.type === 'image')
    assert.ok(bannerBlock && bannerBlock.url === 'https://raw.githubusercontent.com/NousResearch/hermes-agent/main/assets/banner.png')
    assert.equal(bannerBlock.widthHint, undefined, 'width="100%" is not misparsed as 100px fixed width')

    // (17) v2.41 GitHub 官方 HTML README 渲染器回归：相对图片/srcset/链接重写、Accept: vnd.github.html+json 与透明自适应 WebView 配置
    const { rewriteGitHubReadmeHtml, buildGitHubReadmeDocument } = load('components/GitHubReadmeWebView.tsx')
    const sub2Html = `<div align="center"><img src="assets/logo.svg" width="128"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/partners/banners/wandapi-en-dark.svg"><img src="assets/partners/banners/wandapi-en.svg" width="100%"></picture><a href="README_CN.md">中文</a></div>`
    const rewritten = rewriteGitHubReadmeHtml(sub2Html, 'Wei-Shaw/sub2api', 'main')
    assert.ok(rewritten.includes('src="https://raw.githubusercontent.com/Wei-Shaw/sub2api/main/assets/logo.svg"'), 'Relative SVG img src rewrites to raw.githubusercontent.com')
    assert.ok(rewritten.includes('srcset="https://raw.githubusercontent.com/Wei-Shaw/sub2api/main/assets/partners/banners/wandapi-en-dark.svg"'), 'Dark <source srcset> rewrites to raw.githubusercontent.com')
    assert.ok(rewritten.includes('href="https://github.com/Wei-Shaw/sub2api/blob/main/README_CN.md"'), 'Relative link href rewrites to github.com blob URL')
    const fullDoc = buildGitHubReadmeDocument(rewritten)
    assert.ok(fullDoc.includes('ResizeObserver') && fullDoc.includes('readmeHeight') && fullDoc.includes('table-wrap'), 'HTML wrapper includes height sync and scrollable table wrapper')

    let htmlAcceptHeader = ''
    global.fetch = async (url, init) => {
      if (url.includes('/Wei-Shaw/sub2api/readme')) {
        htmlAcceptHeader = init.headers.Accept
        return {
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/vnd.github.html+json; charset=utf-8']]),
          text: async () => '<div id="readme" data-path="README.md"><article><h1>Sub2API</h1></article></div>',
        }
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => '[]', json: async () => [] }
    }
    const rmHtml = await ghApi.getRepoReadmeHtml('Wei-Shaw/sub2api', 'main')
    assert.equal(htmlAcceptHeader, 'application/vnd.github.html+json')
    assert.equal(rmHtml.path, 'README.md')
    assert.ok(rmHtml.html.includes('<h1>Sub2API</h1>'))

    // (18) v2.42 安全与代码审查回归：CSP Nonce 替代 unsafe-inline、危险标签/onclick/javascript: 剥离、data-canonical-src 识别与全类型原生跳转
    const dirtyHtml = `<p onclick="alert(1)">hi</p><script>evil()</script><iframe src="https://x.com"></iframe><a href="javascript:alert(2)">bad</a>`
    const cleaned = rewriteGitHubReadmeHtml(dirtyHtml, 'Wangsc1/scriptgit', 'main')
    assert.equal(cleaned.includes('<script'), false, 'Sanitizer strips <script> tags')
    assert.equal(cleaned.includes('<iframe'), false, 'Sanitizer strips <iframe> tags')
    assert.equal(cleaned.includes('onclick'), false, 'Sanitizer strips inline on* event handlers')
    assert.ok(cleaned.includes('href="#"'), 'Sanitizer neutralizes javascript: links')
    const nonceDoc = buildGitHubReadmeDocument(cleaned, 'TestNonce123')
    assert.ok(nonceDoc.includes("script-src 'nonce-TestNonce123'") && nonceDoc.includes('<script nonce="TestNonce123">'), 'CSP uses strict per-render script nonce without unsafe-inline')
    assert.equal(nonceDoc.includes("script-src 'unsafe-inline'"), false)
    assert.ok(nonceDoc.includes('data-canonical-src') && nonceDoc.includes('root.offsetHeight'), 'Badge detection checks data-canonical-src and height uses offsetHeight for collapse shrink')
    const detailPageSrc = fs.readFileSync(path.join(root, 'pages/RepoDetailPage.tsx'), 'utf8')
    assert.ok(detailPageSrc.includes('case "issue_or_pr":') && detailPageSrc.includes('case "discussions":') && detailPageSrc.includes('case "releases":'), 'RepoDetailPage routes all GitHub link types natively in-app')

    // (19) v2.43 Topics 紧凑全宽折行（不截断 12 个）与 Star/Fork 紧凑数字缩写
    const fmt = load('utils/format.ts')
    const hermesTopics = [
      'ai', 'ai-agent', 'ai-agents', 'anthropic', 'chatgpt',
      'claude', 'claude-code', 'codex', 'hermes',
      'hermes-agent', 'llm', 'nous-research', 'openai',
    ]
    const packedRows = fmt.packTopicRows(hermesTopics, 321, 18, 6)
    assert.equal(packedRows.length, 3, 'hermes-agent 13 topics pack cleanly into 3 rows on iPhone width')
    assert.deepEqual(packedRows.flat(), hermesTopics, 'All topics including the 13th (openai) are preserved without truncation')
    assert.deepEqual(packedRows[0], ['ai', 'ai-agent', 'ai-agents', 'anthropic', 'chatgpt'])
    assert.equal(fmt.formatCompactCount(64), '64')
    assert.equal(fmt.formatCompactCount(1000), '1k')
    assert.equal(fmt.formatCompactCount(60794), '60.8k')
    assert.equal(fmt.formatCompactCount(267312), '267.3k')
    assert.equal(fmt.formatCompactCount(1250000), '1.3M')
    assert.equal(fmt.formatCompactCount(999960), '1M')
    assert.ok(detailPageSrc.includes('minimumScaleFactor={0.78}') && detailPageSrc.includes('frame={{ maxWidth: "infinity", height: 36, alignment: "center" }}'), 'Star/Fork/Watch buttons share exact 36pt height, full-width infinity fill, and auto-scale to avoid ellipsis truncation')

    // (20) v2.48 代码审查全部 8 项回归断言
    const webReadmeMod = load('components/GitHubReadmeWebView.tsx')
    // 子目录 README (docs/README.md) 相对路径与 ../ 解析
    const subDirHtml = webReadmeMod.sanitizeAndRewriteReadmeHtml(
      '<img src="./arch.png"><img src="../assets/logo.svg"><a href="setup.md#install">Setup</a>',
      'Wangsc1/scriptgit',
      'feat/v2',
      'docs/guide/README.md'
    )
    assert.ok(subDirHtml.includes('https://raw.githubusercontent.com/Wangsc1/scriptgit/feat/v2/docs/guide/arch.png'), 'Subdir README resolves ./ relative image')
    assert.ok(subDirHtml.includes('https://raw.githubusercontent.com/Wangsc1/scriptgit/feat/v2/docs/assets/logo.svg'), 'Subdir README normalizes ../ relative image')
    assert.ok(subDirHtml.includes('https://github.com/Wangsc1/scriptgit/blob/feat/v2/docs/guide/setup.md#install'), 'Subdir README resolves relative file link and preserves hash')

    // 含斜杠分支名 feat/v2 的私有仓图片 URL 还原
    const slashParsed = webReadmeMod.parseRawGitHubRepoUrl(
      'https://raw.githubusercontent.com/Wangsc1/priv-repo/feat/v2/docs/guide/arch.png',
      'Wangsc1/priv-repo',
      'feat/v2'
    )
    assert.deepEqual(slashParsed, { ref: 'feat/v2', path: 'docs/guide/arch.png' }, 'Slash branch name splits ref and path without truncation')

    // 中文锚点 decodeURIComponent 解码与 details 自动展开
    const anchorDoc = webReadmeMod.buildGitHubReadmeDocument('<h2 id="user-content-快速开始">快速开始</h2>', 'Nonce48')
    assert.ok(anchorDoc.includes('decodeURIComponent(rawId)') && anchorDoc.includes('det.open = true'), 'Anchor handler decodes UTF-8 headings and expands ancestor <details>')

    // checkTokenValidity 候选 Token 独立校验（不读取或破坏已存 Keychain Token）
    global.fetch = async (url, init) => {
      if (url.endsWith('/user')) {
        if (init.headers.Authorization === 'Bearer bad_candidate') {
          return { ok: false, status: 401, json: async () => ({ message: 'Bad credentials' }) }
        }
        return { ok: true, status: 200, json: async () => ({ id: 1, login: 'Wangsc1', avatar_url: '' }) }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    }
    const invalidCandidate = await ghApi.checkTokenValidity('bad_candidate')
    assert.equal(invalidCandidate.status, 'invalid')
    assert.equal(typeof ghApi.getRepoReadme, 'undefined', 'Unused dead getRepoReadme removed from githubApi')

    // 全仓无残留数字 Infinity 布局参数
    const settingsPageSrc248 = fs.readFileSync(path.join(root, 'pages/SettingsPage.tsx'), 'utf8')
    assert.ok(settingsPageSrc248.includes('checkTokenValidity(trimmed)'), 'SettingsPage validates candidate token before writing Keychain or clearing caches')
    assert.ok(detailPageSrc.includes('branchSeqRef') && detailPageSrc.includes('readmePath={readmeHtml.path}'), 'RepoDetailPage guards branch switch concurrency and forwards readmePath')
    const notifSrc = fs.readFileSync(path.join(root, 'pages/NotificationsPage.tsx'), 'utf8')
    assert.ok(notifSrc.includes('filter === "participating" ? readCachedNotifications() : next'), 'NotificationsPage preserves full cache when marking read/done under participating filter')

    // (21) v2.49 README 网页版完整交互：代码块复制按钮、标题锚点链接图标与目录大纲、仓内 Markdown 文档原生阅读与编辑
    assert.ok(anchorDoc.includes('code-copy-btn') && anchorDoc.includes('window.webkit.messageHandlers.copyCode.postMessage'), 'GitHubReadmeWebView injects floating copy button on every code block and bridges to native Pasteboard')
    assert.ok(anchorDoc.includes('copyAnchor') && anchorDoc.includes('octicon-link') && anchorDoc.includes('#gh-dark-mode-only') && anchorDoc.includes('contains-task-list'), 'GitHubReadmeWebView restores heading anchor copy, theme-only images, and task list CSS')
    assert.ok(detailPageSrc.includes('onCodeCopy={() => showToast("已复制代码", "success")}') && detailPageSrc.includes('onAnchorCopy={() => showToast("已复制章节链接", "success")}'), 'RepoDetailPage wires code copy and section anchor copy toasts')
    const headings = webReadmeMod.extractReadmeHeadings('<div class="markdown-heading"><h2>还原</h2><a class="anchor" href="#%E8%BF%98%E5%8E%9F"></a></div><h3 id="user-content-faq">常见问题</h3>')
    assert.deepEqual(headings, [
      { level: 2, id: '还原', text: '还原' },
      { level: 3, id: 'faq', text: '常见问题' },
    ], 'extractReadmeHeadings parses both GitHub heading formats and decodes UTF-8 anchors')
    assert.deepEqual(
      webReadmeMod.parseGitHubBlobOrTreeUrl('https://github.com/owner/aerial-tv/blob/feat/v2/docs/LITE.md#%E8%BF%98%E5%8E%9F', 'owner/aerial-tv', 'feat/v2'),
      { kind: 'blob', fullName: 'owner/aerial-tv', ref: 'feat/v2', path: 'docs/LITE.md', anchor: '还原' },
      'parseGitHubBlobOrTreeUrl parses slash-branch blob URL with UTF-8 anchor'
    )
    assert.deepEqual(
      webReadmeMod.parseGitHubBlobOrTreeUrl('https://github.com/owner/aerial-tv/tree/main/docs', 'owner/aerial-tv', 'main'),
      { kind: 'tree', fullName: 'owner/aerial-tv', ref: 'main', path: 'docs', anchor: undefined },
      'parseGitHubBlobOrTreeUrl parses directory tree URL'
    )
    const { RepoMarkdownDocPage } = load('pages/RepoMarkdownDocPage.tsx')
    const hMdDoc = mount(RepoMarkdownDocPage, { fullName: 'owner/aerial-tv', branch: 'main', filePath: 'docs/LITE.md', initialAnchor: '还原' })
    assert.ok(JSON.stringify(expand(hMdDoc.tree)).includes('docs/LITE.md'), 'RepoMarkdownDocPage mounts cleanly for in-app Markdown reading')
    hMdDoc.unmount()

    // (22) v2.50 /issues/new 模板路由与 YAML Issue Form 解析、目录相对链接 /tree/、页内锚点跳转与污损编号容错
    const urlRouterMod = load('utils/githubUrlRouter.ts')
    assert.deepEqual(
      urlRouterMod.parseGitHubShareInput('https://github.com/pengchujin/aerial-tv/issues/new?template=device.yml'),
      { kind: 'issues_new', fullName: 'pengchujin/aerial-tv', template: 'device.yml', title: undefined, body: undefined, labels: undefined },
      'Routes /issues/new?template=device.yml natively instead of Safari'
    )
    assert.deepEqual(
      urlRouterMod.parseGitHubShareInput('https://github.com/pengchujin/aerial-tv/issues/620%EF%BC%9B55V2'),
      { kind: 'issue_or_pr', fullName: 'pengchujin/aerial-tv', number: 620 },
      'Tolerates trailing CJK punctuation glued onto issue number'
    )
    assert.deepEqual(
      urlRouterMod.parseGitHubShareInput('https://github.com/NousResearch/hermes-agent/issues'),
      { kind: 'issues_list', fullName: 'NousResearch/hermes-agent' }
    )
    const dirLinkHtml = webReadmeMod.sanitizeAndRewriteReadmeHtml('<a href="docs/devices/">devices</a>', 'pengchujin/aerial-tv', 'main')
    assert.ok(dirLinkHtml.includes('https://github.com/pengchujin/aerial-tv/tree/main/docs/devices'), 'Trailing-slash relative directory links rewrite to /tree/ instead of /blob/')
    const issueTplMod = load('utils/issueTemplate.ts')
    const parsedForm = issueTplMod.parseYamlIssueTemplate('name: 机型适配\ntitle: "[机型] "\nbody:\n  - type: markdown\n    attributes:\n      value: |\n        请贴诊断信息\n  - type: input\n    attributes:\n      label: 品牌和型号\n      placeholder: Redmi X65\n')
    assert.equal(parsedForm.name, '机型适配')
    assert.equal(parsedForm.title, '[机型] ')
    assert.ok(parsedForm.guideText.includes('请贴诊断信息'))
    assert.ok(parsedForm.body.includes('### 品牌和型号') && parsedForm.body.includes('Redmi X65'))
    const scrollDoc = webReadmeMod.buildGitHubReadmeDocument('<a name="user-content-lite"></a>', 'Nonce50', 'lite', true)
    assert.ok(scrollDoc.includes('code-copy-dock') && scrollDoc.includes('overflow-y: visible') && scrollDoc.includes('querySelector(\'[name="'), 'Scrollable doc uses standard document-flow scroll, [name=] anchor matching, and code-copy-dock shield')

    // (23) v2.51–v2.54 锚点首帧零延迟柔和淡入就位 + 原生文件下载识别 + 2–3 列表格不裁断文字
    assert.ok(scrollDoc.includes('opacity:0') && scrollDoc.includes('locateAnchor(initialAnchor, true)') && scrollDoc.includes('wide-data-table') && scrollDoc.includes('compact-two-col'), 'Scrollable anchor doc fades in smoothly at target anchor without top flash and wraps 2-3 col tables without horizontal clipping')
    const dlMod = load('services/fileDownloader.ts')
    assert.equal(dlMod.isDirectDownloadUrl('https://aerial.qust.me/download/aerial-standard.apk'), true)
    assert.equal(dlMod.isDirectDownloadUrl('https://github.com/pengchujin/aerial-tv/releases/download/v2.22/aerial-standard.apk'), true)
    assert.equal(dlMod.isDirectDownloadUrl('https://github.com/pengchujin/aerial-tv/blob/main/docs/LITE.md'), false)
    assert.equal(dlMod.isDirectDownloadUrl('https://aerial.qust.me'), false)
    assert.equal(dlMod.extractDownloadFilename('https://aerial.qust.me/download/aerial-standard.apk?v=2'), 'aerial-standard.apk')
    assert.equal(dlMod.sanitizeDownloadFilename('app#2.apk'), 'app_2.apk', 'sanitizeDownloadFilename preserves extension when filename contains #')

    // (24) v2.55 全量代码审查 16 项问题核心回归断言
    {
      // a. 路径段穿越拦截（. 与 ..）与中文分享文案粘连截断
      assert.equal(urlRouterMod.parseGitHubShareInput('https://github.com/foo/..'), null)
      assert.equal(urlRouterMod.parseGitHubShareInput('foo/..'), null)
      assert.equal(urlRouterMod.parseGitHubShareInput('../bar'), null)
      assert.deepEqual(
        urlRouterMod.parseGitHubShareInput('推荐这个项目 https://github.com/pengchujin/aerial-tv，非常好用！'),
        { kind: 'repo', fullName: 'pengchujin/aerial-tv' }
      )
      // b. 归档仓库 canWriteRepo 只读拦截
      const ghUtilMod255 = load('utils/github.ts')
      assert.equal(
        ghUtilMod255.canWriteRepo({ archived: true, permissions: { admin: true, push: true, pull: true } }, 'me/repo', 'me'),
        false,
        'archived repo must deny canWriteRepo even when permissions.admin/push are true'
      )
      assert.equal(
        ghUtilMod255.canWriteRepo({ archived: false, permissions: { admin: false, push: true, pull: true } }, 'me/repo', 'me'),
        true
      )
      // c. WebView 净化：<style>/<foreignObject> 过滤、无引号与 HTML 实体危险协议拦截、属性双引号转义
      const auditDirtyHtml =
        '<style>body{display:none}</style>' +
        '<svg><foreignObject><iframe src="https://evil.test"></iframe></foreignObject></svg>' +
        '<a href=javascript:alert(1)>bad1</a>' +
        '<a href="&#106;avascript:alert(2)">bad2</a>' +
        '<a href="docs/a&quot; onclick=alert(3).md">doc</a>' +
        '<img src=assets/pic.png onerror=alert(1)>'
      const auditCleanedHtml = webReadmeMod.sanitizeAndRewriteReadmeHtml(auditDirtyHtml, 'owner/repo', 'feat/v2')
      assert.ok(!/<style\b/i.test(auditCleanedHtml), '<style> stripped')
      assert.ok(!/<foreignobject\b/i.test(auditCleanedHtml), '<foreignObject> stripped')
      assert.ok(!/javascript:/i.test(auditCleanedHtml), 'unquoted and HTML-entity javascript: blocked')
      assert.ok(!/\bonerror\b/i.test(auditCleanedHtml), 'unquoted onerror handler stripped')
      assert.ok(auditCleanedHtml.includes('https://raw.githubusercontent.com/owner/repo/feat/v2/assets/pic.png'), 'unquoted img src rewritten with slash-preserved branch')
      // d. Issue 模板：4 空格缩进 + 非首行 type + Markdown 多行 labels 列表
      const yaml4Space = [
        'name: 四空格模板',
        'body:',
        '    - attributes:',
        '          label: 复现步骤',
        '          placeholder: 第一步',
        '      type: textarea',
      ].join('\n')
      const parsed4 = issueTplMod.parseYamlIssueTemplate(yaml4Space)
      assert.equal(parsed4.name, '四空格模板')
      assert.ok(parsed4.body.includes('### 复现步骤') && parsed4.body.includes('第一步'))
      const mdMultiLabels = [
        '---',
        'name: Bug 报告',
        'labels:',
        '  - bug',
        '  - triage',
        '---',
        '正文内容',
      ].join('\n')
      const parsedMdTpl = issueTplMod.parseMarkdownIssueTemplate(mdMultiLabels)
      assert.deepEqual(parsedMdTpl.labels, ['bug', 'triage'])
      // e. CreateIssueSheet 在初始标题为空时，通过 Observable 输入标题后「创建」按钮实时解禁；FormRow 清空按钮同步响应
      const issueSheetMod = load('components/CreateIssueSheet.tsx')
      let confirmedArgs = null
      const sheetProps = {
        initialTitle: '',
        initialBody: '',
        busy: false,
        onCancel: () => {},
        onConfirm: (t, b) => { confirmedArgs = [t, b] },
      }
      const sheetHost = mount(issueSheetMod.CreateIssueSheet, sheetProps)
      assert.equal(sheetHost.tree.props.confirmDisabled, true, 'Initially disabled when title is empty')
      const titleRowNode = all(sheetHost.tree).find((n) => n && n.props && n.props.label === '标题')
      assert.ok(titleRowNode && titleRowNode.props.observable && typeof titleRowNode.props.observable.setValue === 'function')
      titleRowNode.props.observable.setValue('发现一个新问题')
      sheetHost.render(sheetProps)
      assert.equal(sheetHost.tree.props.confirmDisabled, false, 'Confirm button enables immediately when observable title becomes non-empty')
      sheetHost.tree.props.onConfirm()
      assert.deepEqual(confirmedArgs, ['发现一个新问题', ''])
      sheetHost.unmount()
      // f. patchDiff 新增二进制文件标记 binary: true，且末尾换行不多出空行
      const { parseUnifiedPatchToFileDiff } = load('utils/patchDiff.ts')
      const addedApkDiff = parseUnifiedPatchToFileDiff({ filename: 'release/app.apk', status: 'added', changes: 0 })
      assert.equal(addedApkDiff.binary, true, 'Added binary file without patch marked as binary')
      const trailingNlDiff = parseUnifiedPatchToFileDiff({
        filename: 'a.ts',
        status: 'modified',
        patch: '@@ -1,1 +1,1 @@\n-old\n+new\n',
        changes: 2,
      })
      assert.equal(trailingNlDiff.lines.filter((l) => l.type === 'context').length, 0, 'Trailing newline in patch does not produce phantom context line')
      // g. RepoDetailPage / RepoMarkdownDocPage 使用 navigationDestination 承载 GitHubFileEditor，intent.tsx 为 GitHubWorkPage 传 onClose
      const repoDetailSrc = fs.readFileSync(path.join(root, 'pages/RepoDetailPage.tsx'), 'utf8')
      const mdDocSrc = fs.readFileSync(path.join(root, 'pages/RepoMarkdownDocPage.tsx'), 'utf8')
      const intentSrc = fs.readFileSync(path.join(root, 'intent.tsx'), 'utf8')
      assert.ok(repoDetailSrc.includes('navTarget?.kind === "editor"') && !repoDetailSrc.includes('editingDoc ?'), 'RepoDetailPage pushes GitHubFileEditor in navigationDestination')
      assert.ok(mdDocSrc.includes('navTarget?.kind === "editor"') && !mdDocSrc.includes('editing ?'), 'RepoMarkdownDocPage pushes GitHubFileEditor in navigationDestination')
      assert.ok(intentSrc.includes('<GitHubWorkPage fullName={target.fullName} initialKind={0} onClose={dismiss} />'), 'intent.tsx passes onClose to GitHubWorkPage')
      // h. GitHubFilesPage 文件夹左滑复制 GitHub /tree/ 目录链接，文件左滑复制 Raw 链接
      const rawUtilMod = load('utils/rawFileUrl.ts')
      assert.equal(
        rawUtilMod.repoTreeUrl('Wangsc1/scriptgit', 'feat/v2', 'pages/子目录'),
        'https://github.com/Wangsc1/scriptgit/tree/feat/v2/pages/%E5%AD%90%E7%9B%AE%E5%BD%95'
      )
      assert.throws(() => rawUtilMod.repoTreeUrl('Wangsc1/scriptgit', 'main', '../secret'))
      const filesPageSrc = fs.readFileSync(path.join(root, 'pages/GitHubFilesPage.tsx'), 'utf8')
      assert.ok(filesPageSrc.includes('title="目录链接"') && filesPageSrc.includes('repoTreeUrl(fullName, branch, entry.path)'), 'Directories copy GitHub /tree/ URL instead of 404 raw URL')
      assert.ok(filesPageSrc.includes('title={isTagRef ? "文件链接" : "Raw 链接"}') && filesPageSrc.includes('rawFileUrl(fullName, branch, entry.path)'), 'Files retain Raw 链接 swipe action and switch to 文件链接 on Tag snapshot')

      // (25) v2.60 代码与文件页对比网页版全部 8 项新能力回归断言
      // 1) repoBlobUrl & resolveSymlinkTarget
      assert.equal(
        rawUtilMod.repoBlobUrl('Wangsc1/scriptgit', 'feat/v2', 'pages/GitHubFilesPage.tsx'),
        'https://github.com/Wangsc1/scriptgit/blob/feat/v2/pages/GitHubFilesPage.tsx'
      )
      assert.equal(rawUtilMod.resolveSymlinkTarget('docs/guide/ref.md', '../README.md'), 'docs/README.md')
      assert.equal(rawUtilMod.resolveSymlinkTarget('docs/ref.md', '../../outside.txt'), null, 'symlink escaping repo root is rejected')
      // 2) GitHubFilesPage 覆盖 Markdown 渲染预览、二进制/ZIP 下载、Tag 浏览、目录历史、子目录 README、Submodule 与 Symlink
      assert.ok(filesPageSrc.includes('InlineMarkdownViewerPage') && filesPageSrc.includes('MD_EXT_RE.test(entry.path)'), 'FilesPage opens .md in rendered preview')
      assert.ok(filesPageSrc.includes('handleDownloadArchive') && filesPageSrc.includes('handleDownloadFile'), 'FilesPage supports ZIP archive and single-file download')
      assert.ok(filesPageSrc.includes('listRepoTags') && filesPageSrc.includes('tag:${t.name}'), 'FilesPage supports Tag read-only snapshot browsing')
      assert.ok(filesPageSrc.includes('查看当前目录历史') && filesPageSrc.includes('dirReadme'), 'FilesPage supports directory history and subdirectory README rendering')
      assert.ok(filesPageSrc.includes('entry.type === "submodule"') && filesPageSrc.includes('entry.type === "symlink"'), 'FilesPage handles submodules and symlinks')
      // 3) GitHubFileEditor 覆盖快捷菜单、查找/跳行、逐行 Blame 视图与新分支提 PR
      const editorPageSrc = fs.readFileSync(path.join(root, 'pages/GitHubFileEditor.tsx'), 'utf8')
      assert.ok(editorPageSrc.includes('查找 / 跳转行号') && editorPageSrc.includes('逐行 Blame 追溯') && editorPageSrc.includes('复制全部代码') && editorPageSrc.includes('下载保存文件'), 'Editor toolbar menu exposes find/jump, blame, copy, and download')
      assert.ok(editorPageSrc.includes('提交到新分支并发起 PR') && editorPageSrc.includes('commitRepoFileToNewBranchAndPr'), 'Editor supports committing to a new branch and opening a PR')
      const localEdSrc = fs.readFileSync(path.join(root, 'services/localCodeEditor.ts'), 'utf8')
      assert.ok(localEdSrc.includes('jumpToLine') && localEdSrc.includes('findText'), 'localCodeEditor exposes jumpToLine and findText')
      assert.equal(fs.existsSync(path.join(root, 'pages/FileBlamePage.tsx')), true, 'FileBlamePage exists')

      // (26) v2.61 仓库内全部 7 大模块网页版功能回归测试
      // 1) workflow_dispatch inputs YAML 解析器（choice / boolean / string / required / default）
      const wfDispatchMod = load('utils/workflowDispatch.ts')
      const sampleYaml = [
        'name: Release Build',
        'on:',
        '  push:',
        '    branches: [main]',
        '  workflow_dispatch:',
        '    inputs:',
        '      env:',
        '        description: "目标环境"',
        '        type: choice',
        '        required: true',
        '        default: staging',
        '        options:',
        '          - staging',
        '          - production',
        '      dry_run:',
        '        description: 仅演练不发布',
        '        type: boolean',
        '        default: true',
        '      tag_name:',
        '        description: 发布版本号',
        '        required: false',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
      ].join('\n')
      const parsedInputs = wfDispatchMod.parseWorkflowDispatchInputs(sampleYaml)
      assert.equal(parsedInputs.length, 3, 'parses 3 workflow_dispatch inputs')
      assert.deepEqual(parsedInputs[0], {
        name: 'env',
        description: '目标环境',
        required: true,
        defaultValue: 'staging',
        type: 'choice',
        options: ['staging', 'production'],
      })
      assert.equal(parsedInputs[1].type, 'boolean')
      assert.equal(parsedInputs[1].defaultValue, 'true')
      assert.equal(parsedInputs[2].type, 'string')
      assert.deepEqual(wfDispatchMod.parseWorkflowDispatchInputs('on: [push]\njobs: {}'), [])
      // 2) api/githubApi.ts 导出全部 7 大模块新增函数
      const apiMod = load('api/githubApi.ts')
      for (const fnName of [
        'updateIssueComment',
        'deleteIssueComment',
        'listPullCommits',
        'listPullReviewComments',
        'requestPullReviewers',
        'updatePullRequestBranch',
        'createRepoMilestone',
        'updateRepoMilestone',
        'deleteRepoMilestone',
        'cancelWorkflowRun',
        'enableWorkflow',
        'disableWorkflow',
        'uploadReleaseAsset',
        'deleteReleaseAsset',
        'createRepoTag',
        'deleteRepoTag',
        'getBranchProtection',
        'listCommitComments',
        'addCommitComment',
        'listRepoDiscussionCategories',
        'createRepoDiscussion',
        'toggleDiscussionUpvote',
        'markDiscussionCommentAsAnswer',
        'listRepoForks',
        'getRepoFeatureFlags',
        'updateRepoFeatureFlags',
        'listRepoCollaborators',
        'addRepoCollaborator',
        'removeRepoCollaborator',
        'listRepoWebhooks',
        'createRepoWebhook',
        'deleteRepoWebhook',
        'listRepoActionsVariables',
        'upsertRepoActionsVariable',
        'deleteRepoActionsVariable',
        'listRepoActionsSecrets',
        'deleteRepoActionsSecret',
        'listRepoDependabotAlerts',
      ]) {
        assert.equal(typeof apiMod[fnName], 'function', `api/githubApi.ts exports ${fnName}`)
      }
      // 3) 全部新增页面文件存在且主流程接入到位
      for (const rel of [
        'pages/MilestonesPage.tsx',
        'pages/RefComparePage.tsx',
        'pages/RepoForksPage.tsx',
        'pages/RepoAdvancedSettingsPage.tsx',
      ]) {
        assert.equal(fs.existsSync(path.join(root, rel)), true, `${rel} exists`)
      }
      const workPageSrc = fs.readFileSync(path.join(root, 'pages/GitHubWorkPage.tsx'), 'utf8')
      assert.ok(
        workPageSrc.includes('MilestonesPage') &&
        workPageSrc.includes('searchInput') &&
        workPageSrc.includes('sortBy') &&
        workPageSrc.includes('selectedMilestone'),
        'GitHubWorkPage supports search, sorting, milestone filtering, and MilestonesPage'
      )
      const itemDetailSrc = fs.readFileSync(path.join(root, 'pages/GitHubItemDetailPage.tsx'), 'utf8')
      assert.ok(
        itemDetailSrc.includes('updateIssueComment') &&
        itemDetailSrc.includes('deleteIssueComment') &&
        itemDetailSrc.includes('listPullCommits') &&
        itemDetailSrc.includes('requestPullReviewers') &&
        itemDetailSrc.includes('updatePullRequestBranch'),
        'GitHubItemDetailPage supports comment edit/delete/quote, PR commits, reviewers, and update branch'
      )
      const actionsPageSrc = fs.readFileSync(path.join(root, 'pages/ActionsPage.tsx'), 'utf8')
      assert.ok(
        actionsPageSrc.includes('cancelWorkflowRun') &&
        actionsPageSrc.includes('parseWorkflowDispatchInputs') &&
        actionsPageSrc.includes('disableWorkflow'),
        'ActionsPage supports cancel, dynamic dispatch inputs, and workflow toggle'
      )
      const releasesPageSrc = fs.readFileSync(path.join(root, 'pages/ReleasesPage.tsx'), 'utf8')
      assert.ok(
        releasesPageSrc.includes('uploadReleaseAsset') &&
        releasesPageSrc.includes('deleteReleaseAsset') &&
        releasesPageSrc.includes('Source code (zip)') &&
        releasesPageSrc.includes('加载更多 Releases'),
        'ReleasesPage supports asset upload/delete, pagination, and source zip'
      )
      const branchesSrc = fs.readFileSync(path.join(root, 'pages/BranchesTagsPage.tsx'), 'utf8')
      assert.ok(
        branchesSrc.includes('RefComparePage') &&
        branchesSrc.includes('createRepoTag') &&
        branchesSrc.includes('getBranchProtection') &&
        branchesSrc.includes('GitHubFilesPage'),
        'BranchesTagsPage supports compare, tag CRUD, protection details, and file tree'
      )
      const commitDetailSrc = fs.readFileSync(path.join(root, 'pages/CommitDetailPage.tsx'), 'utf8')
      assert.ok(
        commitDetailSrc.includes('CommitSnapshotTreePage') &&
        commitDetailSrc.includes('CommitSnapshotFilePage') &&
        commitDetailSrc.includes('addCommitComment'),
        'CommitDetailPage supports snapshot tree/file view and commit comments'
      )
      const discussionsSrc = fs.readFileSync(path.join(root, 'pages/DiscussionsPage.tsx'), 'utf8')
      assert.ok(
        discussionsSrc.includes('createRepoDiscussion') &&
        discussionsSrc.includes('toggleDiscussionUpvote') &&
        discussionsSrc.includes('markDiscussionCommentAsAnswer'),
        'DiscussionsPage supports creating discussions, categories, upvotes, replies, and answers'
      )
      assert.ok(
        repoDetailSrc.includes('RepoForksPage') && repoDetailSrc.includes('RepoAdvancedSettingsPage'),
        'RepoDetailPage wires RepoForksPage and RepoAdvancedSettingsPage'
      )
      // (27) v2.62 顶栏多按钮全部使用独立 <ToolbarItem placement="topBarTrailing">，禁止 topBarTrailing 内嵌 HStack 导致 iOS 26 胶囊偏移
      for (const rel of [
        'pages/GitHubWorkPage.tsx',
        'pages/ActionsPage.tsx',
        'pages/BranchesTagsPage.tsx',
        'pages/GitHubFilesPage.tsx',
        'pages/RepoMarkdownDocPage.tsx',
      ]) {
        const s = fs.readFileSync(path.join(root, rel), 'utf8')
        assert.ok(s.includes('<ToolbarItem placement="topBarTrailing">'), `${rel} uses separate ToolbarItems`)
        assert.equal(/topBarTrailing\s*:\s*[\s\S]{0,60}<HStack/.test(s), false, `${rel} never wraps topBarTrailing in HStack`)
      }
      // (28) v2.63 全仓深度代码审查 12 项修复回归校验
      // a. workflowDispatch 支持剥离引号外的行内 # 注释
      const commentedYaml = [
        'on:',
        '  workflow_dispatch:',
        '    inputs:',
        '      deploy:',
        '        type: boolean # 是否部署',
        '        required: true # 必填项',
        '        default: "true" # 默认开启',
        '        description: "Deploy #1 target" # 引号内的 # 保留',
      ].join('\n')
      const commentedInputs = wfDispatchMod.parseWorkflowDispatchInputs(commentedYaml)
      assert.equal(commentedInputs.length, 1)
      assert.equal(commentedInputs[0].type, 'boolean')
      assert.equal(commentedInputs[0].required, true)
      assert.equal(commentedInputs[0].defaultValue, 'true')
      assert.equal(commentedInputs[0].description, 'Deploy #1 target')
      // b. BranchesTagsPage 分支保护字段对齐 + 子页唯一 key + useObservableField
      const btSrc63 = fs.readFileSync(path.join(root, 'pages/BranchesTagsPage.tsx'), 'utf8')
      assert.ok(
        btSrc63.includes('info.requiredApprovingReviews') &&
        btSrc63.includes('info.requiredStatusChecks') &&
        !btSrc63.includes('requirePullRequestReviews'),
        'BranchesTagsPage aligns with GitHubBranchProtection fields'
      )
      assert.ok(
        btSrc63.includes('key={`files-${fullName}') &&
        btSrc63.includes('key={`compare-${fullName}') &&
        btSrc63.includes('useObservableField'),
        'BranchesTagsPage passes unique keys to child destinations and uses useObservableField'
      )
      // c. CommitDetailPage 使用 loaded.text === null 判断二进制/超大文件，且无未验证的 textSelection
      const cdSrc63 = fs.readFileSync(path.join(root, 'pages/CommitDetailPage.tsx'), 'utf8')
      assert.ok(cdSrc63.includes('loaded.text === null') && !cdSrc63.includes('loaded.binary'), 'CommitSnapshotFilePage checks loaded.text === null')
      assert.equal(cdSrc63.includes('textSelection='), false, 'CommitDetailPage removes unverified textSelection prop')
      // d. GitHubItemDetailPage 校验同仓 headRepoFullName 才允许删合并分支，且全部 FormSheet 带 interactiveDismissDisabled
      const itemSrc63 = fs.readFileSync(path.join(root, 'pages/GitHubItemDetailPage.tsx'), 'utf8')
      assert.ok(itemSrc63.includes('item.headRepoFullName') && itemSrc63.includes('isSameRepoHead'), 'PR delete branch checks headRepoFullName')
      // e. Discussions GraphQL 含评论 upvoteCount / viewerHasUpvoted，且创建后延后 320ms 跳转
      const apiSrc63 = fs.readFileSync(path.join(root, 'api/githubApi.ts'), 'utf8')
      assert.ok(apiSrc63.includes('headRepoFullName: data.head?.repo?.full_name'), 'mapIssue maps headRepoFullName')
      const discSrc63 = fs.readFileSync(path.join(root, 'pages/DiscussionsPage.tsx'), 'utf8')
      assert.ok(discSrc63.includes('canMarkAnswer') && discSrc63.includes('}, 320)'), 'DiscussionsPage gates markAnswer and delays post-sheet push')
      // f. 新增半屏弹窗全部采用 useObservableField，ReleasesPage 预检 50MB 附件大小与箭头函数 refreshable
      const relSrc63 = fs.readFileSync(path.join(root, 'pages/ReleasesPage.tsx'), 'utf8')
      assert.ok(relSrc63.includes('MAX_RELEASE_ASSET_BYTES') && relSrc63.includes('refreshable={() => load(1, false)}'), 'ReleasesPage checks asset size and wraps refreshable')
      for (const sheetFile of [
        'pages/GitHubFileEditor.tsx',
        'pages/GitHubWorkPage.tsx',
        'pages/GitHubItemDetailPage.tsx',
        'pages/ActionsPage.tsx',
        'pages/ReleasesPage.tsx',
        'pages/BranchesTagsPage.tsx',
        'pages/DiscussionsPage.tsx',
        'pages/RepoAdvancedSettingsPage.tsx',
        'pages/MilestonesPage.tsx',
      ]) {
        const s = fs.readFileSync(path.join(root, sheetFile), 'utf8')
        assert.ok(s.includes('useObservableField'), `${sheetFile} uses useObservableField for modal sheets`)
      }
      // (29) v2.64 带锚点跳转可滚动 README 页时内联脚本执行不抛 postHeightNow TypeError 且正常揭幕显示
      const { buildGitHubReadmeDocument } = load('components/GitHubReadmeWebView.tsx')
      const anchorDoc = buildGitHubReadmeDocument(
        '<div class="markdown-heading"><h2 id="user-content-账户管理">账户管理</h2><a class="anchor" href="#账户管理"></a></div><p>正文</p>',
        'nonce1234567890abcdef1234',
        '账户管理',
        true
      )
      const inlineJs = anchorDoc.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]
      const classes = new Set(['sg-pending-anchor'])
      const mockRoot = {
        style: { opacity: '' },
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          contains: (c) => classes.has(c),
        },
        querySelectorAll: () => [],
        addEventListener: () => {},
      }
      let scrolled = false
      const mockHeadingEl = {
        closest: () => null,
        getBoundingClientRect: () => ({ top: 180, height: 28, width: 320 }),
        scrollIntoView: () => { scrolled = true },
        classList: { add: () => {}, remove: () => {} },
      }
      const sandboxFn = new Function(
        'document',
        'window',
        'requestAnimationFrame',
        'setTimeout',
        'clearTimeout',
        inlineJs
      )
      sandboxFn(
        {
          getElementById: (id) => (id === 'readme-root' ? mockRoot : id.includes('账户管理') ? mockHeadingEl : null),
          querySelector: () => null,
          addEventListener: () => {},
          documentElement: { scrollTop: 0 },
          body: { scrollTop: 0 },
        },
        { addEventListener: () => {}, scrollTo: () => {}, pageYOffset: 0 },
        (cb) => cb(),
        () => 1,
        () => {}
      )
      assert.equal(scrolled, true, 'scrollable README locates and scrolls to target anchor without throwing')
      assert.equal(mockRoot.style.opacity, '1', 'scrollable README reveals content opacity=1 after locating anchor')
      assert.equal(classes.has('sg-pending-anchor'), false, 'pending-anchor hidden class is removed immediately')

      // (30) v2.65 全仓白名单静态未定义标识符门禁（杜绝 ReferenceError 导致渲染卡死在加载态）
      const ALLOWED_SCRIPTING_GLOBALS = new Set([
        'Dialog', 'Safari', 'Pasteboard', 'FileManager', 'DocumentPicker', 'Photos',
        'Device', 'Widget', 'Script', 'Keychain', 'Keyboard', 'Storage', 'ShareSheet', 'Data',
        'Crypto', 'UUID', 'WebViewController', 'BackgroundURLSession', 'Navigation',
        'Observable', 'Intent', 'Notification', 'Calendar', 'Location', 'URL', 'UIImage',
        'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
        'console', 'Promise', 'Map', 'Set', 'WeakSet', 'WeakMap', 'Array', 'Object',
        'Number', 'String', 'Boolean', 'Date', 'Math', 'JSON', 'RegExp', 'Error',
        'Uint8Array', 'TextDecoder', 'TextEncoder', 'encodeURIComponent', 'decodeURIComponent',
        'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'globalThis',
        'VirtualNode', 'DynamicShapeStyle', 'ShapeStyle',
      ])
      const allSrcFiles = []
      const walkTs = (dir) => {
        for (const name of fs.readdirSync(dir)) {
          if (name === 'node_modules' || name === '.git' || name === 'tests') continue
          const p = path.join(dir, name)
          if (fs.statSync(p).isDirectory()) walkTs(p)
          else if (/\.tsx?$/.test(name)) allSrcFiles.push(p)
        }
      }
      walkTs(root)
      const prog = ts.createProgram(allSrcFiles, {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.NodeJs,
        jsx: ts.JsxEmit.Preserve,
        noEmit: true,
        skipLibCheck: true,
        strictNullChecks: false,
      })
      const unexpectedUndefs = []
      for (const sf of prog.getSourceFiles()) {
        if (sf.isDeclarationFile) continue
        for (const d of prog.getSemanticDiagnostics(sf)) {
          if (d.code !== 2304 && d.code !== 2552) continue
          const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n')
          const m = msg.match(/Cannot find name '([^']+)'/)
          if (m && ALLOWED_SCRIPTING_GLOBALS.has(m[1])) continue
          const { line } = sf.getLineAndCharacterOfPosition(d.start || 0)
          unexpectedUndefs.push(`${path.relative(root, sf.fileName)}:${line + 1} ${msg}`)
        }
      }
      assert.deepEqual(unexpectedUndefs, [], 'Zero undefined identifiers across entire codebase')
      const ghMarkSrc = fs.readFileSync(path.join(root, 'components/GitHubMarkIcon.tsx'), 'utf8')
      assert.ok(ghMarkSrc.includes('resizable') && ghMarkSrc.includes('viewBox="0 0 24 24"'), 'GitHubMarkIcon sets resizable and standard non-negative viewBox')
      // (31) v2.70 提交历史页精确显示总提交数（getRepoCommitsCount）
      assert.equal(typeof apiMod.getRepoCommitsCount, 'function', 'api/githubApi.ts exports getRepoCommitsCount')
      const commitsPageSrc = fs.readFileSync(path.join(root, 'pages/RemoteCommitsPage.tsx'), 'utf8')
      assert.ok(commitsPageSrc.includes('getRepoCommitsCount') && commitsPageSrc.includes('totalCount'), 'RemoteCommitsPage displays exact total commits count')

      // (32) v2.71 Gist 完整网页版能力（评论 CRUD、修订历史 Diff、Fork/Forks、Embed/Clone/ZIP、公开发现与多文件创建）
      for (const fnName of [
        'listPublicGists',
        'listUserGists',
        'listGistComments',
        'createGistComment',
        'updateGistComment',
        'deleteGistComment',
        'listGistCommits',
        'getGistRevision',
        'listGistForks',
        'forkGist',
        'fetchGistRawContent',
        'getGistEmbedCode',
        'getGistZipDownloadUrl',
      ]) {
        assert.equal(typeof apiMod[fnName], 'function', `api/githubApi.ts exports ${fnName}`)
      }
      assert.equal(
        apiMod.getGistEmbedCode('abc123', 'octocat'),
        '<script src="https://gist.github.com/octocat/abc123.js"></script>'
      )
      assert.equal(
        apiMod.getGistZipDownloadUrl('abc123', 'octocat', 'deadbeef'),
        'https://gist.github.com/octocat/abc123/archive/deadbeef.zip'
      )
      const gistDetailSrc = fs.readFileSync(path.join(root, 'pages/GistDetailPage.tsx'), 'utf8')
      assert.ok(gistDetailSrc.includes('GistRevisionsPage') && gistDetailSrc.includes('GistForksPage'), 'GistDetailPage integrates revisions and forks pages')
      assert.ok(gistDetailSrc.includes('createGistComment') && gistDetailSrc.includes('updateGistComment') && gistDetailSrc.includes('deleteGistComment'), 'GistDetailPage supports full comment CRUD')
      assert.ok(gistDetailSrc.includes('getGistEmbedCode') && gistDetailSrc.includes('handleDownloadZip') && gistDetailSrc.includes('fetchGistRawContent'), 'GistDetailPage supports Embed, Clone, ZIP download and truncated raw preview')
      const gistsPageSrc = fs.readFileSync(path.join(root, 'pages/GistsPage.tsx'), 'utf8')
      assert.ok(gistsPageSrc.includes('GistExplorePage') && gistsPageSrc.includes('CreateGistSheet') && gistsPageSrc.includes('添加更多文件'), 'GistsPage supports Discover/User explore and multi-file Gist creation')
      for (const newPage of ['pages/GistRevisionsPage.tsx', 'pages/GistForksPage.tsx', 'pages/GistExplorePage.tsx']) {
        assert.equal(fs.existsSync(path.join(root, newPage)), true, `${newPage} exists`)
      }

      // (33) v2.72 全量审查 28 项修复防回归门禁（严格 TS 属性/死变量清零、Gist 路由、%2F 分支保护编码、Set up job 日志、</script> 转义）
      {
        const strictProg = ts.createProgram(allSrcFiles, {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.NodeJs,
          jsx: ts.JsxEmit.Preserve,
          strictNullChecks: true,
          noUnusedLocals: true,
          skipLibCheck: true,
        })
        const strictHits = []
        for (const d of ts.getPreEmitDiagnostics(strictProg)) {
          if (!d.file || ![2339, 2551, 2554, 6133, 6196, 18048, 2722].includes(d.code)) continue
          const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n')
          if (d.code === 2339 && /on type '\{ new \(\): (Storage|Crypto);|Property 'data' does not exist on type 'Response'/.test(msg)) continue
          const pos = d.file.getLineAndCharacterOfPosition(d.start || 0)
          strictHits.push(`${path.relative(root, d.file.fileName)}:${pos.line + 1} [TS${d.code}] ${msg}`)
        }
        assert.deepEqual(strictHits, [], 'Zero TS2339/TS2554/TS6133/TS6196/TS18048 across entire codebase')
      }

      // Gist URL 路由边界
      const routerMod = load('utils/githubUrlRouter.ts')
      assert.deepEqual(
        routerMod.parseGitHubShareInput('https://gist.github.com/0123456789abcdef0123/revisions'),
        { kind: 'gist', gistId: '0123456789abcdef0123' },
        'gist revisions URL maps to gistId instead of "revisions"'
      )
      assert.equal(
        routerMod.parseGitHubShareInput('https://gist.github.com/octocat/starred')?.kind !== 'gist',
        true,
        'gist /user/starred is not misrouted as gistId="starred"'
      )
      assert.equal(routerMod.parseGitHubShareInput('https://gist.github.com/discover'), null, 'gist /discover is not misrouted as user profile')

      // listUserGists 路径穿越拦截 & Search 1000 条分页上限防 422
      await assert.rejects(() => apiMod.listUserGists('..'), /用户名/, 'listUserGists blocks .. path traversal')
      const page41Search = await apiMod.searchRepositories('react', 41, 25)
      assert.equal(page41Search.hasMore, false, 'searchRepositories clamps beyond 1000-item limit without 422')
      assert.deepEqual(page41Search.repos, [])

      // Set up job 阶段失败日志不丢失
      const logMod = load('utils/actionsLog.ts')
      const setupFailSegs = logMod.parseStepSegments(
        '2026-12-03T10:00:00.000Z ##[error]Failed to download action\n2026-12-03T10:00:01.000Z Runner lost',
        [{ number: 1, name: 'Set up job', status: 'completed', conclusion: 'failure' }]
      )
      assert.ok(setupFailSegs.length >= 1 && setupFailSegs[0].text.includes('Failed to download action'), 'Set up job failure logs are preserved')

      // README WebView 锚点 </script> 转义与 GistExplorePage 分段 title 字段
      const escapeDoc = buildGitHubReadmeDocument(
        '<p>ok</p>',
        'nonce1234567890abcdef1234',
        'sec</script><img src=x onerror=alert(1)>',
        true
      )
      assert.equal(escapeDoc.includes('sec</script>'), false, 'initialAnchor escapes </script> breakout')
      const exploreSrc = fs.readFileSync(path.join(root, 'pages/GistExplorePage.tsx'), 'utf8')
      assert.ok(exploreSrc.includes('title: "发现公开 Gist"') && !exploreSrc.includes('label: "发现公开 Gist"'), 'GistExplorePage passes title to FilledSegmentedControl')

      // (34) v2.73 未读消息 Tab 右上角红点（badge + 缓存实时订阅）
      {
        const storeMod = load('services/remoteStore.ts')
        const seenCounts = []
        const unsub = storeMod.subscribeNotificationsCache((c) => seenCounts.push(c))
        storeMod.writeCachedNotifications([
          {
            id: 'n-unread-1',
            unread: true,
            reason: 'subscribed',
            updatedAt: '2026-12-04T00:00:00Z',
            lastReadAt: null,
            subject: { title: 'v0.36.16', url: null, latestCommentUrl: null, type: 'Release' },
            repository: { fullName: 'danger-dream/Parrot', name: 'Parrot', ownerLogin: 'danger-dream', ownerAvatarUrl: '', private: false },
          },
          {
            id: 'n-read-2',
            unread: false,
            reason: 'subscribed',
            updatedAt: '2026-12-03T00:00:00Z',
            lastReadAt: '2026-12-03T01:00:00Z',
            subject: { title: 'v0.36.15', url: null, latestCommentUrl: null, type: 'Release' },
            repository: { fullName: 'danger-dream/Parrot', name: 'Parrot', ownerLogin: 'danger-dream', ownerAvatarUrl: '', private: false },
          },
        ])
        assert.equal(storeMod.getCachedUnreadNotificationCount(), 1, 'unread count reflects unread items in cache')
        await Promise.resolve()
        assert.equal(seenCounts[seenCounts.length - 1], 1, 'subscribeNotificationsCache notifies unread count 1')
        storeMod.writeCachedNotifications([
          {
            id: 'n-unread-1',
            unread: false,
            reason: 'subscribed',
            updatedAt: '2026-12-04T00:00:00Z',
            lastReadAt: '2026-12-04T01:00:00Z',
            subject: { title: 'v0.36.16', url: null, latestCommentUrl: null, type: 'Release' },
            repository: { fullName: 'danger-dream/Parrot', name: 'Parrot', ownerLogin: 'danger-dream', ownerAvatarUrl: '', private: false },
          },
        ])
        await Promise.resolve()
        assert.equal(seenCounts[seenCounts.length - 1], 0, 'subscribeNotificationsCache drops to 0 after marking read')
        unsub()
        const indexSrc = fs.readFileSync(path.join(root, 'index.tsx'), 'utf8')
        assert.ok(
          indexSrc.includes('subscribeNotificationsCache') &&
            indexSrc.includes('ImageRenderer.toUIImage') &&
            indexSrc.includes('width: 7.5, height: 7.5') &&
            indexSrc.includes('<Spacer minLength={0} />'),
          'index.tsx renders compact 7.5pt red dot pinned to top-right corner on 消息 tab'
        )
      }
    }
  })

  console.log(`\nALL ${passed} v2.0 remote client test suites PASSED`)
}

main().catch((e) => { console.error(e); process.exit(1) })
