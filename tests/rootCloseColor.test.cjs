/* Source-bound toolbar wiring test across all three v2.0 root tabs. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const options = { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: 'jsx' }
function compile(source) {
  const mod = { exports: {} }
  new Function('module', 'exports', 'jsx', ts.transpileModule(source, { compilerOptions: options }).outputText)(
    mod,
    mod.exports,
    (type, props, ...children) => ({ type, props: props || {}, children })
  )
  return mod.exports
}
const colors = compile(fs.readFileSync(path.join(root, 'constants/colors.ts'), 'utf8'))
assert.equal(colors.COLOR_LABEL, 'label', 'official native adaptive label keyword')
function walk(node, visit) { visit(node); ts.forEachChild(node, (n) => walk(n, visit)) }
function prop(node, name) { return node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.text === name) }

for (const page of ['RepoListPage', 'NotificationsPage', 'GistsPage', 'SettingsPage']) {
  const source = fs.readFileSync(path.join(root, 'pages/' + page + '.tsx'), 'utf8')
  const ast = ts.createSourceFile(page + '.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  assert.ok(ast.statements.some((n) => ts.isImportDeclaration(n) && n.moduleSpecifier.text === '../constants/colors' && n.importClause?.namedBindings?.elements?.some((e) => e.name.text === 'COLOR_LABEL')))
  let closeCount = 0
  walk(ast, (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'dismiss') {
      assert.equal(node.initializer.getText(ast), 'Navigation.useDismiss()', 'keep root modal dismiss hook')
    }
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'Image' && prop(node, 'systemName')?.initializer?.text === 'xmark') {
      closeCount++
      assert.equal(prop(node, 'foregroundStyle').initializer.expression.getText(ast), 'COLOR_LABEL')
      assert.equal(prop(node, 'fontWeight').initializer.text, 'semibold')
    }
  })
  assert.equal(closeCount, 1, page + ' has exactly one xmark close icon')
  console.log('PASS ' + page + ': leading toolbar xmark uses adaptive COLOR_LABEL + semibold')
}

// 检查每一个实际导航容器，而不是只抽查各文件的第一个页面。
const { load } = require('./testHarness.cjs')
const theme = load('constants/theme.ts')
const files = fs.readdirSync(path.join(root, 'pages')).filter(f => f.endsWith('.tsx')).map(f => 'pages/' + f)
files.push('components/ActionLogViewer.tsx', 'components/FormSheet.tsx')
const counts = {}
for (const file of files) {
  const ast = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  walk(ast, n => {
    if (!ts.isJsxOpeningElement(n) || !['List','VStack','ScrollView','ZStack'].includes(n.tagName.getText(ast)) || !prop(n, 'navigationTitle')) return
    const spreads = n.attributes.properties.filter(ts.isJsxSpreadAttribute).map(p => p.expression.getText(ast))
    const bg = prop(n, 'background')?.initializer.getText(ast)
    if (bg?.includes('dark: "#242424"')) {
      assert.ok(prop(n, 'toolbarBackground').initializer.getText(ast).includes('dark: "#242424"'), file)
      return
    }
    if (n.tagName.getText(ast) === 'VStack' && !bg && file === 'pages/GistRevisionsPage.tsx') return // 原生预览 Sheet
    const name = spreads.includes('rootListStyle') ? 'rootListStyle' : bg === '{<ListBackdrop />}' || bg === '{<ListBackdrop behindKeyboard />}' ? 'paperNavigation' : bg === '{COLOR_BG}' ? 'documentNavigation' : 'groupedNavigation'
    assert.ok(spreads.includes(name), `${file}: expected ${name}`)
    const style = theme[name]
    const expected = name === 'documentNavigation' ? 'systemBackground' : name === 'groupedNavigation' ? 'systemGroupedBackground' : theme.BRANCH.paper
    assert.deepEqual(style.toolbarBackground, {style: expected, bars:['navigationBar']})
    assert.deepEqual(style.toolbarBackgroundVisibility, {visibility:'visible', bars:['navigationBar']})
    assert.equal(style.toolbarColorScheme.colorScheme, null)
    counts[name] = (counts[name] || 0) + 1
  })
}
assert.equal(counts.rootListStyle, 4)
console.log('PASS adaptive navigation backgrounds', counts)

// 只在文件页面根容器隐藏外层栏，不能把编辑器自己的两项切换一起隐藏。
const filePages = new Set([
  'GitHubFileEditor', 'GitHubFilesPage', 'InlineMarkdownViewerPage', 'RepoMarkdownDocPage',
  'RepoCodeSearchPage', 'RepoDetailPage', 'GistDetailPage', 'GistFileEditorView',
  'GistRevisionDetailPage', 'GistRevisionsPage', 'ImageViewer', 'CommitDetailPage',
  'CommitSnapshotFilePage', 'CommitSnapshotTreePage', 'FileBlamePage', 'RefComparePage', 'ActionLogViewer',
  'ActionsPage', 'GitHubItemDetailPage', 'BranchesTagsPage', 'ActionRunDetailPage',
])
let containers = 0
for (const file of [...files, 'components/ImageViewer.tsx']) {
  const ast = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  for (const fn of ast.statements) {
    if (!ts.isFunctionDeclaration(fn) || !fn.name) continue
    const name = fn.name.text
    if (!filePages.has(name)) continue
    walk(fn, n => {
      if (!ts.isJsxOpeningElement(n) || !['List','VStack','ScrollView','ZStack'].includes(n.tagName.getText(ast))) return
      const imageRoot = name === 'ImageViewer' && n.tagName.getText(ast) === 'ZStack' && prop(n, 'ignoresSafeArea')
      if (!prop(n, 'navigationTitle') && !imageRoot) return
      assert.equal(prop(n, 'tabBarVisibility')?.initializer.text, 'hidden', `${file}: ${name}`)
      filePages.delete(name)
      containers++
    })
  }
}
assert.deepEqual([...filePages], [])
console.log('PASS hidden outer tabs on file and preview containers:', containers)
