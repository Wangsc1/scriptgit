/* Verify SettingsPage displays Script.metadata.version and keeps root close button. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(root, 'pages/SettingsPage.tsx'), 'utf8')
const metadata = JSON.parse(fs.readFileSync(path.join(root, 'script.json'), 'utf8'))

assert.equal(metadata.version, '2.49')
assert.match(source, /const scriptVersion = Script\.metadata\.version/)
assert.match(source, /v\{scriptVersion\}/)
assert.match(source, /const dismiss = Navigation\.useDismiss\(\)/)
assert.match(source, /systemName="xmark" fontWeight="semibold" foregroundStyle=\{COLOR_LABEL\}/)
console.log('PASS SettingsPage version wiring v' + metadata.version + ' and root close button verified')
