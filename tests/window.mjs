// Connect only to the WebView2 instance we spawn with an isolated profile.
// No debug switch or HTTP server exists in the released application itself.
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { bin, exe } from './helpers.mjs'

async function getPort() {
  const s = createServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = s.address().port
  await new Promise((r) => s.close(r))
  return port
}
export const shots = resolve(process.env.STUDIO_SHOTS ?? 'artifacts-test/screens')
export async function capturePage(page, name) {
  const options = { path: join(shots, name + '.png'), animations: 'disabled', scale: 'css' }
  try {
    return await page.screenshot(options)
  } catch (error) {
    // Chromium can miss the first composited frame after a resize. Retry only
    // that capture, without repeating any application action or assertion.
    if (!error.message.includes('Page.captureScreenshot): Unable to capture screenshot')) throw error
    await delay(150)
    return page.screenshot(options)
  }
}

export async function windowSession(dataDir, appDir = bin) {
  await mkdir(shots, { recursive: true })
  const port = await getPort()
  const proc = spawn(join(appDir, 'learning-studio' + exe), [], {
    cwd: dataDir,
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      WEBVIEW2_USER_DATA_FOLDER: join(dataDir, 'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-port=' + port + ' --remote-debugging-address=127.0.0.1',
    },
  })
  const end = once(proc, 'exit')
  let browser, page
  const errors = []
  const close = async () => {
    if (browser) await browser.close().catch(() => {})
    if (proc.exitCode === null && !proc.signalCode) proc.kill()
    await end
  }
  try {
    const start = Date.now()
    while (Date.now() - start < 30_000) {
      if (proc.exitCode !== null) throw new Error('Native app exited: ' + proc.exitCode)
      try {
        if (!browser)
          browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 2000 })
        page = browser
          .contexts()
          .flatMap((c) => c.pages())
          .find((p) => p.url().includes('tauri.localhost') || p.url().startsWith('tauri:'))
        if (page) break
      } catch (e) {
        if (Date.now() - start > 28000) throw e
      }
      await delay(150)
    }
    if (!page) throw new Error('WebView2 app window was not created')
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    const shot = (name) => capturePage(page, name)
    try {
      await page.getByTestId('tab-read').waitFor({ timeout: 12_000 })
    } catch (e) {
      await shot('startup-error').catch(() => {})
      throw new Error(
        [e.message, await page.locator('body').innerText(), ...errors].join('\n').slice(0, 1400),
      )
    }
    return { page, proc, errors, shot, close }
  } catch (e) {
    await close()
    throw e
  }
}

export async function replaceEditor(page, text) {
  const ed = page.getByTestId('code-editor')
  await ed.click()
  await ed.press('Control+a')
  await page.keyboard.insertText(text)
}
export async function showDirectory(page) {
  if (!(await page.getByRole('navigation', { name: '课程目录' }).isVisible())) {
    await page.getByRole('button', { name: '展开目录' }).click()
  }
}
export async function openSide(page, buttonName) {
  await showDirectory(page)
  await page.getByRole('button', { name: buttonName }).first().click()
}
