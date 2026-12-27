// Optional upgrade test against a prior *released* desktop, never a real
// user profile. Pass an absolute path to its extracted directory.
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { profile, teacher, discard } from './helpers.mjs'
import { windowSession, openSide, showDirectory } from './window.mjs'
import { study, grade } from './journey.mjs'
if (!process.env.STUDIO_LEGACY_BIN)
  throw Error('Set STUDIO_LEGACY_BIN to the extracted 0.1.0 directory.')
const old = resolve(process.env.STUDIO_LEGACY_BIN)
const dir = await profile()
let app, ai
try {
  app = await windowSession(dir, old)
  ai = await teacher(dir, old)
  const saved = await study(app, ai, '02')
  const review = await grade(app, ai, '02')
  assert.equal(review.assessment.verdict, 'pass')
  await app.close()
  await ai.close()
  app = await windowSession(dir)
  ai = await teacher(dir)
  const { page } = app
  await expect(page.getByTestId('assessment-state')).toContainText('通过')
  await expect(page.getByTestId('open-hub')).toHaveCount(1)
  await showDirectory(page)
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
  const close = page.getByRole('button', { name: '收起目录' })
  if (await close.isVisible()) await close.click()
  await page.getByRole('button', { name: '笔记', exact: true }).click()
  await expect(page.getByTestId('notes')).toHaveValue(/仅测试档案/)
  await page.keyboard.press('Escape')
  const record = await ai.call('get_submission', { submission_id: saved.submission_id })
  assert.deepEqual(record.solution, saved.solution)
  assert.equal(record.assessment_id, review.assessment_id)
  assert.equal(record.revision_id, saved.revision_id)
  await openSide(page, '课程中心')
  await expect(page.getByTestId('hub-connect')).toBeDisabled()
  assert.deepEqual(app.errors, [])
  console.log(
    'PASS 0.1.0 → 0.2.0 · preserved lesson revision, answers, code, notes, grades and MCP grants',
  )
} finally {
  await app?.close()
  await ai?.close()
  await discard(dir)
}
