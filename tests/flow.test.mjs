import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { teacher, fixture, profile, course, run, discard } from './helpers.mjs'

test('Runner uses isolated inputs, virtual modules and a real microtask queue', () => {
  assert.deepEqual(
    run('input.x++; console.log(input.x)', [{ x: 1 }, { x: 1 }]).map((r) => r.output),
    ['2', '2'],
  )
  assert.equal(
    run(
      'import { read } from "./tools.js"; console.log(await read(input))',
      [4],
      'export const read = async n => n*3;',
    )[0].output,
    '12',
  )
  assert.equal(
    run("console.log('A'); Promise.resolve().then(()=>console.log('B'));console.log('C')")[0].output,
    'A\nC\nB',
  )
  assert.equal(
    run(
      'console.log(typeof process,typeof fetch,typeof __TAURI__,typeof require,typeof globalThis.document)',
    )[0].output,
    'undefined undefined undefined undefined undefined',
  )
  assert.equal(
    run("console.log('设备·零值',device.delay??500)", [{ delay: 0 }])[0].output,
    '设备·零值 0',
  )
})
test('Runner rejects host imports and contains errors and resource abuse', () => {
  for (const [code, pattern] of [
    ["import * as fs from 'node:fs';", /tools.js/],
    ["await import('../other.js')", /tools.js/],
    ['while(true) {}', /指令/],
    ["console.log('a'.repeat(9001))", /输出/],
    ['new ArrayBuffer(90000000)', /内存/],
    ['const = 1', /SyntaxError/],
    ["throw new Error('bad')", /bad/],
    ['await new Promise(()=>{})', /Promise/],
  ])
    assert.match(run(code)[0].error, pattern, code)
  assert.equal(run('console.log(42)')[0].output, '42')
})

test('MCP speaks stdio, can start with no UI and never initializes private storage', async (t) => {
  const dir = await profile(),
    ai = await teacher(dir)
  t.after(async () => {
    await ai.close()
    await discard(dir)
  })
  const tools = (await ai.client.listTools()).tools
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'create_course',
    'get_learning_context',
    'get_submission',
    'record_assessment',
    'save_lesson',
  ])
  assert.equal(ai.client.getServerVersion().name, 'learning-studio')
  await ai.call('get_learning_context', {}, 'NOT_INITIALIZED')
  assert.deepEqual(await readdir(dir), ['.test-profile'])
})

