/**
 * tests/testHarness.cjs - v2.0 轻量化 TS/TSX 加载与 React/Scripting 模拟宿主
 */
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')

class MockData {
  constructor(bytes) { this.bytes = Buffer.from(bytes) }
  get size() { return this.bytes.length }
  toBase64String() { return this.bytes.toString('base64') }
  toRawString() {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(this.bytes) }
    catch { return null }
  }
  static fromRawString(text) { return new MockData(Buffer.from(text, 'utf8')) }
  static fromString(text) { return new MockData(Buffer.from(text, 'utf8')) }
  static fromBase64String(text) { return new MockData(Buffer.from(text, 'base64')) }
}
global.Data = MockData

let activeHost = null
function __jsx(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }
}
function __fragment({ children }) { return children }
global.__jsx = __jsx
global.__fragment = __fragment

const hooks = {
  useState(initial) {
    const host = activeHost
    const idx = host.cursor++
    if (!(idx in host.slots)) host.slots[idx] = typeof initial === 'function' ? initial() : initial
    return [
      host.slots[idx],
      (next) => {
        if (host.unmounted) { host.lateWrites++; return }
        host.slots[idx] = typeof next === 'function' ? next(host.slots[idx]) : next
      },
    ]
  },
  useRef(initial) {
    const host = activeHost
    const idx = host.cursor++
    if (!(idx in host.slots)) host.slots[idx] = { current: initial }
    return host.slots[idx]
  },
  useMemo(factory, deps) {
    const host = activeHost
    const idx = host.cursor++
    const prev = host.slots[idx]
    if (!prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))) {
      host.slots[idx] = { value: factory(), deps }
    }
    return host.slots[idx].value
  },
  useEffect(effect, deps) {
    const host = activeHost
    const idx = host.cursor++
    const prev = host.slots[idx]
    const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))
    if (changed) {
      host.pendingEffects.push({ idx, effect, deps })
    }
  },
  useObservable(initial) {
    const host = activeHost
    const idx = host.cursor++
    if (!(idx in host.slots)) {
      const subs = new Set()
      host.slots[idx] = {
        value: initial,
        setValue(v) { this.value = v; for (const fn of subs) fn(v) },
        subscribe(fn) { subs.add(fn) },
        unsubscribe(fn) { subs.delete(fn) },
      }
    }
    return host.slots[idx]
  },
  useColorScheme: () => 'light',
  Navigation: { useDismiss: () => () => {}, present: async () => {} },
  Script: { metadata: { version: '2.0' }, directory: root, exit() {} },
  Widget: { family: 'systemMedium', present() {}, reloadAll() {} },
  Path: { join: (...parts) => path.join(...parts) },
  DragGesture: (options) => ({ kind: 'drag', options, onEnded(fn) { return { ...this, onEnded: fn } } }),
}

const ui = new Proxy(hooks, {
  get(target, key) {
    if (key in target) return target[key]
    return String(key)
  },
})

const transpileCache = new Map()

function load(relative, mocks = {}, moduleCache = new Map()) {
  const filename = path.join(root, relative)
  if (moduleCache.has(filename)) return moduleCache.get(filename).exports
  const source = fs.readFileSync(filename, 'utf8')
  let compiled = transpileCache.get(filename)
  if (!compiled || compiled.source !== source) {
    const result = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        jsxFactory: '__jsx',
        jsxFragmentFactory: '__fragment',
      },
      fileName: filename,
      reportDiagnostics: true,
    })
    compiled = { source, code: result.outputText }
    transpileCache.set(filename, compiled)
  }
  const mod = { exports: {} }
  moduleCache.set(filename, mod)
  const req = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name]
    if (name === 'scripting') return ui
    if (name.startsWith('.')) {
      const base = path.resolve(path.dirname(filename), name)
      for (const ext of ['', '.ts', '.tsx', '.js']) {
        if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) {
          return load(path.relative(root, base + ext), mocks, moduleCache)
        }
      }
    }
    throw new Error('Unmocked dependency: ' + name + ' from ' + relative)
  }
  new Function('require', 'module', 'exports', compiled.code)(req, mod, mod.exports)
  return mod.exports
}

function mount(Component, props = {}) {
  const host = { slots: {}, cursor: 0, pendingEffects: [], cleanups: {}, unmounted: false, lateWrites: 0, tree: null }
  function render(nextProps = props) {
    props = nextProps
    host.cursor = 0
    host.pendingEffects = []
    const prev = activeHost
    activeHost = host
    try {
      host.tree = Component(props)
    } finally {
      activeHost = prev
    }
    for (const item of host.pendingEffects) {
      if (typeof host.cleanups[item.idx] === 'function') host.cleanups[item.idx]()
      const cleanup = item.effect()
      host.cleanups[item.idx] = typeof cleanup === 'function' ? cleanup : null
      host.slots[item.idx] = { deps: item.deps }
    }
    return host.tree
  }
  function unmount() {
    host.unmounted = true
    for (const fn of Object.values(host.cleanups)) if (typeof fn === 'function') fn()
  }
  render(props)
  return { get tree() { return host.tree }, render, unmount, get lateWrites() { return host.lateWrites } }
}

function all(node, out = []) {
  if (!node) return out
  if (Array.isArray(node)) { for (const n of node) all(n, out); return out }
  if (typeof node === 'object') {
    out.push(node)
    if (node.children) all(node.children, out)
  }
  return out
}

function expand(node) {
  if (!node || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return { ...node, children: (node.children || []).map(expand) }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

module.exports = { load, mount, ui, all, expand, tick, deferred, MockData, root }
