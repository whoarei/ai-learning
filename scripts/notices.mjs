import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'

const text = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim()
const notices = new Map()
const list = []
function add(info, sources) {
  if (!sources.length) throw Error('Missing notice: ' + info)
  const ids = []
  for (const notice of sources) {
    if (!notices.has(notice)) notices.set(notice, notices.size + 1)
    ids.push(notices.get(notice))
  }
  list.push(info + '  [' + ids.join(', ') + ']')
}

function licenseFiles(dir) {
  return readdirSync(dir)
    .filter((n) => /^(licen[sc]e|copying|unlicense|copyright|notice)/i.test(n))
    .sort()
    .map((n) => join(dir, n))
    .filter((f) => statSync(f).isFile())
    .map(text)
    .filter(Boolean)
}
const override = {
  'webview2-com': 'webview2-rs',
  'webview2-com-sys': 'webview2-rs',
  'webview2-com-macros': 'webview2-rs',
  wasmi: 'wasmi',
  wasmi_core: 'wasmi',
  wasmi_ir: 'wasmi',
  wasmi_collections: 'wasmi',
  wasmparser: 'wasmparser',
  selectors: 'selectors',
}
function rustDependencies() {
  const meta = JSON.parse(
    execFileSync(
      'cargo',
      [
        'metadata',
        '--format-version',
        '1',
        '--locked',
        '--filter-platform',
        'x86_64-pc-windows-msvc',
        '--offline',
      ],
      { maxBuffer: 24 * 1024 * 1024 },
    ),
  )
  const pkgs = meta.packages.filter((p) => p.source).sort((a, b) => a.name.localeCompare(b.name))
  for (const p of pkgs) {
    let notices = licenseFiles(dirname(p.manifest_path))
    const sibling = { 'alloc-stdlib': 'alloc-no-stdlib', 'tauri-plugin': 'tauri' }[p.name]
    if (!notices.length && sibling) {
      const shared = pkgs.find(
        (q) => q.name === sibling && q.repository === p.repository && q.license === p.license,
      )
      if (shared) notices = licenseFiles(dirname(shared.manifest_path))
    }
    if (!notices.length && override[p.name])
      notices = [text('design/licenses/' + override[p.name] + '.txt')]
    add(
      p.name +
        ' ' +
        p.version +
        '  ' +
        p.license +
        '  https://crates.io/crates/' +
        p.name +
        '/' +
        p.version,
      notices,
    )
  }
}

function goDependencies(os) {
  const env = { ...process.env, GOOS: os, GOARCH: 'amd64', CGO_ENABLED: '0', GOTOOLCHAIN: 'local' }
  const go = (args) => execFileSync('go', args, { env, cwd: 'apps/server', encoding: 'utf8' }).trim()
  const modules = go([
    'list',
    '-mod=readonly',
    '-tags',
    'nomsgpack',
    '-deps',
    '-f',
    '{{with .Module}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}',
    './cmd/learning-hub',
  ])
  for (const line of [...new Set(modules.split(/\r?\n/))].sort()) {
    const [mod, version, dir] = line.split('|')
    if (!version || !dir || mod.startsWith('learning.studio/')) continue
    add(mod + ' ' + version + ' https://pkg.go.dev/' + mod + '@' + version, licenseFiles(dir))
  }
  add('Go standard library ' + go(['env', 'GOVERSION']), [text(join(go(['env', 'GOROOT']), 'LICENSE'))])
}

export function buildNotices(os) {
  notices.clear()
  list.length = 0
  if (os) goDependencies(os)
  else rustDependencies()
  const lock = JSON.parse(text('package-lock.json'))
  for (const [dir, v] of Object.entries(lock.packages)) {
    if (!dir.startsWith('node_modules/') || v.link || (v.dev && dir !== 'node_modules/quickjs-wasi'))
      continue
    const { name, license } = JSON.parse(text(join(dir, 'package.json')))
    if (os && name === 'quickjs-wasi') continue
    let texts = licenseFiles(dir)
    if (name === 'is-mobile') {
      const readme = text(join(dir, 'README.md'))
      texts = [readme.slice(readme.lastIndexOf('(MIT)')).replaceAll('&lt;', '<').replaceAll('&gt;', '>')]
    }
    if (name === '@ant-design/icons-svg') texts = licenseFiles('node_modules/@ant-design/icons')
    add(
      name +
        ' ' +
        v.version +
        '  ' +
        license +
        '  https://www.npmjs.com/package/' +
        name +
        '/v/' +
        v.version,
      texts,
    )
  }
  if (!os)
    add('QuickJS-NG (embedded in quickjs-wasi)  https://github.com/quickjs-ng/quickjs', [
      text('design/licenses/QuickJS-NG.txt'),
    ])
  return (
    (os ? 'Learning Hub' : 'Learning Studio') +
    ' · Third-party notices\n\nThis list includes build-time components. Numbers refer to the verbatim license and notice texts below.\n\n' +
    list.join('\n') +
    '\n\n' +
    [...notices].map(([msg, id]) => '--- [' + id + '] ---\n' + msg).join('\n\n') +
    '\n'
  )
}
