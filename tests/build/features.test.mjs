/** 1.1 的功能：Mermaid、文件夹、标签、免密钥翻译。跑的是 dist/ 里的构建产物。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pseudo } from '../helpers/mock-services.ts'
import { DiskFile, DiskFolder, net, openPage, reopened, sleep, until } from './browser.mjs'

const RealChannel = globalThis.BroadcastChannel
let requests = 0
net.fetch = async () => {
  requests++
  throw new TypeError('不应该有网络请求')
}

const dir = mkdtempSync(join(tmpdir(), 'quokkadown-f-'))
const write = (name, text) => {
  const p = join(dir, name)
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, text)
  return p
}
const urlOf = (p) => pathToFileURL(p).href
const page = (p) => `app.html?file=${encodeURIComponent(urlOf(p))}`
const docTab = (p, name) => p.$$('.doc-tab').find((t) => t.querySelector('.tab-name').textContent.trim().startsWith(name))
const press = async (p, el, button = 0) => {
  el.dispatchEvent(new p.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button }))
  if (button === 1) el.dispatchEvent(new p.window.MouseEvent('auxclick', { bubbles: true, cancelable: true, button }))
  await sleep(20)
}
/** 看得见的那个标签里的内容 */
const LIVE = '.workspace:not([hidden])'

