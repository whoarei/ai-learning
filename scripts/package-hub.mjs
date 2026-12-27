import { mkdirSync, copyFileSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { buildNotices } from './notices.mjs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const folder = resolve('artifacts')
for (const os of ['windows', 'linux']) {
  const win = os === 'windows'
  const name = win ? 'LearningHub-windows-x64' : 'LearningHub-linux-amd64'
  const bin = win ? 'learning-hub.exe' : 'learning-hub'
  const pack = join(folder, name)
  const file = resolve('target', 'hub-' + os + '-amd64', bin)
  if (statSync(file).size < 1e6) throw Error('Go binary missing: ' + file)
  mkdirSync(pack, { recursive: true })
  copyFileSync(file, join(pack, bin))
  const doc = readFileSync('docs/服务端快速开始.txt', 'utf8')
  writeFileSync(
    join(pack, 'START-HERE.txt'),
    win ? '\uFEFF' + doc.replace(/\r?\n/g, '\r\n') : doc.replace(/\r\n/g, '\n'),
  )
  copyFileSync('deploy/config.example.yaml', join(pack, 'config.example.yaml'))
  writeFileSync(join(pack, 'THIRD-PARTY-NOTICES.txt'), buildNotices(os))
  const out = join(
    folder,
    'LearningHub-' + version + '-' + (win ? 'windows-x64.zip' : 'linux-amd64.tar.gz'),
  )
  const selected = [bin, 'START-HERE.txt', 'THIRD-PARTY-NOTICES.txt', 'config.example.yaml']
  // Use Go's standard archive writers. Preserve the Linux execute bit and
  // never include a running service's data directory or administrator key.
  execFileSync('go', ['run', './cmd/archive', name, out, ...selected], {
    cwd: resolve('apps/server'),
    env: { ...process.env, CGO_ENABLED: '0' },
    stdio: 'inherit',
  })
  const hash = createHash('sha256').update(readFileSync(out)).digest('hex')
  writeFileSync(out + '.sha256', hash + '  ' + basename(out) + '\n')
  console.log(out, statSync(out).size, hash)
}
