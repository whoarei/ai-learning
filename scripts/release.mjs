// Release jobs may only publish this version's explicitly selected files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { installerName } from './installer.mjs'
import { manifest } from './updater.mjs'

const read = (path) => readFileSync(path, 'utf8')
const json = (path) => JSON.parse(read(path))
const { version } = json('package.json')
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
const tag = 'v' + version
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, tag)
for (const path of [
  'apps/desktop/package.json',
  'apps/admin/package.json',
  'packages/course/package.json',
  'apps/desktop/src-tauri/tauri.conf.json',
  'package-lock.json',
]) {
  assert.equal(json(path).version, version, path + ' version')
}
assert.equal(json('schemas/openapi.json').info.version, version, 'OpenAPI version')
assert.equal(read('Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1], version, 'Cargo version')
assert.ok(
  read('apps/server/cmd/learning-hub/main.go').includes('Learning Hub ' + version + '\\n'),
  'Go version',
)
const compose = read('deploy/compose.yaml').replaceAll('\r\n', '\n')
const image = 'learning-studio/hub:' + version
assert.ok(compose.includes('    image: ' + image + '\n'), 'Compose version')
const setup = installerName(version)
const signing = process.env.GITHUB_REF_TYPE === 'tag'
const updateFiles = signing ? ['latest.json', setup + '.sig'] : []
const files = [
  setup,
  'LearningHub-' + version + '-linux-amd64.tar.gz',
  'LearningHub-' + version + '-windows-x64.zip',
  'LearningStudio-' + version + '-source.zip',
  'LearningStudio-' + version + '-windows-x64.zip',
  'LearningSuite-' + version + '-windows-x64.zip',
]
const docker = 'LearningHub-' + version + '-docker-linux-amd64.tar.gz'
const stage = 'artifacts/stage'
const assets = 'artifacts/ready/assets'
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const task = process.argv[2] || 'check'

switch (task) {
  case 'check':
    console.log('Release version ' + tag)
    break
  case 'windows':
    mkdirSync(stage, { recursive: true })
    for (const name of files) {
      const path = join('artifacts', name)
      assert.equal(read(path + '.sha256').trim(), sha256(path) + '  ' + name, name)
      copyFileSync(path, join(stage, name))
    }
    for (const name of updateFiles) copyFileSync(join('artifacts', name), join(stage, name))
    copyFileSync('docs/课程中心手册.html', join(stage, 'LearningHub-' + version + '-guide.html'))
    break
  case 'compose': {
    // Use the same port binding, volume and runtime restrictions as the source build.
    const standalone = compose.replace(/^    build:\n(?:      .+\n)+/m, '')
    assert.doesNotMatch(standalone, /^\s*build:/m)
    assert.ok(standalone.includes('    image: ' + image + '\n'))
    mkdirSync(stage, { recursive: true })
    writeFileSync(join(stage, 'compose.yaml'), standalone)
    break
  }
  case 'verify': {
    const names = [
      ...files,
      ...updateFiles,
      'LearningHub-' + version + '-guide.html',
      docker,
      'compose.yaml',
    ].sort()
    assert.deepEqual(readdirSync(assets).sort(), names, 'Unexpected set of release assets')
    const sums = names.map((name) => {
      const file = join(assets, name)
      const stat = lstatSync(file)
      assert.ok(stat.isFile() && stat.size > 0, name)
      return sha256(file) + '  ' + name
    })
    writeFileSync(join(assets, 'SHA256SUMS.txt'), sums.join('\n') + '\n')
    const notes = 'docs/releases/' + tag + '.md'
    if (signing) {
      assert.ok(read(notes).trim(), 'Missing release notes')
      const published = json(join(assets, 'latest.json'))
      const signature = read(join(assets, setup + '.sig')).trim()
      assert.ok(signature && Number.isFinite(Date.parse(published.pub_date)))
      assert.equal(published.version, version)
      assert.equal(published.notes, read(notes).split(/^##/m)[0].trim())
      assert.deepEqual(published.platforms, manifest(version, signature, published.notes).platforms)
      copyFileSync(notes, 'artifacts/ready/release.md')
    }
    console.log(sums.join('\n'))
    break
  }
  default:
    throw new Error('Unknown task: ' + task)
}
