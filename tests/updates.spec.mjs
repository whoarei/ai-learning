import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { profile, discard } from './helpers.mjs'
import { windowSession, openSide } from './window.mjs'

test('应用更新 · 免安装版可离线查看版本，默认关闭启动检查，设置可恢复', async () => {
  const dir = await profile()
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  let app
  try {
    app = await windowSession(dir)
    await openSide(app.page, '应用更新')
    const { page } = app
    await expect(page.getByTestId('app-version')).toContainText(
      'v' + version + ' · Windows x64 · 免安装版',
    )
    const box = page.getByRole('checkbox', { name: '启动时检查更新' })
    await expect(box).not.toBeChecked()
    await expect(page.getByTestId('check-update')).toBeEnabled()
    await expect(page.getByTestId('choose-update')).toHaveCount(0)
    await app.shot('update-info')
    await box.check()
    await page.keyboard.press('Escape')
    await openSide(page, '应用更新')
    await expect(box).toBeChecked()
    await box.uncheck()
    await page.setViewportSize({ width: 790, height: 590 })
    const dialog = page.getByRole('dialog')
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(app.errors).toEqual([])
  } finally {
    await app?.close()
    await discard(dir)
  }
})
