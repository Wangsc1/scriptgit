/* Regression tests for diffService Patience LIS + Int32Array DP + linear trimContext and storage write-through cache. */
const assert = require('node:assert/strict')
const { load } = require('./remoteFiles.test.cjs')

function testLineDiff() {
  const inlineDiff = load('utils/inlineDiff.ts')
  const format = load('utils/format.ts')
  const imageDiff = load('utils/imageDiff.ts', { './format': format })
  const { lineDiff } = load('services/diffService.ts', {
    './git/runtime': {},
    '../utils/inlineDiff': inlineDiff,
    '../utils/imageDiff': imageDiff,
  })

  // 1. Small file exact diff + trimContext boundaries
  const base = Array.from({ length: 20 }, (_, i) => `line-${i + 1}`)
  const edited = [...base]
  edited[10] = 'line-11-modified'
  const small = lineDiff(base, edited)
  assert.equal(small[0].type, 'skip', 'leading unchanged lines collapse into skip')
  assert.equal(small[0].hiddenLines.length, 7)
  assert.equal(small[small.length - 1].type, 'skip', 'trailing unchanged lines collapse into skip')
  assert.equal(small[small.length - 1].hiddenLines.length, 6)
  assert.equal(small.filter((l) => l.type === 'del').length, 1)
  assert.equal(small.filter((l) => l.type === 'add').length, 1)
  const delLine = small.find((l) => l.type === 'del')
  const addLine = small.find((l) => l.type === 'add')
  assert.equal(delLine.oldLineNo, 11)
  assert.equal(addLine.newLineNo, 11)

  // 2. Identical file keeps all lines without skip
  const unchanged = lineDiff(['a', 'b', 'c'], ['a', 'b', 'c'])
  assert.equal(unchanged.length, 3)
  assert.ok(unchanged.every((l) => l.type === 'context'))

  // 3. Pure insert / pure delete
  const onlyAdd = lineDiff([], ['x', 'y'])
  assert.deepEqual(onlyAdd.map((l) => [l.type, l.newLineNo, l.content]), [['add', 1, 'x'], ['add', 2, 'y']])
  const onlyDel = lineDiff(['x', 'y'], [])
  assert.deepEqual(onlyDel.map((l) => [l.type, l.oldLineNo, l.content]), [['del', 1, 'x'], ['del', 2, 'y']])

  // 4. Large file (> 1_000_000 DP cells): move first 5 unique lines to the end.
  // Greedy anchor selection would pick line 0 -> newIndex=1195 and drop all remaining 1195 anchors!
  // Patience LIS keeps the 1195 ordered anchors and reports only 5 del + 5 add.
  const total = 1200
  const largeOld = Array.from({ length: total }, (_, i) => `unique-row-${i}`)
  const largeNew = [...largeOld.slice(5), ...largeOld.slice(0, 5)]
  const largeDiff = lineDiff(largeOld, largeNew)
  const dels = largeDiff.filter((l) => l.type === 'del')
  const adds = largeDiff.filter((l) => l.type === 'add')
  assert.equal(dels.length, 5, 'Patience LIS should only delete the 5 moved lines')
  assert.equal(adds.length, 5, 'Patience LIS should only add the 5 moved lines')
  assert.deepEqual(dels.map((l) => l.content), largeOld.slice(0, 5))
  assert.deepEqual(adds.map((l) => l.content), largeOld.slice(0, 5))
  const totalSkipped = largeDiff
    .filter((l) => l.type === 'skip')
    .reduce((sum, l) => sum + (l.hiddenLines ? l.hiddenLines.length : 0), 0)
  const totalContext = largeDiff.filter((l) => l.type === 'context').length
  assert.equal(totalSkipped + totalContext, total - 5, 'all 1195 unmoved lines remain matched context/skip')
}

function testStorageCache() {
  const prevStorage = global.Storage
  try {
    const createMockStorage = (initial = {}) => {
      const store = new Map(Object.entries(initial))
      const counts = { get: 0, set: 0, remove: 0 }
      let failNextSet = false
      return {
        counts,
        setFailNext(v) { failNextSet = v },
        api: {
          get(k) { counts.get++; return store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : null },
          set(k, v) { counts.set++; if (failNextSet) { failNextSet = false; return false } store.set(k, JSON.parse(JSON.stringify(v))); return true },
          remove(k) { counts.remove++; store.delete(k); return true },
        },
      }
    }

    const m1 = createMockStorage({
      'gitgit.repos': [{ bookmarkName: 'r1', name: 'Repo1', repoId: 'id1', createdAt: 1 }],
      'gitgit.snapshots': { r1: { branch: 'main', uncommitted: 0, updatedAt: 1 } },
    })
    global.Storage = m1.api

    const storage = load('services/storage.ts')

    // Cache hit on repeated reads
    const a = storage.readRepos()
    const b = storage.readRepos()
    assert.equal(m1.counts.get, 1, 'second readRepos should hit memory cache')
    assert.equal(a.length, 1)
    assert.equal(b[0].name, 'Repo1')

    // Mutation of returned array/objects must not corrupt cache
    a.push({ bookmarkName: 'evil', name: 'Evil', repoId: 'e', createdAt: 2 })
    a[0].name = 'Mutated'
    assert.equal(storage.readRepos().length, 1)
    assert.equal(storage.readRepos()[0].name, 'Repo1')

    // Write-through updates cache without extra Storage.get
    storage.writeRepos([{ bookmarkName: 'r2', name: 'Repo2', repoId: 'id2', createdAt: 2 }])
    assert.equal(m1.counts.set, 1)
    assert.equal(m1.counts.get, 1)
    assert.equal(storage.readRepos()[0].bookmarkName, 'r2')

    // Failed write preserves previous cached value
    m1.setFailNext(true)
    assert.throws(() => storage.writeRepos([]), /保存失败/)
    assert.equal(storage.readRepos()[0].bookmarkName, 'r2')

    // Snapshot cache hit + write-through + isolation
    const s1 = storage.readSnapshots()
    const s2 = storage.readSnapshots()
    assert.equal(m1.counts.get, 2)
    assert.equal(s1.r1.branch, 'main')
    s1.extra = { branch: 'dev', uncommitted: 1, updatedAt: 2 }
    assert.equal(s2.extra, undefined)
    assert.equal(storage.readSnapshots().extra, undefined)
    storage.writeSnapshots({ r2: { branch: 'dev', uncommitted: 3, updatedAt: 5 } })
    assert.equal(storage.readSnapshots().r2.uncommitted, 3)

    // Explicit clear forces fresh Storage.get
    storage.clearStorageCache()
    storage.readRepos()
    assert.equal(m1.counts.get, 3)

    // Swapping global.Storage invalidates cache automatically
    const m2 = createMockStorage({
      'gitgit.repos': [{ bookmarkName: 'fresh', name: 'Fresh', repoId: 'id3', createdAt: 3 }],
    })
    global.Storage = m2.api
    assert.equal(storage.readRepos()[0].bookmarkName, 'fresh')
    assert.equal(m2.counts.get, 1)
  } finally {
    global.Storage = prevStorage
  }
}

testLineDiff()
testStorageCache()
console.log('diffAndStorageCache tests passed')
