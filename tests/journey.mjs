// Real desktop UI and MCP journeys. Input is separate from both the question
// bank and the teacher's reviews. Never exercise the normal user profile.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { replaceEditor, openSide } from './window.mjs'
import { course } from './helpers.mjs'

export const steps = ['01-first', '01', '02', '03', '04-first', '04', '05', '06', '07']
export const dayNumber = (name) => Number(name.slice(0, 2))
export const loadStudent = async (name) =>
  JSON.parse(await readFile('tests/coursework/' + name + '.json', 'utf8'))
export const loadReview = async (name) =>
  JSON.parse(await readFile('tests/reviews/' + name + '.json', 'utf8'))
export const storeEvidence = async (folder, name, value) => {
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, name + '.json'), JSON.stringify(value, null, 2) + '\n', 'utf8')
}

export async function authorize(app, ai) {
  const { page } = app
  const before = await ai.call('get_learning_context')
  if (!before.courses.length) {
    await openSide(page, /AI 连接/)
    for (const name of ['read', 'assess', 'teach']) {
      const toggle = page.getByTestId('grant-' + name)
      await toggle.click()
      await expect(toggle).toBeChecked()
    }
    await page.keyboard.press('Escape')
  }
  const ctx = await ai.call('get_learning_context')
  expect(ctx.courses).toHaveLength(1)
  expect(ctx.courses[0].lessons).toHaveLength(7)
  expect(ctx.can_create).toBeFalsy()
  return ctx.courses[0]
}

async function switchLesson(page, n) {
  const button = page.getByTestId('lesson-' + n)
  if (!(await button.isVisible())) await page.getByRole('button', { name: '展开目录' }).click()
  await button.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(course.lessons[n - 1].title)
}

