import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'

const action = process.argv[2] || 'build'
const os = process.argv[3] || (process.platform === 'win32' ? 'windows' : process.platform)
const cwd = resolve('apps/server')
const dest = resolve('target', action === 'release' ? 'hub-' + os + '-amd64' : 'debug')
const output = join(dest, 'learning-hub' + (os === 'windows' ? '.exe' : ''))
const env = { ...process.env, GOOS: os, GOARCH: 'amd64', CGO_ENABLED: '0', GOTOOLCHAIN: 'local' }
const options = { env, cwd, stdio: 'inherit', windowsHide: true }
const goArgs = ['-p', '5', '-mod=readonly', '-tags', 'nomsgpack']
function run(cmd, args) {
  const r = spawnSync(cmd, args, options)
  if (r.error) throw r.error
  if (r.status !== 0) process.exit(r.status ?? 1)
}
switch (action) {
  case 'build':
  case 'release':
    mkdirSync(dest, { recursive: true })
    run('go', [
      'build',
      ...goArgs,
      '-trimpath',
      ...(action === 'release' ? ['-ldflags=-s -w'] : []),
      '-o',
      output,
      './cmd/learning-hub',
    ])
    console.log('Learning Hub · ' + output)
    break
  case 'start':
    run(output, [])
    break
  case 'test':
    run('go', ['test', ...goArgs, '-count=1', './...'])
    run('go', ['vet', ...goArgs, './...'])
    break
  case 'fmt-check': {
    const r = spawnSync('gofmt', ['-l', 'cmd', 'internal', '../../schemas/schema.go'], {
      ...options,
      stdio: 'pipe',
      encoding: 'utf8',
    })
    if (r.status !== 0 || r.stdout) {
      console.error(r.error || r.stderr || r.stdout)
      process.exit(1)
    }
    break
  }
  default:
    throw Error('Unsupported action: ' + action)
}
