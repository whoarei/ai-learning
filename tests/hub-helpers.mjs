import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { exe } from './helpers.mjs'

export async function launchHub(profile, options = {}) {
  const root = join(profile, 'hub')
  const file = resolve(process.env.STUDIO_HUB_BIN || 'target/debug/learning-hub' + exe)
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('LEARNING_HUB_')) delete env[k]
  const proc = spawn(file, ['--addr', '127.0.0.1:' + (options.port || 0), '--data', root], {
    cwd: profile,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const ended = once(proc, 'exit')
  let stderr = ''
  proc.stderr.on('data', (buf) => {
    stderr += buf.toString()
  })
  const lines = createInterface({ input: proc.stdout })
  let done = false
  async function stop() {
    if (done) return
    done = true
    if (proc.exitCode === null && !proc.signalCode) proc.kill()
    await ended
  }
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Hub startup timeout')), 18000)
      proc.once('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      lines.on('line', (line) => {
        if (line.startsWith('LISTEN ')) {
          clearTimeout(timer)
          resolve(line.slice(7))
        }
      })
      proc.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error('Hub exited ' + code + ' ' + stderr))
      })
    })
    const secret = (await readFile(join(root, 'admin-key.txt'), 'utf8')).trim()
    let cookie = ''
    async function api(path, { method = 'GET', data, status = 200, token, raw = false } = {}) {
      const res = await fetch(url + '/api/v1' + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Learning-Hub': '1',
          ...(token ? { Authorization: 'Bearer ' + token } : { Cookie: cookie }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      })
      if (res.status !== status)
        assert.fail(
          method +
            ' ' +
            path +
            ' got HTTP ' +
            res.status +
            ' (expected ' +
            status +
            '): ' +
            (await res.text()).slice(0, 170),
        )
      if (path === '/session' && res.status === 200) cookie = res.headers.get('set-cookie').split(';')[0]
      if (raw) return res
      if (res.status !== 204) return res.json()
    }
    await api('/session', { method: 'POST', data: { secret } })
    const issue = async (name, role) =>
      api('/keys', { method: 'POST', data: { name, role }, status: 201 })
    return { url, secret, issue, api, root, stop }
  } catch (e) {
    await stop().catch(() => {})
    throw e
  }
}
export const hubCall = (desk, op, fields = {}, expected) =>
  desk.call('hub', { request: { op, ...fields } }, expected)
