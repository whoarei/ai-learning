import { test, expect } from '@playwright/test'
import { profile, discard, course, teacher } from './helpers.mjs'
import { replaceEditor, windowSession, openSide } from './window.mjs'

test('WebView2 · 真实窗口完成编辑、自测、保存、重开、提交和批改', async () => {
  const dir = await profile()
  let app, ai
  try {
    app = await windowSession(dir)
    let { page } = app
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(course.lessons[0].title)
    await app.shot('desktop')
    await page.getByTestId('run').click()
    await expect(page.getByTestId('console')).toContainText('72 number')
    await replaceEditor(page, 'console.log("实验区测试")')
    await page.getByTestId('code-editor').press('Control+Enter')
    await expect(page.getByTestId('console')).toContainText('实验区测试')
    await page.getByTestId('advance').click()
    await page.getByRole('button', { name: '笔记', exact: true }).click()
    await page.getByTestId('notes').fill('仅保存在客户端：记住零值。')
    await page.getByRole('button', { name: '完成', exact: true }).click()
    await page.getByTestId('tab-quiz').click()
    const quiz = course.lessons[0].content.quiz
    for (const [i, q] of quiz.entries()) {
      await page.getByTestId('option-' + (i === 4 ? 0 : q.answer)).click()
      if (i < quiz.length - 1) await page.getByTestId('next-question').click()
    }
    await page.getByTestId('grade-quiz').click()
    await expect(page.getByTestId('quiz-score')).toContainText('90')
    await expect(page.locator('.explain')).toContainText('typeof null')
    await page.getByTestId('tab-work').click()
    await expect(page.getByTestId('code-editor')).not.toContainText('实验区测试')
    await replaceEditor(page, 'console.log(device.delay || 500);')
    await page.getByLabel('查看预期输出').selectOption('3')
    await expect(page.getByLabel('样例输入')).toHaveValue('3')
    await page.getByLabel('样例输入').selectOption('0')
    await expect(page.getByLabel('查看预期输出')).toHaveValue('0')
    await page.getByTestId('check').click()
    await expect(page.getByTestId('pass-count')).toContainText('0/6')
    await expect(page.getByTestId('difference').first()).toContainText('第 1 行')
    await page.getByTestId('explanation').fill('所有有效延时使用默认值，为什么不对？')
    await page.keyboard.press('Control+s')
    await expect(page.locator('.save-state')).toHaveText('已保存')
    expect(app.errors).toEqual([])
    await app.close()
    app = await windowSession(dir)
    page = app.page
    await expect(page.getByTestId('code-editor')).toContainText('device.delay')
    await expect(page.getByTestId('explanation')).toHaveValue(/为什么/)
    await page.getByTestId('submit').click()
    await page.getByTestId('confirm').click()
    await expect(page.getByTestId('assessment-state')).toContainText('等待 AI')
    ai = await teacher(dir)
    expect((await ai.call('get_learning_context')).courses).toHaveLength(0)
    await openSide(page, /AI 连接/)
    await page.getByTestId('grant-read').click()
    await page.getByTestId('grant-assess').click()
    await expect(page.getByTestId('grant-assess')).toBeChecked()
    await expect(page.getByTestId('mcp-config')).toContainText('learning-mcp')
    await page.keyboard.press('Escape')
    const ctx = await ai.call('get_learning_context')
    const submission_id = ctx.pending[0].submission_id
    const record = await ai.call('get_submission', { submission_id })
    expect(record.solution.code).toContain('|| 500')
    expect(JSON.stringify(record)).not.toContain('仅保存在客户端')
    // Simulate a learner editing while their earlier assessment arrives.
    await page.getByTestId('tab-work').click()
    await replaceEditor(page, 'console.log(device.delay ?? 500);')
    await ai.call('record_assessment', {
      submission_id,
      request_id: 'native-check',
      verdict: 'revise',
      evidence: [{ criterion: 'R2', observation: '用 || 会覆盖数字零。' }],
      suggestion: '保留 0，并补齐其他输出。',
    })
    await expect(page.locator('.head-row .status')).toHaveText('需补习')
    await expect(page.getByTestId('code-editor')).toContainText('?? 500')
    await page.getByTestId('tab-review').click()
    await expect(page.locator('.suggestion')).toContainText('保留 0')
    await page.getByTestId('tab-read').click()
    await expect(page.locator('.reader h2')).toHaveText(course.lessons[0].content.sections[1].title)
    await page.getByRole('button', { name: '笔记', exact: true }).click()
    await expect(page.getByTestId('notes')).toHaveValue('仅保存在客户端：记住零值。')
    await page.keyboard.press('Escape')
    expect(app.errors).toEqual([])
  } catch (e) {
    await app?.shot('failed-flow').catch(() => {})
    throw e
  } finally {
    await ai?.close()
    await app?.close()
    await discard(dir)
  }
})

test('Desktop · 常用尺寸、窄窗口、笔记与专注模式', async () => {
  const dir = await profile()
  let app
  try {
    app = await windowSession(dir)
    const { page } = app
    for (const [width, height] of [
      [1440, 900],
      [1120, 700],
      [960, 650],
      [790, 590],
    ]) {
      await page.setViewportSize({ width, height })
      for (const tab of ['read', 'quiz', 'work', 'review']) {
        await page.getByTestId('tab-' + tab).click()
        await expect(page.getByTestId('tab-' + tab)).toHaveAttribute('aria-current', 'page')
        const overflow = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              'main,.stage,.foot,.panel,.lab-head,.lab-actions,.side nav,.reader,.output,.head-row,.underbar',
            ),
          ]
            .filter((el) => el.scrollWidth - el.clientWidth > 2)
            .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
        )
        expect(overflow, tab + ' at ' + width).toEqual([])
        if (tab === 'work') {
          await page.getByRole('button', { name: '专注模式', exact: true }).click()
          await expect(page.locator('.lab.full')).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(page.locator('.lab.full')).toHaveCount(0)
        }
        if (width === 790) await app.shot('compact-' + tab)
      }
    }
    await openSide(page, '学习记录')
    await expect(page.getByTestId('report')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(app.errors).toEqual([])
  } catch (e) {
    await app?.shot('failed-size').catch(() => {})
    throw e
  } finally {
    await app?.close()
    await discard(dir)
  }
})
