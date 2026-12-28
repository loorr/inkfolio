/** 英文浏览器里打开构建产物：看得到的和读屏软件读到的文字都是英文。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openPage, sleep, until } from './browser.mjs'

const file = join(mkdtempSync(join(tmpdir(), 'quokkadown-en-')), 'notes.md')
writeFileSync(file, '# Title\n\nText with $x^2$ and $\\oops$.\n\n> [!NOTE]\n> Careful.\n\n[bad](javascript:alert(1))\n\n![pic](missing.png)\n\n```js\nconst a = 1\n```\n\n## Second\n')
const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/
const leftovers = (p) => {
  const found = []
  const w = p.window.document.createTreeWalker(p.window.document.body, 4)
  while (w.nextNode()) if (CJK.test(w.currentNode.data)) found.push(w.currentNode.data)
  for (const el of p.$$('*')) for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (CJK.test(el.getAttribute(a) ?? '')) found.push(`${a}=${el.getAttribute(a)}`)
  // 术语表的示例本来就是中英对照。
  return found.filter((s) => !s.includes('令牌桶 = token bucket'))
}

test('英文界面里没有剩下的中文', async (t) => {
  const p = await openPage(`app.html?file=${encodeURIComponent(pathToFileURL(file).href)}`, { language: 'en-US' })
  t.after(() => p.close())
  await until(() => p.$('.doc h1'), '渲染结果')
  await until(() => p.$$('.outline a').length, '目录')
  assert.equal(p.window.document.documentElement.lang, 'en')
  assert.equal(p.text('.alert-title'), 'Note')
  assert.match(p.text('.math-error-why'), /Unknown command/)
  assert.deepEqual(leftovers(p), [], '阅读页')
  await p.key('2', { altKey: true })
  await until(() => p.$('.cm-content'), '编辑器')
  assert.deepEqual(leftovers(p), [], '分屏')
  await p.key('f', { ctrlKey: true }, p.$('.cm-content'))
  await until(() => p.$('.cm-search'), '查找栏')
  assert.deepEqual(leftovers(p), [], '查找栏')
  for (const [name, opts] of [['/', { altKey: true, code: 'Slash' }], [',', { altKey: true, code: 'Comma' }]]) {
    await p.key(name, opts)
    await until(() => p.$('dialog, [role="dialog"]'), '对话框 ' + name)
    assert.deepEqual(leftovers(p), [], '对话框 ' + name)
    await p.click('Close')
    await sleep(50)
  }
  await p.click('Translate')
  await until(() => p.$('[role="dialog"], dialog'), '翻译对话框')
  await sleep(200)
  for (const s of ['Google Cloud', 'Youdao', 'LLM API']) {
    await p.click(s)
    assert.deepEqual(leftovers(p), [], '翻译：' + s)
  }
  assert.deepEqual(p.errors, [])
})
test('英文主页和引导', async (t) => {
  const p = await openPage('app.html?view=guide', { language: 'de', fileAccess: false })
  t.after(() => p.close())
  await until(() => /Allow access to file URLs/.test(p.text()), '引导')
  assert.deepEqual(leftovers(p), [])
  assert.deepEqual(p.errors, [])
})
test('中文浏览器仍显示中文', async (t) => {
  const p = await openPage('app.html', { language: 'zh-TW' })
  t.after(() => p.close())
  await until(() => /阅读、编辑和排版/.test(p.text()), '主页')
  assert.equal(p.window.document.documentElement.lang, 'zh-CN')
})
