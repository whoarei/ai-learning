import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { course, profile, discard, fixture, teacher, exe } from './helpers.mjs'
import { launchHub, hubCall } from './hub-helpers.mjs'
const grants = { read: true, teach: true, assess: true }

test('甲乙共享 · 重复安装、隐私、更新固定版本、离线与撤销', async (t) => {
  const [server, alpha, beta] = await Promise.all([profile(), profile(), profile()])
  const hub = await launchHub(server)
  const a = fixture(alpha)
  let b = fixture(beta)
  const ma = await teacher(alpha),
    mb = await teacher(beta)
  t.after(async () => {
    await Promise.all([hub.stop(), a.close(), b.close(), ma.close(), mb.close()])
    await Promise.all([alpha, beta, server].map(discard))
  })
  const ka = await hub.issue('甲', 'publisher')
  const kb = await hub.issue('乙', 'reader')
  await hubCall(a, 'connect', { url: hub.url, token: ka.token })
  await hubCall(b, 'connect', { url: hub.url, token: kb.token })
  assert.equal((await hubCall(b, 'catalog')).courses.length, 0)
  const one = structuredClone(course)
  one.title = '共享实验 · JS'
  const { course_id } = await a.call('import', { pack: one })
  const chapter = (await a.call('catalog')).courses.find((c) => c.course_id === course_id).lessons[0]
  const initial = await a.call('open', { lesson_id: chapter.lesson_id })
  await a.call('share', { course_id, grant: grants })
  await a.call('save', {
    revision_id: initial.revision_id,
    serial: 0,
    draft: { ...initial.draft, note: 'ALPHA_NEVER_SHARE_NOTE', code: '// PRIVATE_DRAFT' },
  })
  const publication = {
    course_id,
    version: '1.0.0',
    category: '设备',
    tags: ['JS', '嵌入式'],
    note: '首次发布',
  }
  const first = await hubCall(a, 'upload', publication)
  assert.equal(first.created, true)
  assert.equal((await hubCall(a, 'upload', publication)).created, false)
  const remote_id = first.remote_id
  const download = await hub.api('/courses/' + remote_id + '/versions/1.0.0/download', {
    token: kb.token,
  })
  assert.deepEqual(Object.keys(download).sort(), ['goal', 'lessons', 'schema_version', 'title'])
  assert(!/ALPHA_NEVER_SHARE_NOTE|PRIVATE_DRAFT/.test(JSON.stringify(download)))
  const install = { remote_id, version: '1.0.0' }
  const second = await hubCall(b, 'install', install)
  assert.equal(second.action, 'installed')
  assert.equal((await hubCall(b, 'install', install)).action, 'unchanged')
  const library = await b.call('catalog')
  assert.equal(library.courses.length, 2)
  const bc = library.courses.find((c) => c.course_id === second.course_id)
  assert.notEqual(bc.course_id, course_id)
  assert(!bc.grant.read)
  assert(!(await mb.call('get_learning_context')).courses.length)
  await hubCall(b, 'upload', { ...publication, course_id: bc.course_id }, 'HUB_FORBIDDEN')
  await b.call('share', { course_id: bc.course_id, grant: grants })
  const learner = await b.call('open', { lesson_id: bc.lessons[0].lesson_id })
  const work = JSON.parse(await readFile('tests/coursework/01.json', 'utf8'))
  const solution = {
    answers: [...work.answers].map((s) => 'ABCDEF'.indexOf(s)),
    code: work.code,
    explanation: work.explanation,
  }
  await b.call('save', {
    revision_id: learner.revision_id,
    serial: 0,
    draft: { ...learner.draft, ...solution, note: 'BETA_PRIVATE_NOTE' },
  })
  const answer = await b.call('submit', {
    revision_id: learner.revision_id,
    solution,
    token: randomUUID(),
  })
  assert(answer.eligible)
  await mb.call('record_assessment', {
    submission_id: answer.submission_id,
    request_id: randomUUID(),
    verdict: 'pass',
    evidence: answer.assignment.rubric.map((r) => ({
      criterion: r.criterion,
      observation: '已在本机验证',
    })),
    suggestion: '复习零值。',
  })
  const change = async (client, detail, summary) =>
    client.call('save_lesson', {
      request_id: randomUUID(),
      lesson_id: detail.lesson_id,
      mode: 'publish',
      base_revision: detail.latest_id,
      content: { ...detail.content, summary },
    })
  await change(ma, initial, '更新 · 已发布的第二版')
  assert((await hubCall(a, 'catalog')).links[0].changed)
  await hubCall(a, 'upload', { ...publication, version: '1.1.0', note: '修订第一章' })
  await hubCall(b, 'install', install, 'HUB_CONFLICT')
  const result = await hubCall(b, 'install', { remote_id, version: '1.1.0' })
  assert.equal(result.updated, 1)
  assert.equal(result.added, 0)
  assert.equal(result.pinned, 1)
  const pinned = await b.call('refresh', { lesson_id: learner.lesson_id })
  assert.equal(pinned.revision_id, learner.revision_id)
  assert.equal(pinned.versions.length, 2)
  assert.equal(pinned.draft.note, 'BETA_PRIVATE_NOTE')
  assert.equal(pinned.history[0].assessment.verdict, 'pass')
  assert.equal((await b.call('catalog')).courses.find((c) => c.course_id === bc.course_id).passed, 1)
  const switched = await b.call('open', { lesson_id: learner.lesson_id, revision_id: pinned.latest_id })
  assert.equal(switched.content.summary, '更新 · 已发布的第二版')
  assert.equal(switched.draft.note, '')
  assert.equal(
    (await b.call('open', { lesson_id: learner.lesson_id, revision_id: learner.revision_id })).draft
      .note,
    'BETA_PRIVATE_NOTE',
  )
  await b.close()
  b = fixture(beta)
  if (exe) {
    assert.equal((await hubCall(b, 'state')).role, 'reader')
    assert(!(await readFile(join(beta, 'study.sqlite3'))).includes(kb.token))
  } else await hubCall(b, 'connect', { url: hub.url, token: kb.token })
  const latestA = await a.call('refresh', { lesson_id: initial.lesson_id })
  await change(mb, pinned, '乙尚未上传的改动')
  await change(ma, { ...latestA, content: { ...latestA.content } }, '更新 · 第三版')
  await hubCall(a, 'upload', { ...publication, version: '1.2.0', note: '第二次修订' })
  const update = { remote_id, version: '1.2.0' }
  await hubCall(b, 'install', update, 'HUB_LOCAL_EDITS')
  assert.equal((await b.call('refresh', { lesson_id: learner.lesson_id })).versions.length, 3)
  await hubCall(b, 'install', { ...update, confirmed: true })
  const after = await b.call('refresh', { lesson_id: learner.lesson_id })
  assert.equal(after.versions.length, 4)
  assert.equal(after.draft.note, 'BETA_PRIVATE_NOTE')
  assert.equal(after.history.length, 1)
  assert.equal((await a.call('refresh', { lesson_id: initial.lesson_id })).history.length, 0)
  const info = await hubCall(b, 'detail', { remote_id })
  assert.equal(info.versions.length, 3)
  assert.equal((await b.call('catalog')).courses[1].lessons[1].version, 1)
  await hub.api('/keys/' + kb.key.id, { method: 'DELETE', status: 204 })
  await hubCall(b, 'catalog', {}, 'HUB_UNAUTHORIZED')
  const db = await readFile(join(hub.root, 'hub.sqlite3'))
  for (const secret of [
    ka.token,
    kb.token,
    'ALPHA_NEVER_SHARE_NOTE',
    'BETA_PRIVATE_NOTE',
    answer.submission_id,
  ])
    assert(!db.includes(secret))
  await hub.stop()
  await hubCall(a, 'catalog', {}, 'HUB_OFFLINE')
  const offline = await b.call('test', { revision_id: learner.revision_id, code: work.code, module: '' })
  assert.equal(offline.passed, 6)
  await hubCall(b, 'disconnect')
  assert.equal(await hubCall(b, 'state'), null)
})