test('Authorized teaching, grading, stale responses, revocation and restart', async (t) => {
  const dir = await profile()
  let desk = fixture(dir),
    ai = await teacher(dir)
  t.after(async () => {
    await desk.close()
    await ai.close()
    await discard(dir)
  })
  const seeded = await desk.call('catalog')
  assert.equal(seeded.courses[0].passed, 0)
  assert.deepEqual((await ai.call('get_learning_context')).courses, [])
  const builtIn = seeded.courses[0]
  await ai.call('get_learning_context', { lesson_id: builtIn.lessons[0].lesson_id }, 'PERMISSION_DENIED')
  const q = { request_id: 'test-create', title: '微课程', goal: '验证教学流程', lessons: ['从零开始'] }
  await ai.call('create_course', q, 'PERMISSION_DENIED')
  await desk.call('allow_create', { enabled: true })
  const added = await ai.call('create_course', q)
  assert.deepEqual(await ai.call('create_course', q), added)
  await ai.call('create_course', { ...q, goal: 'changed' }, 'REQUEST_CONFLICT')
  const { course_id } = added
  const { lesson_id } = added.lessons[0]
  const content = structuredClone(course.lessons[0].content)
  content.assignment = {
    filename: 'test.js',
    brief: '读设备延时',
    starter: '// read',
    module: '',
    explain: '解释取值',
    rubric: ['保留零值'],
    cases: [
      { name: '0', input: 0, expected: '0' },
      { name: '缺失', input: null, expected: '5' },
    ],
  }
  const create = { request_id: 'write1', lesson_id, base_revision: null, mode: 'publish', content }
  const { revision_id } = await ai.call('save_lesson', create)
  await ai.call('save_lesson', { ...create, request_id: 'different-id' }, 'REVISION_CONFLICT')
  const detail = await desk.call('open', { lesson_id })
  assert.equal(detail.revision_id, revision_id)
  const answers = content.quiz.map((q) => q.answer)
  const solution = {
    code: 'console.log(input||5)',
    module: '',
    answers,
    explanation: '以为 0 是默认延时。',
  }
  await desk.call('save', {
    revision_id,
    serial: 0,
    draft: { ...detail.draft, ...solution, note: 'PRIVATE_MARKER' },
  })
  assert(
    !JSON.stringify(await ai.call('get_learning_context', { lesson_id })).includes('PRIVATE_MARKER'),
  )
  const task = { revision_id, token: randomUUID(), solution }
  const bad = await desk.call('submit', task)
  assert(!bad.eligible)
  assert.equal(bad.tests.passed, 1)
  assert.equal((await desk.call('submit', task)).submission_id, bad.submission_id)
  const first = await ai.call('get_submission', { submission_id: bad.submission_id })
  assert(first.is_current)
  assert(!JSON.stringify(first).includes('PRIVATE_MARKER'))
  const evidence = [{ criterion: 'R1', observation: '0 变成了 5。' }]
  const review = {
    request_id: 'judge1',
    submission_id: first.submission_id,
    verdict: 'pass',
    evidence,
    suggestion: '比较 0 和 null。',
  }
  await ai.call('record_assessment', review, 'CRITERIA_UNMET')
  const pass = {
    ...solution,
    code: 'console.log(input??5)',
    explanation: '0 有效，只有 null 和 undefined 需要默认值。',
  }
  const low = await desk.call('submit', {
    revision_id,
    token: randomUUID(),
    solution: { ...pass, answers: answers.map((a, i) => (i < 3 ? (a + 1) % 4 : a)) },
  })
  assert.equal(low.score, 70)
  await ai.call('record_assessment', { ...review, submission_id: low.submission_id }, 'CRITERIA_UNMET')
  const good = await desk.call('submit', { revision_id, token: randomUUID(), solution: pass })
  assert(good.eligible)
  assert.equal(good.attempt_no, 3)
  await desk.close()
  const stale = { ...review, verdict: 'revise' }
  const result = await ai.call('record_assessment', stale)
  assert(!result.was_current_at_write)
  const { pending } = await ai.call('get_learning_context')
  assert.deepEqual(
    pending.map((x) => x.submission_id),
    [good.submission_id],
  )
  const grade = {
    ...review,
    request_id: 'judge2',
    submission_id: good.submission_id,
    evidence: [{ criterion: 'R1', observation: '保留了 0，缺失值取 5。' }],
  }
  await ai.call(
    'record_assessment',
    { ...grade, evidence: [{ criterion: 'wrong', observation: '没依据' }] },
    'INVALID_INPUT',
  )
  const graded = await ai.call('record_assessment', grade)
  assert.deepEqual(await ai.call('record_assessment', grade), graded)
  await ai.call('record_assessment', { ...grade, request_id: 'judge3' }, 'ALREADY_ASSESSED')
  const practice = {
    request_id: 'extra',
    lesson_id,
    mode: 'append_practice',
    base_revision: revision_id,
    practice: { title: '布尔值', prompt: '如果是 false 呢？' },
  }
  await ai.call('save_lesson', practice)
  await ai.call('save_lesson', practice)
  const newer = await ai.call('save_lesson', {
    ...create,
    base_revision: revision_id,
    request_id: 'write2',
    content: { ...content, summary: '补充过的新教材' },
  })
  desk = fixture(dir)
  const old = await desk.call('open', { lesson_id })
  assert.equal(old.revision_id, revision_id)
  assert.equal(old.practice.length, 1)
  assert.equal(old.history.length, 3)
  assert.equal(old.draft.note, 'PRIVATE_MARKER')
  assert.equal((await desk.call('catalog')).courses[1].passed, 1)
  assert.equal((await desk.call('open', { lesson_id, revision_id: newer.revision_id })).draft.note, '')
  assert.equal((await desk.call('catalog')).courses[1].passed, 0)
  await desk.call('share', { course_id, grant: { read: true, assess: false, teach: false } })
  await ai.call('record_assessment', grade, 'PERMISSION_DENIED')
  await ai.call('save_lesson', practice, 'PERMISSION_DENIED')
  await desk.call('share', { course_id, grant: { read: false, assess: false, teach: false } })
  await ai.call('get_submission', { submission_id: first.submission_id }, 'PERMISSION_DENIED')
  assert.deepEqual((await ai.call('get_learning_context')).courses, [])
  const exported = await desk.call('export', { course_id })
  assert(!JSON.stringify(exported).includes('PRIVATE_MARKER'))
  const imported = await desk.call('import', { pack: exported })
  assert.notEqual(imported.course_id, course_id)
})
