import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { course, fixture, profile, teacher, discard } from './helpers.mjs'
import { windowSession, openSide } from './window.mjs'
import { loadStudent } from './journey.mjs'

test('未配置 MCP 时手动批改也可用，预览、编号保护与正式成绩相互独立', async () => {
  const dir = await profile()
  let ai, app
  const desk = fixture(dir)
  try {
    const catalog = await desk.call('catalog')
    const chapter = catalog.courses[0].lessons[0]
    const l = await desk.call('open', { lesson_id: chapter.lesson_id })
    const work = await loadStudent('01')
    const solution = {
      code: work.code,
      module: '',
      answers: [...work.answers].map((c) => 'ABCDEF'.indexOf(c)),
      explanation: work.explanation,
    }
    await desk.call('save', {
      revision_id: l.revision_id,
      draft: { ...l.draft, ...solution, tab: 'review', checked: true, note: 'DO_NOT_SHARE' },
      serial: 0,
    })
    const original = await desk.call('submit', {
      revision_id: l.revision_id,
      token: randomUUID(),
      solution,
    })
    await desk.close()
    app = await windowSession(dir)
    ai = await teacher(dir)
    const { page } = app
    expect((await ai.call('get_learning_context')).courses).toHaveLength(0)
    await expect(page.getByTestId('assessment-state')).toContainText('等待 AI')
    // Intercept clipboard writes in this test's own WebView: leave the OS
    // clipboard untouched.
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (s) => {
            window.testOutput = s
          },
        },
      }),
    )
    await page.getByTestId('copy-full').click()
    const clip = await page.evaluate(() => window.testOutput)
    expect(clip).not.toContain('DO_NOT_SHARE')
    expect(clip).toContain(original.submission_id)
    expect(clip).toContain('console.log')
    await page.getByTestId('import-review').click()
    const paste = page.getByTestId('review-json')
    const preview = page.getByRole('button', { name: '预览评语' })
    await paste.fill('{"submission_id":"incorrect"}')
    await preview.click()
    await expect(page.getByRole('alert')).toContainText('编号不匹配')
    const feedback = {
      submission_id: original.submission_id,
      verdict: 'pass',
      evidence: original.assignment.rubric.map((r) => ({
        criterion: r.criterion,
        observation: '按本次作业核对。',
      })),
      suggestion: '继续下一节。',
    }
    await paste.fill('```json\n' + JSON.stringify(feedback) + '\n```')
    await preview.click()
    await expect(page.getByTestId('assessment-state')).toContainText('等待 AI')
    await page.getByRole('button', { name: '确认导入' }).click()
    await expect(page.getByTestId('assessment-state')).toContainText('已通过')
    await expect(page.locator('.assessment')).toContainText('手动导入')
    await expect(page.getByTestId('import-review')).toHaveCount(0)
    expect((await ai.call('get_learning_context')).courses).toHaveLength(0)
    expect(app.errors).toEqual([])
  } finally {
    await ai?.close()
    await app?.close()
    await desk.close().catch(() => {})
    await discard(dir)
  }
})

test('课程包经桌面导入，外部资源和脚本没有运行权限，键盘自测保留草稿', async () => {
  const dir = await profile()
  let app
  try {
    app = await windowSession(dir)
    const { page } = app
    const sample = structuredClone(course)
    sample.title = '临时的实验课程'
    sample.lessons = sample.lessons.slice(0, 1)
    sample.lessons[0].title = '输入与输出'
    sample.lessons[0].content.sections[0].body =
      '**正常正文**\n\n<script>window.untrusted=true</script>\n\n![远程图片](https://example.invalid/picture.png) [跳转](https://example.invalid/)'
    const remote = []
    await page.route('https://example.invalid/**', (r) => {
      remote.push(r.request().url())
      return r.abort()
    })
    await openSide(page, '切换与管理课程')
    await page.locator('input[type=file]').setInputFiles({
      name: 'safe-data.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(sample)),
    })
    await expect(page.locator('.reader')).toContainText('正常正文')
    await expect(page.locator('.reader script,.reader img,.reader a')).toHaveCount(0)
    expect(await page.evaluate(() => window.untrusted)).toBeFalsy()
    expect(remote).toEqual([])
    await page.getByTestId('tab-quiz').click()
    await page.keyboard.press('b')
    await expect(page.getByTestId('option-1')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('3')
    await expect(page.getByTestId('option-2')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId('option-1')).toHaveAttribute('aria-checked', 'true')
    expect(app.errors).toEqual([])
  } finally {
    await app?.close()
    await discard(dir)
  }
})