test('既有课程绑定、章节重排与插入、下载损坏回滚', async (t) => {
  const server = await profile(),
    beta = await profile()
  const hub = await launchHub(server),
    desk = fixture(beta)
  t.after(async () => {
    await Promise.all([hub.stop(), desk.close()])
    await Promise.all([beta, server].map(discard))
  })
  const { token } = await hub.issue('只读', 'reader')
  const existing = (await desk.call('catalog')).courses[0]
  const read = await desk.call('open', { lesson_id: existing.lessons[0].lesson_id })
  await desk.call('save', {
    revision_id: read.revision_id,
    serial: 0,
    draft: { ...read.draft, note: '原第一章' },
  })
  await hubCall(desk, 'connect', { url: hub.url, token })
  const path = '/courses/js/versions/'
  const first = { pack: course, lesson_keys: course.lessons.map((_, i) => 'day' + i), note: '初版' }
  const push = (tag, data) => hub.api(path + tag, { method: 'PUT', status: 201, data })
  await push('1.0.0', first)
  const get = (version, expectError) =>
    hubCall(desk, 'install', { remote_id: 'js', version }, expectError)
  const bound = await get('1.0.0')
  assert.equal(bound.action, 'linked')
  assert.equal(bound.course_id, existing.course_id)
  const update = structuredClone(first)
  update.pack.lessons.reverse()
  update.lesson_keys.reverse()
  update.pack.lessons[6].title = '基础 · 改名'
  update.pack.lessons.splice(1, 0, { ...course.lessons[1], title: '新增练习' })
  update.lesson_keys.splice(1, 0, 'new')
  update.base_version = '1.0.0'
  const result = await push('2.0.0', update)
  const r = await get('2.0.0')
  assert.equal(r.added, 1)
  assert.equal(r.updated, 0)
  const courses = (await desk.call('catalog')).courses
  assert.equal(courses.length, 1)
  assert.equal(courses[0].lessons[7].lesson_id, read.lesson_id)
  assert.equal(courses[0].lessons[7].title, '基础 · 改名')
  assert.equal((await desk.call('refresh', { lesson_id: read.lesson_id })).draft.note, '原第一章')
  const revised = structuredClone(update)
  revised.base_version = '2.0.0'
  revised.pack.goal = '新内容'
  const now = await push('3.0.0', revised)
  assert.notEqual(now.release.sha256, result.release.sha256)
  await writeFile(join(hub.root, 'packs', now.release.sha256 + '.json'), '{}')
  await get('3.0.0', 'HUB_UNAVAILABLE')
  assert.equal((await hubCall(desk, 'catalog')).links[0].version, '2.0.0')
  assert.equal((await desk.call('catalog')).courses[0].goal, existing.goal)
})
