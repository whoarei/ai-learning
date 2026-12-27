import { test } from 'node:test'
import assert from 'node:assert/strict'
import { course, run } from './helpers.mjs'
import { loadStudent, loadReview, steps, dayNumber } from './journey.mjs'

test('36 个示例均能执行，题目有独立选项、有效答案和解析', () => {
  assert.equal(course.lessons.length, 7)
  let samples = 0,
    items = 0
  for (const { content } of course.lessons) {
    assert.equal(content.quiz.length, 10)
    assert.equal(content.pass_score, 80)
    for (const q of content.quiz) {
      assert.equal(q.choices.length, new Set(q.choices).size)
      assert.ok(q.choices[q.answer])
      assert.ok(q.why.trim())
      items++
    }
    for (const s of content.sections) {
      const [r] = run(s.example, [content.assignment.cases[0].input], s.module)
      assert.equal(r.error, null, s.title + ' ' + r.error)
      assert.ok(r.output.trim())
      samples++
    }
  }
  assert.equal(samples, 36)
  assert.equal(items, 70)
})

test('逐章验证参考解答、退回样本、初始代码与所有声明式测试', async () => {
  let checked = 0
  for (const key of steps) {
    const { content } = course.lessons[dayNumber(key) - 1]
    const s = await loadStudent(key),
      v = await loadReview(key)
    assert.equal(s.answers.length, content.quiz.length)
    const right = content.quiz.filter((q, i) => s.answers[i] === 'ABCDEF'[q.answer]).length
    assert.equal(v.score, right * 10, key)
    const { cases, starter, module } = content.assignment
    const inputs = cases.map((x) => x.input)
    const result = run(s.code, inputs, s.module)
    const passed = result.filter((r, i) => r.error === null && r.output === cases[i].expected).length
    assert.equal(passed, v.passed, key)
    if (v.verdict === 'pass') {
      assert.equal(passed, inputs.length)
      const attempt = run(starter, inputs, module)
      assert.ok(attempt.some((out, i) => out.output !== cases[i].expected))
      assert.ok(
        attempt.every((out) => out.error === null),
        'Starter should be executable: ' + key,
      )
      checked += passed
    }
  }
  assert.equal(checked, 44)
})
test('第四天输出相同但启动顺序不同，诊断日志能区分串行与并发', async () => {
  const sample = course.lessons[3].content.assignment.cases[0]
  for (const key of ['04-first', '04']) {
    const student = await loadStudent(key)
    const traced = student.code
      .replace('function poll(d) {', "function poll(d) { console.log('start',d.id);")
      .replace('if (!d.online)', "console.log('end',d.id);if (!d.online)")
    const [{ output }] = run(traced, [sample.input])
    assert.equal(output.indexOf('start B') < output.indexOf('end A'), key === '04')
    assert.equal(
      output
        .split('\n')
        .filter((s) => !s.startsWith('start ') && !s.startsWith('end '))
        .join('\n'),
      sample.expected,
    )
  }
})
test('在原题之外复测零值、重复 ID、乱序和损坏输入', async () => {
  const extra = [
    [
      '02',
      {
        devices: [
          { id: 'N', online: true, temp: -3.5 },
          { id: 'Z', online: true, temp: 0 },
        ],
        limit: -3.5,
      },
      'Valid: 2\nHot: N,Z\nAverage: -1.8',
    ],
    [
      '03',
      {
        events: [
          { id: 'k', temp: 72 },
          { id: 'k', temp: 64.99 },
          { id: 'k', temp: 65 },
        ],
      },
      'k HOT\nk OK\nActive: 0',
    ],
    ['05', { readings: [' 0 ', false, '\t'], limit: 0 }, 'HOT 0\nINVALID -\nINVALID -'],
    [
      '06',
      [
        { id: 'a', status: 201, body: 'false' },
        { id: 'b', status: 204, body: ' ' },
        { id: 'c', status: 200, body: '{"temp":1e999}' },
      ],
      'a DATA\nb JSON\nc DATA\nFailed: 3',
    ],
    [
      '07',
      {
        limit: 0,
        devices: [
          { id: 'A', wait: 4, online: true, body: '{"cpu":0,"memory":100,"temperature":-5}' },
          { id: 'A', wait: 0, online: true, body: '{"cpu":1,"memory":0,"temperature":-1}' },
        ],
      },
      'A WARN\nA OK\nSummary: OK=1 WARN=1 OFFLINE=0 INVALID=0',
    ],
  ]
  for (const [key, input, want] of extra) {
    const s = await loadStudent(key)
    assert.equal(run(s.code, [input], s.module)[0].output, want, key)
  }
})
test('拒绝处理独立于普通 JS 报错，保留异常发生前的日志', () => {
  const rejected = run('Promise.reject(new Error("offline")); console.log("ready")')[0]
  assert.match(rejected.error, /未处理的 Promise 拒绝.*offline/)
  assert.equal(rejected.output, 'ready')
  const caught = run(
    'const p = Promise.reject("late"); await Promise.resolve(); p.catch(console.log);',
  )[0]
  assert.equal(caught.error, null)
  assert.equal(caught.output, 'late')
  const normal = run('throw new Error("memory of fuel")')[0]
  assert.match(normal.error, /Error: memory of fuel/)
})
