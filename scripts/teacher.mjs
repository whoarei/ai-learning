// Local convenience client. All operations go through the shipped MCP server,
// including authorization, input validation, immutable reviews and receipts.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const [tool = 'get_learning_context', arg, filename] = process.argv.slice(2)
const root = fileURLToPath(new URL('../', import.meta.url))
const exe = 'learning-mcp' + (process.platform === 'win32' ? '.exe' : '')
const commands = [
  'get_learning_context',
  'get_submission',
  'create_course',
  'save_lesson',
  'record_assessment',
]
const directories = process.env.STUDIO_BIN
  ? [resolve(process.env.STUDIO_BIN)]
  : ['artifacts/LearningStudio', 'target/release', 'target/debug'].map((p) => join(root, p))
const command = directories.map((d) => join(d, exe)).find(existsSync)
async function parameters() {
  if (!arg) return {}
  if (arg === '--file' && filename)
    return JSON.parse((await readFile(filename, 'utf8')).replace(/^\uFEFF/, ''))
  if (arg === '-') {
    let body = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) body += chunk
    return JSON.parse(body.replace(/^\uFEFF/, ''))
  }
  if (tool === 'get_submission') return { submission_id: arg }
  if (tool === 'get_learning_context')
    return arg.startsWith('l_') ? { lesson_id: arg } : { course_id: arg }
  throw new Error('写操作请提供 --file 参数文件.json 或用 - 从标准输入读取 JSON。')
}
async function main() {
  if (!command) throw new Error('请先构建或解压 Learning Studio。')
  if (![...commands, 'list'].includes(tool)) throw new Error('命令可选 list、' + commands.join('、'))
  const args = await parameters()
  const client = new Client({ name: 'learning-studio-local', version: '0.1.0' })
  const childEnv = Object.fromEntries(
    ['LOCALAPPDATA', 'STUDIO_DATA_DIR', 'SYSTEMROOT', 'USERPROFILE', 'HOME', 'TEMP', 'TMP']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  )
  try {
    await client.connect(new StdioClientTransport({ command, env: childEnv }))
    if (tool === 'list') {
      console.log(JSON.stringify((await client.listTools()).tools, null, 2))
      return
    }
    const res = await client.callTool({ name: tool, arguments: args })
    console.log(JSON.stringify(res.structuredContent ?? res.content, null, 2))
    if (res.isError) process.exitCode = 1
  } finally {
    await client.close()
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
