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
export function buildNotices() {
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
    if (p.name === 'alloc-stdlib')
      notices = licenseFiles(dirname(pkgs.find((p) => p.name === 'alloc-no-stdlib').manifest_path))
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
  const lock = JSON.parse(text('package-lock.json'))
  for (const [dir, v] of Object.entries(lock.packages)) {
    if (!dir.startsWith('node_modules/') || v.link || (v.dev && dir !== 'node_modules/quickjs-wasi'))
      continue
    const { name, license } = JSON.parse(text(join(dir, 'package.json')))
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
      licenseFiles(dir),
    )
  }
  add('QuickJS-NG (embedded in quickjs-wasi)  https://github.com/quickjs-ng/quickjs', [
    text('design/licenses/QuickJS-NG.txt'),
  ])
  return (
    'Learning Studio · Third-party notices\n\nThis list includes build-time components. Numbers refer to the verbatim license and notice texts below.\n\n' +
    list.join('\n') +
    '\n\n' +
    [...notices].map(([msg, id]) => '--- [' + id + '] ---\n' + msg).join('\n\n') +
    '\n'
  )
}
