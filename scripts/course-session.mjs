// Manual, staged verification. Each "learn" leaves the actual submission for
// separate inspection before an instructor file is created and sent via MCP.
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { windowSession, openSide } from '../tests/window.mjs'
import { teacher } from '../tests/helpers.mjs'
import { study, grade, steps, storeEvidence } from '../tests/journey.mjs'
import assert from 'node:assert/strict'
const action = process.argv[2]
const keys = process.argv.slice(3)
const dir = resolve('artifacts-test/experience/profile')
const output = resolve('artifacts-test/experience/records')
await mkdir(dir, { recursive: true })
let app, ai
try {
  app = await windowSession(dir)
  ai = await teacher(dir)
  for (const key of keys) {
    assert(steps.includes(key))
    if (action === 'learn') await study(app, ai, key, output)
    else if (action === 'grade') await grade(app, ai, key, output)
    else if (action === 'show') {
      const data = JSON.parse(await readFile(resolve(output, key + '-submission.json'), 'utf8'))
      console.log(data)
    } else throw Error('learn, grade or show')
  }
  if (action === 'report') {
    const record = await ai.call('get_learning_context')
    await storeEvidence(output, 'progress', record)
    console.log(record.courses[0].lessons.map((x) => [x.title, x.status, x.score, x.attempt_no]))
    await openSide(app.page, '学习记录')
    await app.shot('finished-report')
  }
  assert.deepEqual(app.errors, [])
} catch (e) {
  await app?.shot('experience-failure').catch(() => {})
  throw e
} finally {
  await ai?.close()
  await app?.close()
}
