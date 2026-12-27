import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFile, mkdtemp, writeFile, realpath, rm } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'

export const exe = process.platform === 'win32' ? '.exe' : ''
export const bin = resolve(process.env.STUDIO_BIN || 'target/debug')
export const course = JSON.parse(await readFile('courses/javascript-seven.json', 'utf8'))
export async function profile() {
  const p = await mkdtemp(join(tmpdir(), 'studio-review-'))
  await writeFile(join(p, '.test-profile'), 'isolated sample data')
  return p
}
export async function discard(p) {
  const target = await realpath(p)
  assert.equal(dirname(target), await realpath(tmpdir()))
  assert.match(basename(target), /^studio-review-[\w-]{6}$/)
  assert.equal(await readFile(join(target, '.test-profile'), 'utf8'), 'isolated sample data')
  await rm(target, { recursive: true, force: true, maxRetries: 5 })
}
export async function teacher(dataDir, appDir = bin) {
  const t = new StdioClientTransport({
    command: join(appDir, 'learning-mcp' + exe),
    env: { ...process.env, STUDIO_DATA_DIR: dataDir },
    stderr: 'inherit',
  })
  const client = new Client({ name: 'learning-studio-verification', version: '1.0.0' })
  await client.connect(t)
  const call = async (name, args = {}, expectError) => {
    const reply = await client.callTool({ name, arguments: args })
    const data = reply.structuredContent || JSON.parse(reply.content[0].text)
    if (expectError) {
      assert.equal(reply.isError, true)
      assert.equal(data.code, expectError, JSON.stringify(data))
    } else {
      assert.notEqual(reply.isError, true, JSON.stringify(data))
    }
    return data
  }
  return { client, call, close: () => client.close() }
}
export function fixture(dataDir) {
  const proc = spawn(join(resolve('target/debug'), 'examples', 'desktop_fixture' + exe), [], {
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
    env: { ...process.env, STUDIO_DATA_DIR: dataDir },
  })
  const ended = once(proc, 'exit')
  const stream = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  const call = async (action, fields = {}, expected) => {
    proc.stdin.write(JSON.stringify({ action, ...fields }) + '\n')
    const { value, done } = await stream.next()
    assert(!done, 'desktop fixture exited before replying')
    const response = JSON.parse(value)
    if (expected) {
      assert.equal(response.error?.code, expected)
      return response.error
    }
    assert.equal(response.error, undefined, JSON.stringify(response.error))
    return response.data
  }
  return {
    call,
    close: async () => {
      proc.stdin.end()
      assert.equal((await ended)[0], 0)
    },
  }
}
export function run(code, inputs = [{}], module = '') {
  const result = spawnSync(join(bin, 'learning-runner' + exe), [], {
    encoding: 'utf8',
    input: JSON.stringify({ code, module, inputs }),
    windowsHide: true,
    timeout: 12_000,
  })
  assert.equal(result.status, 0, result.stderr || String(result.error))
  const rows = JSON.parse(result.stdout)
  assert.equal(rows.length, inputs.length)
  return rows
}
