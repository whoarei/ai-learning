import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID, createHash } from 'node:crypto'
import { profile, fixture, discard, course } from './helpers.mjs'
import { hubCall, launchHub } from './hub-helpers.mjs'

test('桌面端独立校验下载摘要、服务实例和重定向，失败时不写课程', async (t) => {
  const p = await profile()
  const desk = fixture(p)
  const bytes = Buffer.from(JSON.stringify(course))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const manifest = {
    course_id: 'trial',
    version: '1.0.0',
    title: course.title,
    sha256,
    note: '初始版',
    bytes: bytes.length,
    created_at: 1,
    lesson_titles: course.lessons.map((l) => l.title),
    lesson_keys: course.lessons.map((_, i) => 'day' + i),
  }
  const item = {
    ...manifest,
    id: 'trial',
    goal: course.goal,
    category: 'JS',
    tags: [],
    lesson_count: 7,
    question_count: 70,
    test_count: 44,
    minutes: 680,
    version_count: 1,
    downloads: 0,
    updated_at: 1,
    can_publish: false,
    published: true,
  }
  let hubID = 'hub_01',
    damaged = true,
    redirect = false,
    forwarded = 0
  const srv = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('X-Hub-Id', hubID)
    if (req.url === '/redirect') forwarded++
    if (req.url === '/api/v1/me') {
      if (redirect) {
        res.writeHead(302, { Location: '/redirect' })
        res.end()
        return
      }
      res.end(JSON.stringify({ name: 'test', role: 'reader', key_id: 'test-key', hub_id: hubID }))
      return
    }
    if (req.url === '/api/v1/courses/trial') {
      res.end(JSON.stringify({ hub_id: hubID, course: item, versions: [manifest] }))
      return
    }
    if (req.url.endsWith('/download')) {
      const body = Buffer.from(bytes)
      if (damaged) body[body.indexOf('JavaScript')] = 75
      res.end(body)
      return
    }
    res.end(JSON.stringify({ hub_id: hubID, courses: [item] }))
  })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(async () => {
    srv.closeAllConnections()
    srv.close()
    await desk.close()
    await discard(p)
  })
  const address = 'http://127.0.0.1:' + srv.address().port
  const token = 'lh_' + randomUUID()
  await hubCall(desk, 'connect', { url: address, token })
  const before = await desk.call('catalog')
  await hubCall(desk, 'install', { remote_id: 'trial', version: '1.0.0' }, 'HUB_INTEGRITY')
  assert.deepEqual(before, await desk.call('catalog'))
  assert.equal((await hubCall(desk, 'catalog')).links.length, 0)
  damaged = false
  hubID = 'hub_02'
  await hubCall(desk, 'catalog', {}, 'HUB_CHANGED')
  redirect = true
  await hubCall(desk, 'connect', { url: address, token }, 'HUB_HTTP')
  assert.equal(forwarded, 0)
  assert.equal((await hubCall(desk, 'state')).hub_id, 'hub_01')
  hubID = 'hub_01'
  const result = await hubCall(desk, 'install', { remote_id: 'trial', version: '1.0.0' })
  assert.equal(result.action, 'linked')
})

test('不同课程中心使用相同的课程编号时相互隔离', async (t) => {
  const dirs = await Promise.all([profile(), profile(), profile()])
  const one = await launchHub(dirs[0]),
    two = await launchHub(dirs[1])
  const client = fixture(dirs[2])
  t.after(async () => {
    await Promise.all([one.stop(), two.stop(), client.close()])
    await Promise.all(dirs.map(discard))
  })
  const ids = []
  for (const [i, h] of [one, two].entries()) {
    const { token } = await h.issue('同名客户端', 'reader')
    await h.api('/courses/same/versions/1.0.0', {
      method: 'PUT',
      status: 201,
      data: {
        pack: { ...course, title: '同名课', goal: '学习目标 ' + i },
        lesson_keys: course.lessons.map((_, i) => 'lesson-' + i),
        note: '初版',
      },
    })
    await hubCall(client, 'connect', { url: h.url, token })
    const result = await hubCall(client, 'install', { remote_id: 'same', version: '1.0.0' })
    ids.push(result.course_id)
  }
  assert.notEqual(ids[0], ids[1])
  assert.deepEqual(
    (await client.call('catalog')).courses.slice(1).map((v) => v.goal),
    ['学习目标 0', '学习目标 1'],
  )
})
