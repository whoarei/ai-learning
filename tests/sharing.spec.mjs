import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { profile, discard, teacher, course } from './helpers.mjs'
import { windowSession, openSide, replaceEditor } from './window.mjs'
import { launchHub } from './hub-helpers.mjs'

async function connect(page, url, token) {
  await openSide(page, '课程中心')
  await page.getByTestId('hub-url').fill(url)
  await page.getByTestId('hub-token').fill(token)
  await page.getByTestId('hub-connect').click()
  await expect(page.getByTestId('hub-success')).toContainText('已连接')
}
async function upload(page, v, notes) {
  await page.getByTestId('hub-upload-tab').click()
  await page.getByTestId('upload-version').fill(v)
  await page.getByTestId('upload-note').fill(notes)
  await page.getByTestId('publish-course').click()
  await expect(page.getByTestId('hub-success')).toContainText('已发布')
}
test('两个 Windows 客户端共享课程，原版本与本地草稿可恢复', async () => {
  const [root, first, second] = await Promise.all([profile(), profile(), profile()])
  const hub = await launchHub(root)
  const a = await windowSession(first)
  let b
  const ma = await teacher(first)
  try {
    const pub = await hub.issue('备课端', 'publisher')
    const reader = await hub.issue('学习端', 'reader')
    const p = a.page
    const custom = structuredClone(course)
    custom.title = '设备编程实践 · 共享版'
    await openSide(p, '切换与管理课程')
    await p.locator('input[type=file]').setInputFiles({
      name: 'devices.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(custom)),
    })
    await expect(p.locator('.course-switch')).toContainText(custom.title)
    await openSide(p, /AI 连接/)
    for (const id of ['read', 'teach']) {
      await p.getByTestId('grant-' + id).click()
      await expect(p.getByTestId('grant-' + id)).toBeChecked()
    }
    await p.keyboard.press('Escape')
    await connect(p, hub.url, pub.token)
    await upload(p, '1.0.0', '设备课程首版')
    const cid = (await hub.api('/courses')).courses[0].id
    await expect(p.getByTestId('study-' + cid)).toBeVisible()
    await p.keyboard.press('Escape')
    b = await windowSession(second)
    const q = b.page
    await q.setViewportSize({ width: 1100, height: 770 })
    await connect(q, hub.url, reader.token)
    await expect(q.getByTestId('hub-upload-tab')).toBeDisabled()
    await q.getByLabel('查找共享课程').fill('设备编程')
    await q.getByTestId('install-' + cid).click()
    await expect(q.getByTestId('hub-success')).toContainText('已下载')
    await q.getByTestId('study-' + cid).click()
    await expect(q.locator('.course-switch')).toContainText(custom.title)
    await q.getByRole('button', { name: '笔记', exact: true }).click()
    await q.getByTestId('notes').fill('乙的私人学习笔记')
    await q.getByRole('button', { name: '完成', exact: true }).click()
    await q.getByTestId('tab-work').click()
    await replaceEditor(q, 'console.log("client-B-only");')
    await q.keyboard.press('Control+s')
    await expect(q.locator('.save-state')).toHaveText('已保存')
    const ctx = await ma.call('get_learning_context')
    const lid = ctx.courses[0].lessons[0].lesson_id
    const d = (await ma.call('get_learning_context', { lesson_id: lid })).detail
    await ma.call('save_lesson', {
      request_id: randomUUID(),
      mode: 'publish',
      base_revision: d.latest_id,
      lesson_id: lid,
      content: { ...d.content, summary: '第二版新增了延时与阈值说明。' },
    })
    await openSide(p, '课程中心')
    await upload(p, '1.1.0', '补充设备阈值和延时的解释')
    await p.keyboard.press('Escape')
    await openSide(q, '课程中心')
    await expect(q.getByTestId('install-' + cid)).toHaveText('更新')
    await q.getByTestId('hub-refresh').click()
    await expect(q.getByTestId('hub-success')).toContainText('已刷新')
    await b.shot('hub-update')
    await q.getByRole('button', { name: '版本详情' }).click()
    await expect(q.locator('.hub-release')).toHaveCount(2)
    await b.shot('hub-history')
    await q.getByTestId('install-' + cid).click()
    await expect(q.getByTestId('hub-success')).toContainText('修改 1 章')
    await expect(q.getByTestId('study-' + cid)).toBeVisible()
    await q.keyboard.press('Escape')
    await expect(q.getByTestId('code-editor')).toContainText('client-B-only')
    await expect(q.locator('.warning-line')).toContainText('新教材')
    const versions = q.getByLabel('教材版本')
    await expect(versions.locator('option')).toHaveCount(2)
    await versions.selectOption({ index: 0 })
    await q.getByTestId('confirm').click()
    await expect(q.locator('.intro')).toHaveText('第二版新增了延时与阈值说明。')
    await b.shot('hub-installed')
    await versions.selectOption({ index: 1 })
    await q.getByTestId('confirm').click()
    await expect(q.getByTestId('code-editor')).toContainText('client-B-only')
    await q.getByRole('button', { name: '笔记', exact: true }).click()
    await expect(q.getByTestId('notes')).toHaveValue('乙的私人学习笔记')
    await q.keyboard.press('Escape')
    const shared = JSON.stringify(await hub.api('/courses/' + cid + '/versions/1.1.0/download'))
    expect(shared).not.toContain('client-B-only')
    expect(shared).not.toContain('乙的私人学习笔记')
    expect(shared).not.toContain('note":')
    await hub.api('/keys/' + reader.key.id, { method: 'DELETE', status: 204 })
    await openSide(q, '课程中心')
    await expect(q.getByRole('alert')).toContainText('已撤销')
    await q.keyboard.press('Escape')
    await hub.stop()
    await q.getByTestId('run').click()
    await expect(q.getByTestId('console')).toContainText('client-B-only')
    expect(a.errors).toEqual([])
    expect(b.errors).toEqual([])
  } catch (e) {
    await a.shot('a-failure').catch(() => {})
    await b?.shot('b-failure').catch(() => {})
    throw e
  } finally {
    await Promise.all([a.close(), b?.close(), ma.close(), hub.stop()])
    await Promise.all([root, first, second].map(discard))
  }
})
