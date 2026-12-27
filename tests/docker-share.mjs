// A separate Compose project gets a fresh volume and a random loopback port.
// No regular hub, home-directory database or administrator secret is reused.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { fixture, profile, discard, course } from './helpers.mjs'
import { hubCall } from './hub-helpers.mjs'

const project = 'learning-studio-check-' + randomUUID().replaceAll('-', '')
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = String(socket.address().port)
await new Promise((resolve) => socket.close(resolve))
function compose(...args) {
  return execFileSync(
    'docker',
    [
      'compose',
      '--project-name',
      project,
      '-f',
      process.env.HUB_COMPOSE_FILE || 'deploy/compose.yaml',
      ...args,
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, HUB_HTTP_PORT: port },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  ).trim()
}
const start = () => {
  compose('up', '--no-build', '--wait', '--wait-timeout', '75', '-d')
  return 'http://127.0.0.1:' + port
}
const [pa, pb] = await Promise.all([profile(), profile()])
const a = fixture(pa),
  b = fixture(pb)
try {
  const url = start()
  const resp = await fetch(url)
  assert.equal(resp.status, 200)
  assert.match(await resp.text(), /Learning Hub/)
  const secret = compose('exec', '-T', 'hub', 'cat', '/data/admin-key.txt')
  const auth = await fetch(url + '/api/v1/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Learning-Hub': '1' },
    body: JSON.stringify({ secret }),
  })
  assert.equal(auth.status, 200)
  const cookie = auth.headers.get('set-cookie').split(';')[0]
  const issue = async (role) => {
    const res = await fetch(url + '/api/v1/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Learning-Hub': '1', Cookie: cookie },
      body: JSON.stringify({ role, name: 'docker-' + role }),
    })
    assert.equal(res.status, 201)
    return (await res.json()).token
  }
  const pub = await issue('publisher'),
    reader = await issue('reader')
  const info = await hubCall(a, 'connect', { url, token: pub })
  await hubCall(b, 'connect', { url, token: reader })
  const id = (await a.call('import', { pack: { ...course, title: 'Linux 跨端验证' } })).course_id
  const publish = {
    course_id: id,
    version: '1.0.0',
    category: '测试',
    tags: ['Docker'],
    note: '容器验证',
  }
  const { remote_id } = await hubCall(a, 'upload', publish)
  const installed = await hubCall(b, 'install', { remote_id, version: '1.0.0' })
  assert.equal(installed.action, 'installed')
  compose('down', '--timeout', '10')
  const url2 = start()
  const restored = await hubCall(a, 'connect', { url: url2, token: pub })
  assert.equal(restored.hub_id, info.hub_id)
  await hubCall(b, 'connect', { url: url2, token: reader })
  assert.equal((await hubCall(b, 'catalog')).courses[0].id, remote_id)
  await hubCall(a, 'upload', { ...publish, version: '1.1.0', note: '重建容器后再次发布' })
  const updated = await hubCall(b, 'install', { remote_id, version: '1.1.0' })
  assert.equal(updated.action, 'updated')
  assert.equal(updated.course_id, installed.course_id)
  assert.equal(updated.updated, 0)
  console.log(
    'PASS Docker/Linux · ' +
      process.platform +
      ' publisher + reader · persistent service identity · no duplicate revision on content-equivalent upgrade',
  )
} finally {
  await Promise.all([a.close(), b.close()])
  await Promise.all([discard(pa), discard(pb)])
  if (!/^learning-studio-check-[a-f0-9]{32}$/.test(project)) throw Error('invalid test namespace')
  compose('down', '--volumes', '--timeout', '10')
}
