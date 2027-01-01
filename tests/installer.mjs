// Only the hosted runner is allowed to install/uninstall. --probe exercises
// the native updater against loopback without writing any OS registrations.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { bundleInstaller, installerName } from '../scripts/installer.mjs'
import { manifest, signInstaller } from '../scripts/updater.mjs'
import { profile, teacher, discard } from './helpers.mjs'
import { windowSession, openSide, showDirectory } from './window.mjs'
import { study, grade } from './journey.mjs'

const probe = process.argv.includes('--probe')
const signed = process.argv.includes('--signed')
if (signed && probe) throw Error('Signed installer execution requires a hosted runner')
if (
  !probe &&
  (process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    process.env.RUNNER_OS !== 'Windows')
) {
  throw Error(
    'Run the install cycle only on a disposable hosted Windows runner. Use --probe for local UI tests.',
  )
}
const json = (f) => JSON.parse(readFileSync(f, 'utf8'))
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const { version } = json('package.json')
const previous = '0.2.0'
const candidate = '0.2.99'
const base = resolve('artifacts-test/install-cycle')
const source = resolve('artifacts/LearningStudio')
const setup = resolve('artifacts', installerName(version))
const appDir = probe ? join(base, 'probe') : join(process.env.LOCALAPPDATA, 'Learning Studio')
const data = probe ? await profile() : join(process.env.LOCALAPPDATA, 'LearningStudio')
const db = join(data, 'study.sqlite3')
const platform = 'windows-x86_64'
mkdirSync(base, { recursive: true })
function windows(action, expected = version, file = '') {
  assert(!probe)
  const args = [
    '-NoProfile',
    '-File',
    'tests/windows-install.ps1',
    '-Action',
    action,
    '-Version',
    expected,
  ]
  if (file) args.push('-Program', file)
  execFileSync('pwsh', args, { stdio: 'inherit', timeout: 150000, windowsHide: true })
}

