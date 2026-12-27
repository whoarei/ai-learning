import { test, expect } from '@playwright/test'
import { profile, discard, course } from './helpers.mjs'
import { launchHub } from './hub-helpers.mjs'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { shots } from './window.mjs'

test('Go 内嵌后台 · 发布、版本核对、旧包下载、分类筛选、下架和密钥生命周期', async ({ page }) => {
  const dir = await profile()
  const server = await launchHub(dir)
  const errors = []
  await mkdir(shots, { recursive: true })
  const screenshot = async (name) => {
    if (name !== 'admin-failure') await expect(page.locator('.ant-message-notice')).toHaveCount(0)
    return page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' })
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  try {
    await page.setViewportSize({ width: 1380, height: 900 })
    await page.goto(server.url)
    await expect(page.getByTestId('admin-secret')).toBeVisible()
    await screenshot('admin-login')
    await page.getByTestId('admin-secret').fill(server.secret)
    await page.getByRole('button', { name: '进入管理后台' }).click()
    await expect(page.getByTestId('admin-upload')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: '发布你的第一门课程' })).toBeVisible()
    await page.getByTestId('admin-upload').click()
    await page.getByTestId('load-sample').click()
    await expect(page.getByTestId('confirm-publish')).toBeEnabled()
    await page.getByTestId('confirm-publish').click()
    const first = page.locator('.course-name').first()
    await expect(first).toContainText(course.title)
    const id = (await server.api('/courses')).courses[0].id
    await first.click()
    await expect(page.locator('.peek')).toContainText('从一条设备记录开始')
    await page.getByTestId('publish-update').click()
    const data = structuredClone(course)
    data.lessons[0].title = '变化后的标题'
    data.lessons[0].content.summary = '新版练习和解题步骤'
    await page.getByTestId('upload-file').setInputFiles({
      name: 'v2.course.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
    await expect(page.getByTestId('confirm-publish')).toBeDisabled()
    await page.locator('.mapping .ant-select').first().click()
    await page
      .locator('.ant-select-item-option')
      .filter({ hasText: course.lessons[0].title })
      .first()
      .click()
    await page.getByTestId('release-version').fill('1.1.0')
    await page.getByTestId('release-note').fill('更新第一章教材并调整标题')
    await expect(page.getByTestId('confirm-publish')).toBeEnabled()
    await page.getByTestId('confirm-publish').click()
    await expect(page.locator('.version-btn').first()).toContainText('1.1.0')
    await first.click()
    await expect(page.locator('.peek')).toContainText('新版练习和解题步骤')
    await page.getByTestId('version-1.0.0').click()
    await expect(page.locator('.peek')).toContainText('从一条设备记录开始')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载 v1.0.0' }).click()
    const saved = await download
    const historical = JSON.parse(await readFile(await saved.path(), 'utf8'))
    expect(historical.lessons[0].title).toBe(course.lessons[0].title)
    await page.locator('.peek details summary').first().click()
    await screenshot('admin-history')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '更多操作' }).first().click()
    await page.getByText('编辑分类与标签', { exact: true }).click()
    await page.getByLabel('课程分类', { exact: true }).first().fill('设备开发')
    await page.getByRole('button', { name: '保存更改' }).click()
    await expect(page.locator('.taxonomy').first()).toContainText('设备开发')
    await page.getByTestId('search').fill('不存在的课程')
    await expect(page.getByText('未找到相符的课程')).toBeVisible()
    await page.getByTestId('search').fill('设备开发')
    await expect(first).toContainText(course.title)
    await page.getByTestId('search').clear()
    await page.locator('.toggle-live').first().click()
    await page.locator('.ant-popconfirm-buttons .ant-btn-primary').click()
    await expect(page.locator('.state').first()).toContainText('已下架')
    await page.locator('.toggle-live').first().click()
    await page.locator('.ant-popconfirm-buttons .ant-btn-primary').click()
    await expect(page.locator('.state').first()).toContainText('已上架')
    await page.getByRole('button', { name: '客户端密钥', exact: true }).click()
    await page.getByRole('button', { name: '创建密钥' }).click()
    await page.getByTestId('key-name').fill('测试学员')
    await page.getByRole('button', { name: '生成密钥' }).click()
    const token = await page.getByTestId('issued-token').inputValue()
    expect(token.startsWith('lh_')).toBeTruthy()
    await page.getByRole('button', { name: '我已保存' }).click()
    await expect(page.getByTestId('issued-token')).toHaveCount(0)
    expect((await server.api('/courses', { token })).courses[0].id).toBe(id)
    await page.getByRole('button', { name: /撤销/ }).first().click()
    await page.getByRole('button', { name: '确认撤销' }).click()
    await expect(page.locator('.ant-table-row').first()).toContainText('已撤销')
    await server.api('/courses', { token, status: 401 })
    await page
      .getByRole('button', { name: /课程库/ })
      .first()
      .click()
    await expect(page.locator('.ant-table-row')).toHaveCount(1)
    await screenshot('admin-catalog')
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await expect(page.getByRole('button', { name: '下载最新版本' })).toBeInViewport()
    expect(
      await page.locator('.ant-table-content').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screenshot('admin-mobile')
    await page.getByRole('button', { name: '退出登录' }).click()
    await page.locator('.ant-popconfirm-buttons .ant-btn-primary').click()
    await expect(page.getByTestId('admin-secret')).toBeVisible()
    expect(errors).toEqual([])
  } catch (e) {
    await screenshot('admin-failure')
    throw e
  } finally {
    await server.stop()
    await discard(dir)
  }
})
