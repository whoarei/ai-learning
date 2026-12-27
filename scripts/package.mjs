import { mkdirSync, copyFileSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { buildNotices } from './notices.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('本发行脚本面向 Windows x64。')
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const folder = resolve('artifacts')
const app = 'LearningStudio'
const out = join(folder, app)
mkdirSync(out, { recursive: true })
const executables = ['learning-studio.exe', 'learning-runner.exe', 'learning-mcp.exe']
const files = [
  ...executables,
  'START-HERE.txt',
  'THIRD-PARTY-NOTICES.txt',
  'javascript-seven.course.json',
]
const binaryDir = process.env.CARGO_TARGET_DIR || 'target'
for (const exe of executables) {
  const file = join(binaryDir, 'release', exe)
  if (statSync(file).size < 500000) throw Error('请先构建 ' + exe)
  copyFileSync(file, join(out, exe))
}
copyFileSync('courses/javascript-seven.json', join(out, 'javascript-seven.course.json'))
writeFileSync(
  join(out, 'START-HERE.txt'),
  '\uFEFF' + readFileSync('docs/快速开始.txt', 'utf8').replace(/\r?\n/g, '\r\n'),
)
writeFileSync(join(out, 'THIRD-PARTY-NOTICES.txt'), buildNotices())
const zip = join(folder, 'LearningStudio-' + version + '-windows-x64.zip')
const paths = files.map((f) => app + '/' + f)
execFileSync('tar.exe', ['-a', '-c', '-f', zip, ...paths], { cwd: folder })
const entries = execFileSync('tar.exe', ['-tf', zip], { encoding: 'utf8' }).trim().split(/\r?\n/)
if (JSON.stringify(entries.sort()) !== JSON.stringify(paths.sort())) throw Error('压缩包文件清单不符')
const checksum = createHash('sha256').update(readFileSync(zip)).digest('hex')
writeFileSync(zip + '.sha256', checksum + '  ' + basename(zip) + '\n')
console.log(JSON.stringify({ app: out, zip, bytes: statSync(zip).size, checksum }, null, 2))