function signedFixture() {
  const prod = json('apps/desktop/src-tauri/tauri.conf.json').plugins.updater
  assert.equal(prod.requireSignedVersion, true)
  assert.deepEqual(prod.endpoints, [
    'https://github.com/whoarei/ai-learning/releases/latest/download/latest.json',
  ])
  if (signed) {
    const published = json('artifacts/latest.json')
    assert.equal(published.version, version)
    assert.equal(published.platforms[platform].signature, readFileSync(setup + '.sig', 'utf8').trim())
    return { pubkey: prod.pubkey, published }
  }
  // A throw-away signer for non-release builds. No signing secret is available to PRs.
  const cli = resolve('node_modules/@tauri-apps/cli/tauri.js')
  const result = spawnSync(process.execPath, [cli, 'signer', 'generate', '--ci', '--password', ''], {
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(result.status, 0)
  const lines = result.stdout.split(/\r?\n/)
  const pubkey = lines[lines.indexOf('Public:') + 1].trim()
  const key = lines[lines.indexOf('Private: (Keep it secret!)') + 1].trim()
  if (!pubkey || !key) throw Error('Missing ephemeral update keys')
  const copy = join(base, installerName(version))
  if (probe) writeFileSync(copy, 'Inert local updater test payload')
  else copyFileSync(setup, copy)
  const signature = signInstaller(copy, version, key)
  return { pubkey, published: manifest(version, signature, '安装向导、应用更新与学习记录保留。') }
}

const { pubkey, published } = signedFixture()
const bytes = readFileSync(probe ? join(base, installerName(version)) : setup)
let mode = 'unavailable',
  packages = 0,
  checks = 0
const server = createServer((req, res) => {
  if (req.url === '/latest.json') {
    checks++
    if (mode === 'unavailable') return res.writeHead(503).end()
    const item = structuredClone(published)
    const entry = item.platforms[platform]
    entry.url = 'http://127.0.0.1:' + server.address().port + '/setup.exe'
    if (mode === 'same') item.version = candidate
    if (mode === 'older') item.version = previous
    if (mode === 'wrong-version') item.version = '9.8.7'
    if (mode === 'other-source') entry.url = 'https://example.invalid/setup.exe'
    if (mode === 'bad-signature') entry.signature = 'not-a-signature'
    return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(item))
  }
  if (req.url === '/setup.exe') {
    packages++
    const payload = mode === 'wrong-file' ? Buffer.from('This is not the signed installer') : bytes
    return res
      .writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': payload.length })
      .end(payload)
  }
  res.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const config = {
  version: candidate,
  plugins: {
    updater: {
      pubkey,
      endpoints: ['http://127.0.0.1:' + server.address().port + '/latest.json'],
      dangerousInsecureTransportProtocol: true,
      requireSignedVersion: true,
    },
  },
}
const compile = (extra = {}) =>
  execFileSync('cargo', ['build', '--locked', '-p', 'learning-studio'], {
    env: { ...process.env, ...extra },
    stdio: 'inherit',
    windowsHide: true,
  })
function testClient() {
  const dir = probe ? appDir : join(base, 'fixture')
  mkdirSync(dir, { recursive: true })
  // Never leave a developer's debug app configured for the test service.
  try {
    compile({ TAURI_CONFIG: JSON.stringify(config) })
    copyFileSync('target/debug/learning-studio.exe', join(dir, 'learning-studio.exe'))
  } finally {
    compile()
  }
  for (const f of [
    'learning-runner.exe',
    'learning-mcp.exe',
    'START-HERE.txt',
    'THIRD-PARTY-NOTICES.txt',
    'javascript-seven.course.json',
  ]) {
    copyFileSync(join(source, f), join(dir, f))
  }
  if (!probe) return bundleInstaller({ appDir: dir, output: base, config })
}
async function recordWork() {
  const app = await windowSession(data, appDir)
  const ai = await teacher(data, appDir)
  try {
    const saved = await study(app, ai, '02')
    const review = await grade(app, ai, '02')
    assert.equal(review.assessment.verdict, 'pass')
    return { saved, review }
  } finally {
    await ai.close()
    await app.close()
  }
}
async function verifyLearning({ saved, review }) {
  const app = await windowSession(data, appDir)
  const ai = await teacher(data, appDir)
  try {
    const record = await ai.call('get_submission', { submission_id: saved.submission_id })
    assert.deepEqual(record.solution, saved.solution)
    assert.equal(record.assessment_id, review.assessment_id)
    assert.equal(record.revision_id, saved.revision_id)
    await expect(app.page.getByTestId('assessment-state')).toContainText('通过')
    await showDirectory(app.page)
    await expect(app.page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
    const close = app.page.getByRole('button', { name: '收起目录' })
    if (await close.isVisible()) await close.click()
    await app.page.getByRole('button', { name: '笔记', exact: true }).click()
    await expect(app.page.getByTestId('notes')).toHaveValue(/仅测试档案/)
    await app.page.keyboard.press('Escape')
    await openSide(app.page, '应用更新')
    await expect(app.page.getByTestId('app-version')).toContainText(
      'v' + version + ' · Windows x64 · 安装版',
    )
    assert.deepEqual(app.errors, [])
    console.log('PASS prior work, grade, notes, revision, progress and MCP grants')
  } finally {
    await ai.close()
    await app.close()
  }
}

async function exerciseUpdater() {
  const app = await windowSession(data, appDir)
  const { page } = app
  const status = page.getByTestId('update-result')
  const check = async (scenario, text) => {
    mode = scenario
    const before = checks
    await page.getByTestId('check-update').click()
    await expect.poll(() => checks, { timeout: 12000 }).toBeGreaterThan(before)
    await expect(status).toContainText(text, { timeout: 12000 })
  }
  const choose = async () => {
    await page.getByTestId('choose-update').click()
    await expect(page.getByTestId('confirm-update')).toBeEnabled()
  }
  const confirm = () => page.getByTestId('confirm-update').click()
  try {
    await openSide(page, '应用更新')
    await expect(page.getByTestId('app-version')).toContainText('v' + candidate)
    if (!probe) await expect(page.getByTestId('app-version')).toContainText(' · 安装版')
    assert.equal(checks, 0)
    await check('unavailable', '无法连接')
    await check('same', '已是最新版本')
    await check('older', '已是最新版本')
    await check('other-source', '来源或版本无效')
    await check('good', '发现新版本 ' + version)
    await app.shot('update-offer')
    await choose()
    await page.getByRole('button', { name: '暂不安装' }).click()
    assert.equal(packages, 0)
    console.log('PASS offline, retry, same version, downgrade, unexpected origin and decline')
    const mcp = await teacher(data, appDir)
    try {
      await choose()
      await confirm()
      await expect(status).toContainText('learning-mcp.exe')
      assert.equal(packages, 0)
    } finally {
      await mcp.close()
    }
    for (const scenario of ['bad-signature', 'wrong-file', 'wrong-version']) {
      const before = packages
      await check(scenario, '发现新版本')
      await choose()
      await confirm()
      await expect(status).toContainText('签名或版本验证失败')
      assert.equal(packages, before + 1)
      assert.equal(app.proc.exitCode, null)
    }
    console.log(
      'PASS busy MCP, malformed signature, replaced bytes and incorrect signed version refused',
    )
    await check('good', '发现新版本 ' + version)
    await choose()
    await app.shot('update-confirm')
    if (probe) return
    const before = packages
    await confirm()
    await expect.poll(() => app.proc.exitCode, { timeout: 45000 }).toBe(0)
    assert.equal(packages, before + 1)
  } finally {
    await app.close()
  }
}

try {
  if (!probe) windows('empty')
  const next = testClient()
  if (probe) {
    await exerciseUpdater()
  } else {
    const old = resolve('artifacts-test/legacy/LearningStudio')
    assert(existsSync(join(old, 'learning-studio.exe')))
    const original = bundleInstaller({ appDir: old, output: base, config: { version: previous } })
    windows('install', previous, original)
    mkdirSync(data, { recursive: true })
    const saved = await recordWork()
    const first = hash(db)
    windows('upgrade', candidate, next)
    assert.equal(hash(db), first)
    await exerciseUpdater()
    windows('wait-restart')
    await verifyLearning(saved)
    const before = hash(db)
    windows('upgrade', version, setup)
    windows('reject', version, original)
    assert.equal(hash(db), before)
    windows('uninstall')
    assert.equal(hash(db), before)
    windows('install', version, setup)
    assert.equal(hash(db), before)
    await verifyLearning(saved)
    windows('uninstall')
    console.log('PASS NSIS upgrade, signed update, repair, downgrade rejection, uninstall and reinstall')
  }
} finally {
  server.closeAllConnections()
  server.close()
  if (probe) await discard(data)
}
