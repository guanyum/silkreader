import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { languages } from '../shared/languages.ts'

const root = import.meta.dirname
const policy = readFileSync(join(root, 'dist/_headers'), 'utf8')
  .match(/Content-Security-Policy: (.+)/)[1]
const server = await preview({
  configFile: false, root, build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': policy } },
})
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const problems = []
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => problems.push(e.message))
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
  const requests = []
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || req.method() !== 'GET' || url.pathname.startsWith('/api/') ||
        !['document', 'stylesheet', 'script', 'image', 'media', 'other'].includes(req.resourceType())) {
      problems.push(req.method() + ' ' + req.resourceType() + ' ' + url)
      return route.abort()
    }
    requests.push(url.pathname)
    return route.continue()
  })
  page.on('response', response => { if (response.status() >= 400) problems.push(response.status() + ' ' + response.url()) })
  async function screenshot(name) {
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(Array.from(document.images).filter(img => img.getBoundingClientRect().top < innerHeight)
        .map(img => img.decode()))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.DEMO_SCREENSHOTS) await page.screenshot({
      path: join(process.env.DEMO_SCREENSHOTS, name + '.png'), animations: 'disabled',
    })
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const card = id => page.locator('main [data-demo-post="' + id + '"]')
  await page.goto(origin)
  await card(1).waitFor()
  await screenshot('mobile')
  assert.equal(await page.locator('main article').count(), 8)
  await page.locator('[data-mobile-category-filter] button[aria-expanded]').click()
  await page.getByRole('radio', { name: /^设计/ }).click()
  assert.equal(await page.locator('main article').count(), 2)
  await button('时间线').click()
  await card(2).getByRole('button', { name: '收起原帖翻译' }).click()
  assert.equal(await card(2).locator('[data-inplace-translation]').count(), 0)
  await card(2).getByRole('button', { name: '显示原帖翻译' }).click()
  await card(2).getByRole('button', { name: '用 AI 解释' }).click()
  await card(2).getByText('AI 解释').waitFor()
  await card(1).locator('[data-favorite-trigger]').click({ clickCount: 1 })
  await card(1).locator('[data-favorite-trigger]').click()
  await button('收藏').click()
  await card(1).waitFor()
  await button('时间线').click()
  await card(1).getByRole('button', { name: '标记帖子已读' }).click()
  await card(1).waitFor({ state: 'hidden' })
  await page.reload()
  await card(1).waitFor()
  assert.equal(await card(1).locator('[data-favorite-trigger]').getAttribute('aria-label'), '选择收藏方式')
  await button('搜索帖子').click()
  await page.getByRole('searchbox').fill('demo_ridge')
  assert.equal(await page.locator('main article').count(), 2)
  await button('关闭').click()
  await card(2).getByRole('button', { name: '帖子详情' }).click()
  await page.waitForURL('**/posts/10001')
  await page.reload()
  await page.locator('[data-post-detail-overlay] article').last().waitFor()
  assert.equal(await page.locator('[data-post-detail-overlay] article').count(), 3)
  await screenshot('detail')
  await button('关闭').click()
  await page.waitForURL(origin + '/')
  assert.ok(!requests.includes('/tour.mp4'))
  await card(6).getByRole('button', { name: '播放视频' }).click()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0)
  assert.ok(requests.includes('/tour.mp4'))
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({ state: 'hidden' })
  await page.evaluate(() => scrollTo(0, 0))
  await page.setViewportSize({ width: 1392, height: 864 })
  await screenshot('desktop')
  await button('选择聚合排序方式').click()
  await page.getByRole('menuitemradio', { name: /分数/ }).click()
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  assert.deepEqual((await page.locator('main article').evaluateAll(items => items.map(el => el.dataset.demoPost))).slice(0,3), ['1','3','5'])
  await button('页面语言').click()
  for (const lang of languages) {
    await page.getByRole('combobox').selectOption(lang)
    await page.waitForFunction(lang => document.documentElement.lang.split('-')[0] === lang, lang)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.getByRole('combobox').selectOption('en')
  await page.waitForFunction(() => document.documentElement.lang === 'en')
  await page.keyboard.press('Escape')
  await button('All').click()
  await screenshot('desktop-en')
  await page.setViewportSize({ width: 375, height: 812 })
  await screenshot('mobile-en')
  await card(1).getByText(/lake caught/).click()
  await page.waitForURL('**/posts/10000')
  await page.goBack()
  await page.waitForURL(origin + '/')
  await card(1).getByRole('button', { name: /1\/1/ }).click()
  await page.locator('[data-slot="dialog-content"] img').waitFor()
  await page.keyboard.press('Escape')
  assert.deepEqual(await page.evaluate(() => [localStorage.length,sessionStorage.length]), [0,0])
  assert.deepEqual(problems, [])
  console.log('Passed mobile and desktop reader, navigation, playback, all languages, static-only requests and session reset.')
} finally {
  if (problems.length) console.error(problems)
  await browser?.close()
  await server.close()
}
