/* Regression suite for the 2026-11-28 full code review fixes. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { load, ui } = require('./remoteFiles.test.cjs')

global.self = globalThis
const git = require('../vendor/index.umd.min.js')

async function main() {
  // 1. Worktree relative path isolation & binary conflict byte preservation
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptgit-cr-'))
    const gd = path.join(tmp, 'gitdir')
    const wd = path.join(tmp, 'workdir')
    fs.mkdirSync(gd, { recursive: true })
    fs.mkdirSync(wd, { recursive: true })
    const fm = {
      scriptsDirectory: path.dirname(path.resolve(__dirname, '..')),
      exists: async p => { try { fs.accessSync(p); return true } catch { return false } },
      isDirectory: async p => { try { return fs.statSync(p).isDirectory() } catch { return false } },
      isFile: async p => { try { return fs.statSync(p).isFile() } catch { return false } },
      isLink: async p => { try { return fs.lstatSync(p).isSymbolicLink() } catch { return false } },
      stat: async p => {
        const s = fs.statSync(p)
        return { type: 'file', size: s.size, modificationDate: s.mtimeMs, creationDate: s.ctimeMs }
      },
      readDirectory: async p => fs.readdirSync(p),
      readAsBytes: async p => new Uint8Array(fs.readFileSync(p)),
      readAsString: async p => fs.readFileSync(p, 'utf8'),
      writeAsBytes: async (p, b) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(b)) },
      writeAsString: async (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8') },
      createDirectory: async p => fs.mkdirSync(p, { recursive: true }),
      remove: async p => fs.rmSync(p, { recursive: true, force: true }),
    }
    global.FileManager = fm
    const core = load('services/gitCore.ts', { '../polyfills': load('polyfills.ts') })
    const cfs = core.createFS(gd, wd, fm)

    // Directory symlink reported as symlink by lstat, dir by stat; non-empty rmdir throws ENOTEMPTY
    fs.mkdirSync(path.join(wd, 'real-dir'))
    fs.writeFileSync(path.join(wd, 'real-dir/keep.txt'), 'keep')
    fs.symlinkSync(path.join(wd, 'real-dir'), path.join(wd, 'sym-dir'))
    assert.equal((await cfs.lstat(path.join(wd, 'sym-dir'))).type, 'symlink')
    assert.equal((await cfs.stat(path.join(wd, 'sym-dir'))).type, 'dir')
    await assert.rejects(() => cfs.rmdir(path.join(wd, 'real-dir')), err => err.code === 'ENOTEMPTY')
    fs.unlinkSync(path.join(wd, 'sym-dir'))
    fs.rmSync(path.join(wd, 'real-dir'), { recursive: true, force: true })

    // Conflict resolution on root 'config' and 'hooks/h.bin' preserves .git/config and binary bytes
    await git.init({ fs: cfs, dir: wd, gitdir: gd, defaultBranch: 'main' })
    const author = { name: 'T', email: 't@example.invalid', timestamp: 1700000000, timezoneOffset: 0 }
    fs.writeFileSync(path.join(wd, 'config'), 'base-app-config\n')
    fs.mkdirSync(path.join(wd, 'hooks'), { recursive: true })
    const baseBin = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x01])
    const oursBin = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xd8, 0x00, 0x99])
    const theirsBin = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xaa, 0xbb, 0xcc, 0xdd])
    fs.writeFileSync(path.join(wd, 'hooks/h.bin'), baseBin)
    await git.add({ fs: cfs, dir: wd, gitdir: gd, filepath: 'config' })
    await git.add({ fs: cfs, dir: wd, gitdir: gd, filepath: 'hooks/h.bin' })
    await git.commit({ fs: cfs, dir: wd, gitdir: gd, message: 'base', author })
    await git.branch({ fs: cfs, dir: wd, gitdir: gd, ref: 'other', checkout: false })

    fs.writeFileSync(path.join(wd, 'config'), 'ours-app-config\n')
    fs.writeFileSync(path.join(wd, 'hooks/h.bin'), oursBin)
    await git.add({ fs: cfs, dir: wd, gitdir: gd, filepath: 'config' })
    await git.add({ fs: cfs, dir: wd, gitdir: gd, filepath: 'hooks/h.bin' })
    const oursOid = await git.commit({ fs: cfs, dir: wd, gitdir: gd, message: 'ours', author })

    await git.checkout({ fs: cfs, dir: wd, gitdir: gd, ref: 'other', force: true })
    fs.writeFileSync(path.join(wd, 'config'), 'theirs-app-config\n')
    fs.writeFileSync(path.join(wd, 'hooks/h.bin'), theirsBin)
    await git.add({ fs: cfs, dir: wd, gitdir: gd, filepath: 'config' })
    await git.add({ fs: cfs, dir: wd, gitdir: gd, filepath: 'hooks/h.bin' })
    const theirsOid = await git.commit({ fs: cfs, dir: wd, gitdir: gd, message: 'theirs', author })
    await git.checkout({ fs: cfs, dir: wd, gitdir: gd, ref: 'main', force: true })

    const gitConfigBefore = fs.readFileSync(path.join(gd, 'config'), 'utf8')
    const conflictSvc = load('services/git/mergeConflictService.ts', {
      '../../utils/mergeConflict': load('utils/mergeConflict.ts'),
      './commitService': { compareCommitTrees: () => [], readTreeFiles: async () => new Map() },
      './runtime': {
        ensureGitConfigAuthor: async () => {},
        forceCheckoutRef: async () => {},
        getCtx: async () => ({ git, fs: cfs, dir: wd, gitdir: gd }),
      },
      '../authStore': { resolveAuthor: async () => author },
    })
    await conflictSvc.writeMergeStateFile(gd, {
      oursOid,
      theirsOid,
      oursLabel: 'main',
      theirsLabel: 'other',
      message: 'merge',
      conflicts: [
        { filepath: 'config', kind: 'bothModified' },
        { filepath: 'hooks/h.bin', kind: 'bothModified' },
      ],
      startedAt: 1,
    })
    await conflictSvc.resolveConflictFileInternal('repo', 'config', 'theirs')
    await conflictSvc.resolveConflictFileInternal('repo', 'hooks/h.bin', 'theirs')
    assert.equal(fs.readFileSync(path.join(gd, 'config'), 'utf8'), gitConfigBefore, '.git/config must remain untouched')
    assert.equal(fs.readFileSync(path.join(wd, 'config'), 'utf8'), 'theirs-app-config\n')
    assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(wd, 'hooks/h.bin'))), theirsBin, 'binary conflict bytes preserved verbatim')
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  // 2. ImageViewer XSS sanitization & GitHub Markdown dangerous scheme blocking
  {
    const viewer = load('components/ImageViewer.tsx', { scripting: ui })
    const bad = viewer.buildHTML('https://x.invalid/p"><img src=x onerror=alert(1)>', false)
    assert.ok(!bad.includes('onerror='))
    assert.ok(bad.includes('不支持的图片链接'))
    const gh = load('utils/github.ts')
    assert.equal(gh.resolveGitHubContentUrl('javascript:alert(1)', 'o/r', false), '#')
    assert.equal(gh.resolveGitHubContentUrl('vbscript:msgbox(1)', 'o/r', true), '#')
  }

  // 3. Branch case-only rename blocked & Raw URL slash branch preserved
  {
    const branch = load('utils/branch.ts')
    assert.throws(() => branch.planRenameBranch(['main', 'feature'], 'feature', 'feature', 'Feature'), /大小写/)
    const { rawFileUrl } = load('utils/rawFileUrl.ts')
    assert.equal(
      rawFileUrl('Wangsc1/scriptgit', 'fix/review-all', 'pages/RepoListPage.tsx'),
      'https://raw.githubusercontent.com/Wangsc1/scriptgit/refs/heads/fix/review-all/pages/RepoListPage.tsx'
    )
  }

  console.log('PASS codeReviewFixes.test.cjs')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