test('Mermaid：渲染、出错说明、看源码、切换主题、编辑时更新', async () => {
  const f = write('图表.md', '# 图\n\n```mermaid\nflowchart LR\n  A[开始] --> B{判断}\n  click A href "javascript:alert(1)"\n  B --> C["<img src=x onerror=alert(1)>结束"]\n```\n\n```mermaid\nflowchart LR\n A[ -->\n```\n\n```js\nconst a = 1\n```\n')
  const p = await openPage(page(f))
  await until(() => p.$('.diagram-view svg'), '图表', 15000)
  assert.match(p.text('.diagram-view svg'), /开始.*判断.*结束/)
  assert.equal(p.$$('.diagram-view svg').length, 1)
  await until(() => p.$('.diagram-error'), '错误说明')
  assert.match(p.text('.diagram-error'), /line 2/)
  assert.match(p.$$('.code-block')[1].querySelector('code').textContent, /A\[ -->/, '出错时保留源码')
  const svg = p.$('.diagram-view svg')
  assert.equal(svg.querySelectorAll('script, foreignObject, image, style, iframe').length, 0)
  for (const el of svg.querySelectorAll('*')) for (const a of el.attributes) {
    assert.ok(!/^on/i.test(a.name))
    assert.ok(!/javascript:/i.test(a.value))
  }
  assert.ok(!p.$$('.code-block')[2].classList.contains('diagram-ok'))
  await p.click(p.$('[data-diagram-source]'))
  assert.ok(p.$('.code-block').classList.contains('show-source'))
  const light = svg.outerHTML
  p.window.document.documentElement.dataset.theme === 'light' || assert.fail('默认应为浅色')
  await p.click('阅读外观')
  await p.click('深色')
  await until(() => p.$('.diagram-view svg') && p.$('.diagram-view svg').outerHTML !== light, '深色重画')
  await p.key('2', { altKey: true })
  await p.click(p.$('.diagram-error'))
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('文件夹：文件树、打开、筛选、新建、直接保存、文档间链接、图片', async (t) => {
  const root = join(dir, '项目 甲')
  write('项目 甲/说明.md', '# 说明\n\n[第二章](章节/第2章.md#小节) ![图](图片/a.png)\n')
  write('项目 甲/章节/第10章.md', '# 第十章\n')
  write('项目 甲/章节/第2章.md', '# 第二章\n\n## 小节\n')
  write('项目 甲/node_modules/x/README.md', '# 不该出现\n')
  write('项目 甲/.git/x.md', '# 不该出现\n')
  write('项目 甲/图片/a.png', 'x')
  write('项目 甲/空/readme.txt', 'x')
  const p = await openPage('app.html', { picker: { showDirectoryPicker: async (o) => (assert.equal(o.mode, 'readwrite'), new DiskFolder(root)) } })
  await until(() => p.button('打开文件夹'), '主页')
  await t.test('文件树只列 Markdown，按自然顺序', async () => {
    await p.click('打开文件夹')
    await until(() => p.$$('.tree .file').length, '文件树')
    // 只有当前层：章节 收起，说明 可见。
    assert.deepEqual(p.$$('.tree .dir > button:first-child').map((b) => b.textContent), ['章节'])
    assert.deepEqual(p.$$('.tree .file').map((b) => b.textContent), ['说明'])
    await p.click(p.$('.tree .dir > button'))
    assert.deepEqual(p.$$('.tree .file').map((b) => b.textContent), ['第2章', '第10章', '说明'])
  })
  await t.test('打开、授权内直接保存', async () => {
    await p.click(p.$$('.tree .file').find((b) => b.textContent === '说明'))
    await until(() => p.text(`${LIVE} .doc h1`) === '说明', '内容')
    assert.equal(p.text('.tree [aria-current]'), '说明')
    await p.key('2', { altKey: true })
    await p.paste('加一行\n\n')
    await p.key('s', { ctrlKey: true })
    await until(() => readFileSync(join(root, '说明.md'), 'utf8').startsWith('加一行'), '保存')
    assert.equal(p.$('.dialog'), null, '不应再要求授权')
  })
  await t.test('文件夹里的图片直接显示', async () => {
    await until(() => p.$(`${LIVE} .doc img`)?.src.startsWith('blob:'), '图片')
  })
  await t.test('文档之间的相对链接，连同锚点', async () => {
    await p.click(p.$$(`${LIVE} .doc a`)[0])
    await until(() => p.text(`${LIVE} .doc h1`) === '第二章', '第二章')
    await until(() => p.window.lastScrolled?.textContent === '小节', '锚点')
    assert.equal(p.$$('.doc-tab').length, 2)
    assert.equal(p.text('.tree [aria-current]'), '第2章')
  })
  await t.test('筛选', async () => {
    await p.fill('按文件名筛选', '章节 10')
    assert.deepEqual(p.$$('.tree .file').map((b) => b.textContent), ['第10章'])
    await p.fill('按文件名筛选', '没有')
    assert.match(p.text('.files'), /没有匹配的文件/)
    await p.fill('按文件名筛选', '')
  })
  await t.test('Alt+F 从目录跳到文件名搜索，回车打开第一个', async () => {
    await p.click('目录')
    await until(() => !p.$('.files-filter'), '停在目录')
    await p.key('f', { altKey: true })
    await until(() => p.window.document.activeElement === p.$('.files-filter'), '光标在搜索框里')
    // 只在已经打开的两个文档之间切换，后面的用例要数标签。
    for (const name of ['说明', '第2章']) {
      await p.fill('按文件名筛选', name)
      const before = p.text('.doc-name')
      await p.key('Enter', { isComposing: true }, p.$('.files-filter'))
      assert.equal(p.text('.doc-name'), before, '选字的回车不算')
      await p.key('Enter', {}, p.$('.files-filter'))
      await until(() => p.text('.doc-name').includes(name), '打开第一个')
    }
    await p.fill('按文件名筛选', '')
  })
  await t.test('新建文件：自动补后缀，不覆盖已有的', async () => {
    p.window.reply = '说明'
    await p.click('新建文件')
    await until(() => /已经有/.test(p.text('.toast')), '重名提示')
    assert.match(readFileSync(join(root, '说明.md'), 'utf8'), /加一行/)
    p.window.reply = '附录'
    await p.click('在 章节 里新建文件')
    await until(() => existsSync(join(root, '章节/附录.md')), '新文件')
    await until(() => /附录/.test(p.text('.tree [aria-current]')), '打开新文件')
    p.window.reply = '../外面'
    await p.click('新建文件')
    await until(() => /文件名里不能有/.test(p.text('.toast')), '拒绝路径')
    assert.equal(existsSync(join(dir, '外面.md')), false)
  })
  await t.test('侧栏切到目录', async () => {
    await press(p, docTab(p, '第2章'))
    await p.click(p.$$('.side-head button').find((b) => b.textContent === '目录'))
    await until(() => p.$$(`${LIVE} .outline a`).length === 2, '目录')
    await p.click(p.$$(`${LIVE} .side-head button`).find((b) => b.textContent === '文件'))
    assert.ok(p.$('.tree'))
  })
  await t.test('在系统里双击文件夹中的文件：沿用已打开的标签', async () => {
    const c = new RealChannel('quokkadown')
    const got = []
    c.onmessage = (e) => got.push(e.data)
    c.postMessage({ t: 'who', from: 'x' })
    await until(() => got[0]?.t === 'here', '应答')
    c.postMessage({ t: 'open', from: 'x', to: got[0].from, url: urlOf(join(root, '说明.md')) })
    await until(() => got[1]?.t === 'taken', '接收')
    await until(() => p.text('.tree [aria-current]') === '说明', '切到已有标签')
    assert.equal(p.$$('.doc-tab').length, 3, '没有重复打开')
    assert.deepEqual(p.chrome.tabs.updated, [[11, { active: true }]])
    assert.deepEqual(p.chrome.windows.updated, [[3, { focused: true }]])
    c.close()
  })
  assert.deepEqual(p.errors, [])
  await sleep(300)
  await p.close()
})

test('文件夹：主页列出最近的；浏览器收回权限后要再点一次', async () => {
  const p = await openPage('app.html')
  await until(() => /项目 甲/.test(p.text('.recents')), '最近的文件夹')
  assert.match(p.text(), /文件夹 项目 甲 › 章节/)
  await p.click(p.$$('.recents button').find((b) => b.textContent === '项目 甲'))
  await until(() => p.$$('.tree .file').length, '文件树')
  await p.click(p.$$('.tree .file').find((b) => b.textContent === '说明'))
  await until(() => p.text(`${LIVE} .doc h1`) === '说明', '内容')
  const kept = p.sessionStorage()
  await p.close()

  const q = await openPage('app.html', { sessionStorage: kept })
  await until(() => q.text(`${LIVE} .doc h1`) === '说明', '刷新后恢复')
  assert.ok(q.$('.tree'), '文件夹也恢复')
  await q.close()

  reopened.permission = 'prompt'
  const r = await openPage('app.html', { sessionStorage: kept })
  await until(() => /需要你再次允许/.test(r.text('.home')), '说明')
  assert.match(r.text('.files'), /再次允许访问这个文件夹/)
  reopened.permission = 'granted'
  await r.click(r.$('.files-note button'))
  await until(() => r.$('.tree') && r.text(`${LIVE} .doc h1`) === '说明', '点一次，文件夹和标签都恢复')
  assert.deepEqual(r.errors, [])
  await r.close()
})

test('标签：合并、切换不丢状态、关闭、刷新后恢复、开关', async (t) => {
  const a = write('甲.md', '# 甲文\n\n' + '段落。\n\n'.repeat(5))
  const b = write('乙.md', '# 乙文\n\n正文\n')
  const c = write('子/甲.md', '# 另一个甲\n')
  const p = await openPage(page(a))
  await until(() => p.text(`${LIVE} .doc h1`) === '甲文', '甲')
  assert.equal(p.$$('.doc-tab').length, 0, '只有一个文档时不显示标签栏')
  const give = async (f) => {
    const ch = new RealChannel('quokkadown')
    const got = []
    ch.onmessage = (e) => got.push(e.data)
    ch.postMessage({ t: 'who', from: 't' })
    await until(() => got.length, '应答')
    ch.postMessage({ t: 'open', from: 't', to: got[0].from, url: urlOf(f) })
    await until(() => got.some((m) => m.t === 'taken'), '接收')
    ch.close()
  }
  await t.test('别处双击的文件进到这里', async () => {
    await give(b)
    await until(() => p.text(`${LIVE} .doc h1`) === '乙文', '乙')
    assert.equal(p.$$('.doc-tab').length, 2)
    assert.equal(p.text('.doc-tab.on .tab-name'), '乙.md')
    assert.match(p.window.address, new RegExp(encodeURIComponent('%E4%B9%99.md')), '地址栏跟着换')
  })
  await t.test('各自的编辑内容、模式和撤销互不影响', async () => {
    await p.key('2', { altKey: true })
    const cm = () => p.$(`${LIVE} .cm-content`)
    const paste = async (text) => {
      const e = new p.window.Event('paste', { bubbles: true, cancelable: true })
      e.clipboardData = { getData: (x) => (x === 'text/plain' || x === 'Text' ? text : ''), files: [], types: ['text/plain'] }
      cm().dispatchEvent(e)
      await sleep(20)
    }
    await paste('改乙 ')
    await p.key('[', { altKey: true, code: 'BracketLeft' })
    assert.equal(p.text('.doc-tab.on .tab-name'), '甲.md')
    await until(() => /甲文/.test(cm().textContent), '甲的编辑器')
    assert.doesNotMatch(cm().textContent, /改乙/)
    await paste('改甲 ')
    await p.click('撤销')
    assert.doesNotMatch(cm().textContent, /改甲/)
    await press(p, docTab(p, '乙'))
    assert.match(cm().textContent, /改乙/, '甲的撤销不影响乙')
    assert.ok(docTab(p, '乙').classList.contains('dirty-tab'))
    assert.ok(!docTab(p, '甲').classList.contains('dirty-tab'))
    await until(() => /改乙/.test(p.text(`${LIVE} .doc`)), '预览')
  })
  await t.test('任何一个标签有改动，关页面都会提醒', async () => {
    await press(p, docTab(p, '甲'))
    const e = new p.window.Event('beforeunload', { cancelable: true })
    p.window.dispatchEvent(e)
    assert.equal(e.defaultPrevented, true)
  })
  await t.test('同名文件用文件夹区分；重复打开只切换', async () => {
    await give(c)
    await until(() => p.text(`${LIVE} .doc h1`) === '另一个甲', '另一个甲')
    assert.match(p.text('.doc-tab.on'), /甲\.md 子/)
    await give(a)
    await until(() => p.text(`${LIVE} .doc h1`) === '甲文', '甲')
    assert.equal(p.$$('.doc-tab').length, 3)
  })
  await t.test('关闭有改动的标签先确认，取消就留着；关闭后草稿还在', async () => {
    p.window.answer = false
    await press(p, docTab(p, '乙'), 1)
    assert.equal(p.$$('.doc-tab').length, 3)
    p.window.answer = true
    await p.click(docTab(p, '乙').querySelector('.tab-close'))
    assert.equal(p.$$('.doc-tab').length, 2)
    await give(b)
    await until(() => /发现上次没有保存的草稿/.test(p.text('.banner')), '草稿')
    assert.equal(readFileSync(b, 'utf8'), '# 乙文\n\n正文\n')
  })
  await t.test('接收文件时不闪：新内容排好之前一直显示原来的文档，未保存的内容还在', async () => {
    await p.click('恢复草稿')
    const before = p.$$('.doc-tab').length
    const d = write('丁.md', '# 丁文\n')
    const e = write('戊.md', '# 戊文\n')
    const seen = []
    const look = () => {
      const h = p.text(`${LIVE} .doc h1`)
      if (h !== seen.at(-1)) seen.push(h)
    }
    look()
    const watch = new p.window.MutationObserver(look)
    watch.observe(p.window.document.body, { subtree: true, childList: true, attributes: true })
    const old = seen[0]
    const send = async (url, others) => {
      const ch = new RealChannel('quokkadown')
      const got = []
      ch.onmessage = (m) => got.push(m.data)
      ch.postMessage({ t: 'who', from: 't' })
      await until(() => got.length, '应答')
      ch.postMessage({ t: 'open', from: 't', to: got[0].from, url, others })
      await until(() => got.some((m) => m.t === 'taken'), '接收')
      ch.close()
    }
    const focused = p.chrome.tabs.updated.length
    await send(null, [urlOf(d)])
    assert.equal(p.chrome.tabs.updated.length, focused, '同一批里晚到的文件不抢到前面')
    assert.deepEqual(seen, [old])
    assert.equal(p.$('.doc-tab.on').previousElementSibling.querySelector('.tab-name').textContent, '丁.md', '排在正在看的文档前面')
    await send(urlOf(e), [])
    assert.equal(p.text(`${LIVE} .doc h1`), '戊文', '回应时内容已经排好')
    assert.deepEqual(seen, [old, '戊文'], '中间没有空白')
    assert.equal(p.$$('.doc-tab').length, before + 2)
    watch.disconnect()
    assert.ok(docTab(p, '乙').classList.contains('dirty-tab'))
    await p.click(docTab(p, '戊').querySelector('.tab-close'))
    await p.click(docTab(p, '丁').querySelector('.tab-close'))
    await press(p, docTab(p, '乙'))
    await p.click('撤销')
  })
  const kept = p.sessionStorage()
  assert.deepEqual(p.errors, [])
  await p.close()
  await t.test('刷新页面后标签还在，看的还是那一个', async () => {
    const q = await openPage(page(b), { sessionStorage: kept })
    await until(() => q.text(`${LIVE} .doc h1`) === '乙文', '乙')
    assert.deepEqual(q.$$('.doc-tab .tab-name').map((x) => x.textContent.trim().slice(0, 4)).sort(), ['乙.md', '甲.md', '甲.md'])
    assert.equal(q.$$('.workspace').length <= 2, true, '没看过的标签先不排版')
    await q.key('w', { altKey: true })
    assert.equal(q.$$('.doc-tab').length, 2)
    // 关掉开关后再打开别的文档：原来的几个都要确认过才离开。
    await q.click('设置')
    q.$$('.settings input[role=switch]').find((x) => x.getAttribute('aria-label') === '合并到一个标签页').click()
    await q.click('关闭')
    await q.click('打开')
    await q.click(q.button('新建文档'))
    await until(() => q.$$('.doc-tab').length === 0 && q.text('.doc-name') === '未命名.md', '只剩一个')
    await q.close()
  })
})

test('标签：把文件交给已经打开的 Quokkadown，自己关闭；没有回应就在这里打开', async () => {
  const f = write('交接.md', '# 交接\n')
  const host = new RealChannel('quokkadown')
  const opened = []
  let answer = true
  host.onmessage = ({ data }) => {
    if (data.t === 'who') {
      host.postMessage({ t: 'here', from: 'old', to: data.from, seen: 1 })
      host.postMessage({ t: 'here', from: 'recent', to: data.from, seen: 2 })
    }
    if (data.t === 'open') {
      opened.push([data.to, data.url])
      if (answer) host.postMessage({ t: 'taken', from: data.to, to: data.from })
    }
  }
  const p = await openPage(page(f) + '#x', { others: 2 })
  await until(() => p.chrome.tabs.removed.length, '关闭自己')
  assert.deepEqual(opened, [['recent', urlOf(f) + '#x']], '交给最近用过的那个页面，锚点也带上')
  assert.equal(p.$('.workspace'), null)
  await p.close()
  answer = false
  const q = await openPage(page(f), { others: 1 })
  await until(() => q.text('.doc h1') === '交接', '自己打开', 6000)
  assert.deepEqual(q.chrome.tabs.removed, [])
  await q.close()
  // 关掉开关：不询问别的页面，也不接收别人的文件。
  opened.length = 0
  const r = await openPage(page(f), { others: 1, chromeStorage: { prefs: { tabs: false } } })
  await until(() => r.text('.doc h1') === '交接', '直接打开')
  assert.deepEqual(opened, [])
  const got = []
  host.onmessage = ({ data }) => got.push(data)
  host.postMessage({ t: 'who', from: 'z' })
  await sleep(120)
  assert.deepEqual(got, [])
  await r.close()
  host.close()
})

/** Chrome 自带翻译的替身：接口与文档一致，译文用假译文。 */
function fakeTranslator({ status = 'downloadable', fail = null } = {}) {
  const log = { created: [], texts: [] }
  let now = status
  return Object.assign(
    {
      availability: async () => now,
      create: async ({ sourceLanguage, targetLanguage, monitor }) => {
        log.created.push([sourceLanguage, targetLanguage])
        if (fail) throw new DOMException('x', fail)
        const m = new EventTarget()
        monitor?.(m)
        if (now === 'downloadable') for (const loaded of [0, 0.4, 1]) {
          m.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded }))
          await sleep(30)
        }
        now = 'available'
        return {
          translate: async (text) => {
            log.texts.push(text)
            await sleep(2)
            return pseudo(text, targetLanguage === 'zh')
          },
        }
      },
    },
    { log },
  )
}

