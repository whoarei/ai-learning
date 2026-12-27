import { test, expect } from '@playwright/test'
import { windowSession, openSide, showDirectory } from './window.mjs'
import { teacher, profile, discard } from './helpers.mjs'
import { study, grade, steps, storeEvidence } from './journey.mjs'

// Replays the independently reviewed submissions. The published app never
// reads these instructor/learner fixtures. The real MCP server is used here.
test('七日课程 · 完整 36 个知识点、9 次提交、2 次补习与逐项批改', async () => {
  test.setTimeout(300_000)
  const dir = await profile()
  const records = process.env.STUDIO_EVIDENCE
  let ai, app
  try {
    app = await windowSession(dir)
    ai = await teacher(dir)
    let count = 0,
      exercises = 0
    for (const key of steps) {
      await test.step('学习与批改 ' + key, async () => {
        const original = await study(app, ai, key, records)
        const reviewed = await grade(app, ai, key, records)
        expect(reviewed.submission_id).toBe(original.submission_id)
        expect(reviewed.assessment.evidence.length).toBe(original.assignment.rubric.length)
        const ctx = await ai.call('get_learning_context')
        if (reviewed.assessment.verdict === 'pass') {
          expect(reviewed.eligible).toBe(true)
          count++
          exercises += reviewed.tests.passed
        }
        expect(ctx.courses[0].passed).toBe(count)
        expect(ctx.pending).toHaveLength(0)
        if (key === '01-first') expect(original.tests.passed).toBe(4)
        if (key === '04-first') {
          expect(original.eligible).toBe(true)
          expect(reviewed.assessment.verdict).toBe('revise')
        }
        if (reviewed.assessment.verdict === 'pass' && key !== '07') {
          await app.page.getByTestId('continue').click()
          await expect(app.page.getByTestId('lesson-' + (count + 1))).toHaveAttribute(
            'aria-current',
            'step',
          )
        }
      })
    }
    expect(count).toBe(7)
    expect(exercises).toBe(44)
    const ctx = await ai.call('get_learning_context')
    expect(ctx.courses[0].lessons.map((x) => x.attempt_no)).toEqual([2, 1, 1, 2, 1, 1, 1])
    await storeEvidence(records, 'progress', ctx)
    await openSide(app.page, '学习记录')
    await expect(app.page.getByTestId('report')).toContainText('整门课程已通过')
    await app.shot('completed')
    expect(app.errors).toEqual([])
    await app.close()
    app = await windowSession(dir)
    await expect(app.page.getByTestId('assessment-state')).toContainText('通过')
    await showDirectory(app.page)
    await expect(app.page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '7')
    await app.page.getByTestId('lesson-1').click()
    await expect(app.page.locator('.attempt-list button')).toHaveCount(2)
    await app.page.locator('.attempt-list button').last().click()
    await expect(app.page.getByTestId('assessment-state')).toContainText('再练一次')
    await expect(app.page.locator('.review-banner')).toContainText('历史提交')
    await expect(app.page.locator('.head-row .status')).toHaveText('已通过')
    // Also verify the progress after reopening the collapsed directory on small screens.
    await app.page.setViewportSize({ width: 960, height: 650 })
    await showDirectory(app.page)
    await expect(app.page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '7')
    expect(app.errors).toEqual([])
  } catch (e) {
    await app?.shot('full-course-error').catch(() => {})
    throw e
  } finally {
    await ai?.close()
    await app?.close()
    await discard(dir)
  }
})