export async function study(app, ai, key, folder) {
  const { page, shot } = app
  const n = dayNumber(key)
  const lesson = course.lessons[n - 1]
  const { assignment, sections, quiz } = lesson.content
  const work = await loadStudent(key)
  const courseState = await authorize(app, ai)
  const chapter = courseState.lessons[n - 1]
  await switchLesson(page, n)
  const examples = []
  const edit = async (code) => {
    await replaceEditor(page, code)
  }
  const isRetry = key === '01' || key === '04'
  if (!isRetry) {
    await page.getByTestId('tab-read').click()
    for (const [j, s] of sections.entries()) {
      await page.locator('.ticks button').nth(j).click()
      await expect(page.locator('.reader h2')).toHaveText(s.title)
      await expect(page.locator('.reader .prose').first()).toBeVisible()
      const title = await page.locator('.reader h2').innerText()
      await page.getByTestId('run').click()
      const output = page.getByTestId('console').locator('pre').first()
      await expect(output).toBeVisible()
      expect(await output.getAttribute('class')).not.toBe('bad')
      const result = await output.textContent()
      expect(result).not.toContain('没有控制台输出')
      examples.push({ title, result })
      if (n === 1 && j === 0) await shot('reading')
      if (n === 5 && j === 0) await shot('module-example')
    }
    await storeEvidence(folder, key + '-examples', examples)
  } else {
    await page.getByTestId('tab-review').click()
    await expect(page.getByTestId('assessment-state')).toContainText('再练一次')
    await expect(page.locator('.supplement')).toHaveCount(1)
  }
  await page.getByRole('button', { name: '笔记', exact: true }).click()
  await page.getByTestId('notes').fill('仅测试档案 / ' + work.note)
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.getByTestId('tab-quiz').click()
  const correcting = key === '01' && (await page.getByTestId('retry-wrong').isVisible())
  if (correcting) {
    await page.getByTestId('retry-wrong').click()
    await expect(page.locator('.question h2')).toHaveText(quiz[5].prompt)
    await expect(page.locator('.grid-answers .marked')).toHaveCount(9)
  } else if (await page.getByTestId('quiz-score').count()) {
    await page.getByRole('button', { name: '重新自测' }).click()
    await page.getByTestId('confirm').click()
  }
  expect(work.answers).toHaveLength(quiz.length)
  for (const [j, code] of [...work.answers].entries()) {
    if (correcting && j !== 5) continue
    if (j === 0) await page.getByTestId('question-0').click()
    await expect(page.locator('.question h2')).toHaveText(quiz[j].prompt)
    await page.getByTestId('option-' + 'ABCDEF'.indexOf(code)).click()
    if (j < quiz.length - 1 && !correcting) await page.getByTestId('next-question').click()
  }
  await page.getByTestId('grade-quiz').click()
  const quizResult = await page.getByTestId('quiz-score').innerText()
  if (n === 1 && isRetry) await shot('quiz-complete')
  await page.getByTestId('tab-work').click()
  if (work.module) {
    await page.getByRole('button', { name: /tools\.js/ }).click()
    await edit(work.module)
    await page.getByRole('button', { name: new RegExp(assignment.filename.replace('.', '\\.')) }).click()
  }
  await edit(work.code)
  await page.getByTestId('explanation').fill(work.explanation)
  await page.getByTestId('run').click()
  await expect(page.getByTestId('console').locator('pre').last()).toBeVisible()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('pass-count')).toBeVisible()
  const count = await page.getByTestId('pass-count').innerText()
  await shot('day-' + key)
  await page.getByTestId('submit').click()
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('assessment-state')).toContainText('等待 AI')
  const { pending } = await ai.call('get_learning_context')
  const ticket = pending.find((x) => x.lesson_id === chapter.lesson_id)
  expect(ticket).toBeTruthy()
  const record = await ai.call('get_submission', { submission_id: ticket.submission_id })
  expect(record.solution.code.replaceAll('\r', '')).toBe(work.code)
  expect(record.solution.module.replaceAll('\r', '')).toBe(work.module || '')
  expect(record.solution.explanation).toBe(work.explanation)
  expect(JSON.stringify(record)).not.toContain('仅测试档案')
  expect(record.is_current).toBe(true)
  expect(count).toContain(String(record.tests.passed) + '/' + record.tests.total)
  await storeEvidence(folder, key + '-submission', record)
  console.log(
    key,
    lesson.title,
    examples.map((x) => x.result),
    quizResult,
    count,
  )
  return record
}
export async function grade(app, ai, key, folder) {
  const { page, shot } = app
  const n = dayNumber(key)
  const lesson = (await ai.call('get_learning_context')).courses[0].lessons[n - 1]
  const submission_id = lesson.submission_id
  const record = await ai.call('get_submission', { submission_id })
  const review = await loadReview(key)
  const work = await loadStudent(key)
  expect(record.solution.code).toBe(work.code)
  expect(record.solution.explanation).toBe(work.explanation)
  expect(record.score).toBe(review.score)
  expect(record.tests.passed).toBe(review.passed)
  await switchLesson(page, n)
  await page.getByTestId('tab-review').click()
  await ai.call('record_assessment', {
    request_id: 'course-review-' + key,
    submission_id,
    verdict: review.verdict,
    evidence: review.evidence,
    suggestion: review.suggestion,
  })
  if (review.practice)
    await ai.call('save_lesson', {
      request_id: 'course-extra-' + key,
      mode: 'append_practice',
      lesson_id: lesson.lesson_id,
      base_revision: lesson.revision_id,
      practice: review.practice,
    })
  const updated = await ai.call('get_submission', { submission_id })
  expect(updated.assessment.verdict).toBe(review.verdict)
  await expect(page.getByTestId('assessment-state')).toContainText(
    review.verdict === 'pass' ? '已通过' : '再练一次',
  )
  expect(await page.locator('.criterion').count()).toBe(review.evidence.length)
  if (review.practice) await expect(page.locator('.supplement')).toHaveCount(1)
  await storeEvidence(folder, key + '-review', updated)
  await expect(page.locator('.toast')).toHaveCount(0)
  await shot('review-' + key)
  console.log(key, review.verdict, review.evidence.length, 'evidence items', updated.assessment_id)
  return updated
}