test('没有密钥：默认用 Chrome 自带的翻译', async (t) => {
  requests = 0
  const f = write('免费.md', '# 标题\n\n第一句话。第二句话 $a_1$ 和**重点**。\n\n```mermaid\nflowchart LR\n甲-->乙\n```\n')
  const translator = fakeTranslator()
  const p = await openPage(page(f), { translator, chromeStorage: {} })
  await until(() => p.$('.doc p'), '内容')
  await t.test('选中一个词，再翻译整句', async () => {
    const node = p.$('.doc p').firstChild
    const r = p.window.document.createRange()
    r.setStart(node, 6)
    r.setEnd(node, 8)
    const sel = p.window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
    p.$('.doc p').dispatchEvent(new p.window.MouseEvent('pointerup', { bubbles: true }))
    await until(() => p.$('.sel-button'), '翻译按钮')
    await p.click(p.$('.sel-button button'))
    await until(() => /下载语言包/.test(p.text('.sel-box')), '第一次使用显示下载进度')
    await until(() => p.$('.sel-result'), '结果')
    assert.equal(p.text('.sel-source'), '二句')
    assert.match(p.text('.sel-result'), /tr2/)
    assert.match(p.text('.sel-box'), /Chrome 自带/)
    await p.click('翻译整句')
    await until(() => /第二句话 \$a_1\$ 和重点。/.test(p.text('.sel-source')) && p.$('.sel-result'), '整句')
    assert.deepEqual(translator.log.created, [['zh', 'en']], '翻译器只建立一次')
    await p.click('关闭')
  })
  await t.test('编辑区里选中，替换原文，公式和格式不变', async () => {
    await p.key('2', { altKey: true })
    p.$('.cm-content').focus()
    await p.key('a', { ctrlKey: true, keyCode: 65 }, p.$('.cm-content'))
    await p.key('t', { altKey: true })
    await until(() => p.$('.sel-result'), '结果')
    assert.match(p.$('.sel-result').textContent, /\$a_1\$/)
    assert.match(p.$('.sel-result').textContent, /\*\*tr2\*\*|\*\* ?tr2 ?\*\*/)
    assert.match(p.$('.sel-result').textContent, /甲-->乙/, '图表源码不翻译')
    await p.click('替换原文')
    await until(() => /tr2/.test(p.text('.cm-content')), '已替换')
    await p.click('撤销')
    await until(() => /第一句话/.test(p.text('.cm-content')), '可以撤销')
  })
  await t.test('谷歌云没填密钥时自动用自带的，并说明；全文翻译', async () => {
    p.window.getSelection().removeAllRanges()
    await p.key('1', { altKey: true })
    await p.click('翻译')
    await until(() => p.$('.translate'), '对话框')
    await until(() => /断网也能翻译/.test(p.text('.translate')), '状态')
    await p.click('谷歌云翻译')
    await until(() => /还没有填写密钥，现在用 Chrome 自带的免费翻译/.test(p.text('.translate')), '说明')
    await p.click('有道智云')
    assert.match(p.text('.translate'), /还没有填写密钥，现在用 Chrome 自带的免费翻译/)
    await p.click('译成英文')
    await until(() => /翻译完成/.test(p.text('.toast')), '完成', 15000)
    await until(() => /tr2/.test(p.text('.doc h1')), '译文')
    assert.ok(p.$('.doc .katex'))
  })
  assert.equal(requests, 0, '没有发出任何网络请求')
  assert.equal(p.chrome.permissions.granted.size, 0, '没有申请访问网址的权限')
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('自带的翻译用不了时说清楚原因和办法', async () => {
  const f = write('免费2.md', '# 标题\n')
  for (const [translator, dialog, message] of [[undefined, /需要桌面版 Chrome 138/, /没有自带翻译/], [fakeTranslator({ status: 'unavailable', fail: 'NotSupportedError' }), /用不了自带的翻译/, /不支持 Chrome 自带的翻译/]]) {
    const p = await openPage(page(f), { translator, chromeStorage: {} })
    await until(() => p.$('.doc h1'), '内容')
    p.window.getSelection().selectAllChildren(p.$('.doc h1'))
    await p.key('t', { altKey: true })
    await until(() => message.test(p.text('.sel-box .bad')), '说明')
    await p.click('翻译设置')
    await until(() => dialog.test(p.text('.translate')), '设置里的说明')
    await p.close()
  }
})

test('标签：停在主页时，从后台交来的文件也会显示出来', async () => {
  const f = write('后台.md', '# 后台\n')
  const p = await openPage('app.html')
  const ch = new RealChannel('quokkadown')
  const got = []
  ch.onmessage = ({ data }) => got.push(data)
  ch.postMessage({ t: 'who', from: 't' })
  await until(() => got.length, '应答')
  ch.postMessage({ t: 'open', from: 't', to: got[0].from, url: null, others: [urlOf(f)] })
  await until(() => got.some((m) => m.t === 'taken'), '接收')
  await until(() => p.text('.doc h1') === '后台', '显示')
  ch.close()
  await p.close()
})

test('长文档：先显示开头，分批补全，期间的锚点和输入都不丢', async () => {
  const text = Array.from({ length: 1500 }, (_, i) => `## 第 ${i} 节\n\n第 ${i} 段正文，${'文字'.repeat(70)}，见[引用][r]。`).join('\n\n') + '\n\n[r]: https://e.com/r\n'
  assert.ok(text.length > 200_000)
  const f = write('长文.md', text)
  const p = await openPage(page(f) + '#' + encodeURIComponent('第-1490-节'))
  await until(() => p.text('.doc h2') === '第 0 节', '开头')
  assert.ok(p.$$('.doc .block').length < 1000, '先只有开头')
  // 还没补全时就输入。
  await p.paste('# 新标题\n\n')
  await until(() => p.$$('.doc .block').length === 3001, '补全', 20_000)
  assert.equal(p.text('.doc h1'), '新标题')
  assert.equal(p.$('#u-第-1490-节')?.textContent, '第 1490 节', '锚点所在的块已经填好')
  assert.equal(p.$('.doc p a')?.getAttribute('href'), 'https://e.com/r', '定义在文末的引用也对')
  assert.match(p.$('.doc-name').textContent, /未保存/)
  assert.equal(p.$$('.outline li').length, 1501)
  await p.close()
})

test('自动隐藏工具栏：默认关闭；打开后移到顶部才出现，路过不算，菜单开着不收', async () => {
  const p = await openPage(page(write('隐藏.md', '# 隐藏\n\n正文\n')))
  await until(() => p.$('.pane-preview h1'), '正文')
  const bars = p.$('.bars')
  const move = (from, to) => {
    from.dispatchEvent(new p.window.MouseEvent('pointerout', { bubbles: true, relatedTarget: to }))
    to.dispatchEvent(new p.window.MouseEvent('pointerover', { bubbles: true, relatedTarget: from }))
  }
  const has = (c) => bars.classList.contains(c)
  const main = p.$('.main')
  assert.ok(!has('auto-hide'))
  await p.click('阅读外观')
  p.$('.popover input[role=switch]').click()
  await until(() => has('auto-hide'), '开关生效')
  assert.ok(has('peek'), '面板开着时不收起')
  main.dispatchEvent(new p.window.MouseEvent('pointerdown', { bubbles: true }))
  await until(() => !has('peek'), '关掉面板后收起')
  const edge = p.$('.bars-edge')
  move(main, edge)
  await sleep(30)
  move(edge, main)
  await sleep(250)
  assert.ok(!has('peek'), '只是路过')
  move(main, edge)
  await until(() => has('peek'), '停在顶部时出现')
  move(edge, main)
  await until(() => !has('peek'), '移开后收起')
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('快捷键：主页上就能新建、打开、看设置；查找在分屏里随处可用，阅读时留给浏览器', async (t) => {
  const p = await openPage('app.html')
  t.after(() => p.close()) // 失败时也要关，否则进程不退出
  await until(() => p.$('.home'), '主页')
  // 主页刚画出来时按键监听可能还没装上，慢的机器上要多按一次。
  await until(async () => {
    await p.key('f', { altKey: true })
    return /请先打开文件夹/.test(p.text('.toast'))
  }, '没有文件夹时说明')
  await p.key(',', { altKey: true, code: 'Comma' })
  assert.ok(p.$('.settings'))
  await p.key('n', { altKey: true })
  assert.equal(p.$$('.workspace').length, 0, '对话框开着时不响应')
  await p.click('关闭')
  await p.key('/', { altKey: true, code: 'Slash' })
  assert.match(p.text('.shortcuts'), /新建文档/)
  await p.click('关闭')
  // macOS 上 Option+N 是组合键，key 不是字母。
  await p.key('Dead', { altKey: true, code: 'KeyN' })
  await until(() => p.$('.mode-split .cm-content') && p.window.document.activeElement === p.$('.cm-content'), '新文档可以直接写')
  const find = await p.key('f', { ctrlKey: true })
  assert.ok(find.defaultPrevented && p.$('.cm-search'))
  await p.key('1', { altKey: true })
  assert.ok(!(await p.key('f', { ctrlKey: true })).defaultPrevented, '阅读时用浏览器的查找')
  // 设置会从前面的用例带过来，只看有没有反过来。
  const hidden = !!p.$('.bars.auto-hide')
  await p.key('h', { altKey: true })
  assert.equal(!!p.$('.bars.auto-hide'), !hidden)
  await p.key('h', { altKey: true })
  assert.equal(!!p.$('.bars.auto-hide'), hidden)
  let picked = 0
  p.window.showDirectoryPicker = async () => { picked++; throw new p.window.DOMException('', 'AbortError') }
  await p.key('o', { altKey: true })
  assert.equal(picked, 1)
  assert.deepEqual(p.errors, [])
})
