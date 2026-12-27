// Rebuild a self-contained record from the independent trial and the
// unzipped-release replay. Never open a personal study database here.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const name = 'LearningStudio-0.1.0-windows-x64.zip'
const hash = async (p) =>
  createHash('sha256')
    .update(await readFile(p))
    .digest('hex')
const sha256 = await hash(join('artifacts', name))
const release = resolve(process.argv[2] || 'artifacts-test/release', 'evidence')
const trial = resolve('artifacts-test/experience/records')
const keys = ['01-first', '01', '02', '03', '04-first', '04', '05', '06', '07']
const records = []
for (const k of keys) {
  const attempt = await read(join(trial, k + '-review.json'))
  const first = await read(join(trial, k + '-submission.json'))
  const replay = await read(join(release, k + '-review.json'))
  assert.equal(attempt.submission_id, first.submission_id)
  assert.deepEqual(attempt.solution, first.solution)
  assert.deepEqual(attempt.solution, replay.solution)
  assert.equal(attempt.score, replay.score)
  assert.equal(attempt.tests.passed, replay.tests.passed)
  assert.equal(attempt.assessment.verdict, replay.assessment.verdict)
  assert.deepEqual(attempt.assessment.evidence, replay.assessment.evidence)
  assert.equal(attempt.assessment.evidence.length, attempt.assignment.rubric.length)
  assert.notEqual(attempt.submission_id, replay.submission_id)
  assert.equal(replay.assessment.source, 'mcp')
  assert(!('note' in attempt.solution))
  const { practice } = await read('tests/reviews/' + k + '.json')
  records.push({
    key: k,
    attempt,
    practice,
    replay: {
      id: replay.submission_id,
      assessment: replay.assessment_id,
      verdict: replay.assessment.verdict,
    },
  })
}
const examples = []
for (const k of keys.filter((k) => !['01', '04'].includes(k))) {
  const steps = await read(join(trial, k + '-examples.json'))
  assert.deepEqual(steps, await read(join(release, k + '-examples.json')))
  examples.push({ day: Number(k.slice(0, 2)), steps })
}
const progress = await read(join(trial, 'progress.json'))
const repeated = await read(join(release, 'progress.json'))
const final = records.filter((x) => x.attempt.assessment.verdict === 'pass')
const stats = {
  chapters: final.length,
  examples: examples.reduce((a, x) => a + x.steps.length, 0),
  questions: final.reduce((a, x) => a + x.attempt.quiz.length, 0),
  localChecks: final.reduce((a, x) => a + x.attempt.tests.passed, 0),
  submissions: records.length,
  assessments: records.filter((x) => x.attempt.assessment_id).length,
  practice: records.filter((x) => x.practice).length,
}
assert.deepEqual(stats, {
  chapters: 7,
  examples: 36,
  questions: 70,
  localChecks: 44,
  submissions: 9,
  assessments: 9,
  practice: 2,
})
for (const p of [progress, repeated]) {
  assert.equal(p.courses[0].passed, 7)
  assert.equal(p.pending.length, 0)
  assert(p.courses[0].lessons.every((l) => l.status === 'passed' && l.score === 100))
}
const evidence = {
  scope: '专用模拟学员。首次试学后按提交源码与解释逐项批改，解压版使用同一批作答和评语回归。',
  release: { name, sha256, course_sha256: await hash('courses/javascript-seven.json') },
  stats,
  examples,
  records,
}
const file = JSON.stringify(evidence, null, 2)
assert(!file.includes('仅测试档案 / '))
await writeFile('docs/验收数据.json', file + '\n', 'utf8')
console.log(stats, sha256)
