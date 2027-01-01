// Bundle a copy. Tauri stamps the bundle type into the executable, while
// LearningStudio.zip must continue to contain an unmodified portable build.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const desktop = join(root, 'apps/desktop')
const cli = join(root, 'node_modules/@tauri-apps/cli/tauri.js')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const files = [
  'learning-runner.exe',
  'learning-mcp.exe',
  'START-HERE.txt',
  'THIRD-PARTY-NOTICES.txt',
  'javascript-seven.course.json',
]

export function installerName(v) {
  return 'LearningStudio-' + v + '-windows-x64-setup.exe'
}

export function bundleInstaller({ appDir, output, config = {} }) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('需要 Windows x64 构建环境。')
  const v = config.version || version
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw Error('Unexpected installer version')
  const target = join(root, 'target/nsis-' + v)
  const release = join(target, 'release')
  mkdirSync(release, { recursive: true })
  mkdirSync(output, { recursive: true })
  copyFileSync(join(appDir, 'learning-studio.exe'), join(release, 'learning-studio.exe'))
  const resources = Object.fromEntries(files.map((name) => [join(appDir, name), name]))
  const overlay = {
    ...config,
    bundle: { resources },
  }
  execFileSync(
    process.execPath,
    [cli, 'bundle', '--ci', '-b', 'nsis', '--config', JSON.stringify(overlay)],
    {
      cwd: desktop,
      env: { ...process.env, CARGO_TARGET_DIR: target },
      stdio: 'inherit',
      windowsHide: true,
    },
  )
  const installer = join(output, installerName(v))
  copyFileSync(join(release, 'bundle/nsis/Learning Studio_' + v + '_x64-setup.exe'), installer)
  const hash = createHash('sha256').update(readFileSync(installer)).digest('hex')
  writeFileSync(installer + '.sha256', hash + '  ' + basename(installer) + '\n')
  console.log(basename(installer), statSync(installer).size, hash)
  return installer
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  bundleInstaller({ appDir: join(root, 'artifacts/LearningStudio'), output: join(root, 'artifacts') })
}
