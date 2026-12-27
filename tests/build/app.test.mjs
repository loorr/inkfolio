import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DiskFile, DiskFolder, openPage, sleep, until } from './browser.mjs'

const dir = join(mkdtempSync(join(tmpdir(), 'quokkadown-')), '我的 文档')
mkdirSync(dir)
const file = join(dir, '测试 笔记.md')
const START = '# 标题一\n\n正文 $x^2$ 与 **粗体**。\n\n- [ ] 待办\n- [x] 完成\n\n## 第二节\n\n$$\n\\frac{a}{b}\n$$\n\n[另一篇](./另一篇.md#节) [外链](https://example.com)\n\n![图](图片/图 1.png)\n\n```js\nconst a = 1\n```\n'
writeFileSync(file, START)
const url = pathToFileURL(file).href
const page = (u = url) => `app.html?file=${encodeURIComponent(u)}`

test('双击打开：直接显示渲染结果', async () => {
  const p = await openPage(page())
  await until(() => p.$('.doc h1'), '渲染结果')
  assert.equal(p.text('.doc h1'), '标题一')
  assert.equal(p.$('.workspace').className, 'workspace mode-read')
  assert.equal(p.$$('.doc .katex').length, 2)
  await until(() => p.$$('.outline a').length, '目录')
  assert.deepEqual(p.$$('.outline a').map((a) => a.textContent), ['标题一', '第二节'])
  await until(() => p.window.document.title.startsWith('标题一 — 测试 笔记.md'), '标签页标题')
  const img = p.$('.doc img')
  assert.equal(img.src, new URL('图片/图 1.png', url).href)
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('编辑、预览、草稿、授权保存、冲突', async (t) => {
  const handle = new DiskFile(file)
  const p = await openPage(page(), { picker: { showOpenFilePicker: async () => [handle] } })
  await until(() => p.$('.doc h1'), '渲染结果')

  await t.test('分屏模式里输入，预览随之更新', async () => {
    await p.key('2', { altKey: true })
    assert.ok(p.$('.mode-split'))
    assert.match(p.text('.cm-content'), /标题一/)
    const before = p.$$('.doc .block')[1]
    await p.paste('新加的一行 $y$\n\n')
    await until(() => /新加的一行/.test(p.text('.doc')), '预览更新')
    assert.ok(p.$('.dirty'))
    assert.equal(p.$$('.doc .block').includes(before), true, '没有改动的块应当沿用原来的 DOM')
  })
  await t.test('切换模式不丢内容', async () => {
    await p.key('3', { altKey: true })
    assert.ok(p.$('.mode-edit'))
    await p.key('1', { altKey: true })
    assert.match(p.text('.doc'), /新加的一行/)
    await p.key('2', { altKey: true })
    assert.match(p.text('.cm-content'), /新加的一行/)
  })
  await t.test('首次保存先请求授权，核对后写入磁盘', async () => {
    const e = await p.key('s', { ctrlKey: true })
    assert.equal(e.defaultPrevented, true)
    await until(() => /第一次保存需要授权/.test(p.text()), '授权说明')
    assert.equal(readFileSync(file, 'utf8'), START, '授权前不应改动文件')
    await p.click('选择原文件…')
    await until(() => readFileSync(file, 'utf8').startsWith('新加的一行'), '写入磁盘')
    assert.equal(readFileSync(file, 'utf8'), '新加的一行 $y$\n\n' + START)
    await until(() => !p.$('.dirty'), '状态变为已保存')
  })
  await t.test('勾选任务会改写源码', async () => {
    const box = p.$$('.doc input[data-task]')[0]
    box.click()
    await until(() => /- \[x\] 待办/.test(p.text('.cm-content')), '源码更新')
    await p.key('s', { ctrlKey: true })
    await until(() => /- \[x\] 待办/.test(readFileSync(file, 'utf8')), '第二次保存不再询问')
  })
  await t.test('外部改动：没有本地修改时自动载入', async () => {
    writeFileSync(file, '# 外部新内容\n')
    p.window.dispatchEvent(new p.window.Event('focus'))
    await until(() => p.text('.doc h1') === '外部新内容', '载入新内容')
  })
  await t.test('外部改动：有本地修改时让用户选择', async () => {
    await p.paste('我的修改 ')
    writeFileSync(file, '# 别人又改了\n')
    await p.key('s', { ctrlKey: true })
    await until(() => /原文件在别处被改过/.test(p.text()), '冲突提示')
    assert.equal(readFileSync(file, 'utf8'), '# 别人又改了\n', '没有确认前不能覆盖')
    await p.click('用我的版本覆盖')
    await until(() => /我的修改/.test(readFileSync(file, 'utf8')), '覆盖写入')
  })
  await t.test('撤销可以找回', async () => {
    await p.click('撤销')
    await until(() => !/我的修改/.test(p.text('.doc')), '撤销')
  })
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('异常关闭后恢复草稿', async () => {
  writeFileSync(file, START)
  let p = await openPage(page())
  await until(() => p.$('.doc h1'), '渲染结果')
  await p.key('2', { altKey: true })
  await p.paste('没来得及保存')
  await sleep(750)
  await p.close()
  assert.equal(readFileSync(file, 'utf8'), START)
  p = await openPage(page())
  await until(() => /发现上次没有保存的草稿/.test(p.text()), '草稿提示')
  assert.doesNotMatch(p.text('.doc'), /没来得及保存/, '恢复前显示的是磁盘内容')
  await p.click('恢复草稿')
  await until(() => /没来得及保存/.test(p.text('.doc')), '草稿内容')
  assert.ok(p.$('.dirty'))
  await p.close()
})

test('没有打开文件访问权限时给出引导，打开后自动继续', async () => {
  let allowed = false
  const real = await openPage(page(), { fileAccess: () => allowed })
  await real.close()
  const missing = pathToFileURL(join(dir, '稍后才有.md')).href
  const p = await openPage(page(missing), { fileAccess: () => allowed })
  await until(() => /需要你打开一个开关/.test(p.text()), '权限引导')
  assert.match(p.text(), /允许访问文件网址/)
  assert.match(p.text(), /全部更改|始终/)
  writeFileSync(join(dir, '稍后才有.md'), '# 出现了')
  allowed = true
  p.window.dispatchEvent(new p.window.Event('focus'))
  await until(() => p.text('.doc h1') === '出现了', '自动重试')
  await p.close()
})

test('GBK 编码与 CRLF', async () => {
  const f = join(dir, 'gbk.md')
  writeFileSync(f, Buffer.concat([Buffer.from('# '), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from('\r\n\r\nabc\r\n')]))
  const handle = new DiskFile(f)
  const p = await openPage(page(pathToFileURL(f).href), { picker: { showOpenFilePicker: async () => [handle] } })
  await until(() => p.text('.doc h1') === '中文', '按 GBK 解码')
  assert.match(p.text('.toast'), /GB18030/)
  await p.key('2', { altKey: true })
  await p.paste('甲\n')
  await p.key('s', { ctrlKey: true })
  await p.click('选择原文件…')
  await until(() => readFileSync(f, 'utf8').startsWith('甲'), '保存')
  assert.equal(readFileSync(f, 'utf8'), '甲\r\n# 中文\r\n\r\nabc\r\n', '换行符应保持 CRLF')
  await p.close()
})

test('授权文件夹后可以直接保存', async () => {
  const f = join(dir, '文件夹授权.md')
  writeFileSync(f, '# 甲')
  const p = await openPage(page(pathToFileURL(f).href), { picker: { showDirectoryPicker: async () => new DiskFolder(dir) } })
  await until(() => p.$('.doc h1'), '渲染结果')
  await p.key('2', { altKey: true })
  await p.paste('乙')
  await p.key('s', { ctrlKey: true })
  await p.click('授权整个文件夹…')
  await until(() => readFileSync(f, 'utf8') === '乙# 甲', '保存')
  await p.close()
})

test('恶意内容不会执行', async () => {
  const f = join(dir, 'xss.md')
  writeFileSync(f, readFileSync(join(import.meta.dirname, '../fixtures/xss.md')))
  const p = await openPage(page(pathToFileURL(f).href))
  await until(() => /结束标记/.test(p.text('.doc')), '渲染结果')
  await sleep(100)
  assert.equal(p.window.pwned, undefined)
  const doc = p.$('.doc')
  assert.equal(doc.querySelectorAll('script, iframe, object, embed, form, style, link, meta, base, svg').length, 0)
  for (const el of doc.querySelectorAll('*'))
    for (const a of el.attributes) {
      assert.ok(!/^on/i.test(a.name), `事件属性 ${a.name}`)
      if (['href', 'src', 'xlink:href', 'data-src'].includes(a.name)) assert.ok(!/^\s*(javascript|vbscript|data:text)/i.test(a.value), `危险地址 ${a.value}`)
      if (a.name === 'style' && !el.closest('.katex')) assert.ok(!/position|url\(|z-index/i.test(a.value), `危险样式 ${a.value}`)
    }
  await p.close()
})

test('链接：文档内跳转、相对文档、外链', async () => {
  const f = join(dir, '链接.md')
  writeFileSync(f, '# 顶\n\n[下面](#第二节) [外](https://example.com/a) [图](a.pdf)\n\n## 第二节\n\n文')
  const p = await openPage(page(pathToFileURL(f).href))
  const links = await until(() => p.$$('.doc a').length === 3 && p.$$('.doc a'), '链接')
  await p.click(links[0])
  assert.equal(p.window.lastScrolled?.textContent, '第二节')
  await p.click(links[1])
  assert.deepEqual(p.window.opened, ['https://example.com/a'])
  await p.click(links[2])
  assert.deepEqual(p.chrome.tabs.created, [pathToFileURL(join(dir, 'a.pdf')).href])
  await p.close()
})

test('导出 PDF：真实引擎排版，保存到磁盘', async () => {
  const f = join(dir, '导出.md')
  mkdirSync(join(dir, '图片 素材'), { recursive: true })
  copyFileSync(join(import.meta.dirname, '../../samples/图片 素材/远山 夕阳.png'), join(dir, '图片 素材/远山 夕阳.png'))
  writeFileSync(f, '# 导出测试\n\n正文 $e^{i\\pi}+1=0$。\n\n![远山](<图片 素材/远山 夕阳.png>)\n\n$$\n\\badcommand\n$$\n')
  const target = join(dir, '结果.pdf')
  const p = await openPage(page(pathToFileURL(f).href), { picker: { showSaveFilePicker: async () => new DiskFile(target) } })
  await until(() => p.$('.doc h1'), '渲染结果')
  const e = await p.key('p', { ctrlKey: true })
  assert.equal(e.defaultPrevented, true, '应拦下浏览器的打印对话框')
  await until(() => /第 1 \/ 1 页/.test(p.text('.pdf-state')), '排版完成', 40000)
  assert.match(p.text('.pdf-issues'), /公式/)
  await until(() => p.$('.pdf-page canvas'), '预览画面', 10000)
  await p.click('导出')
  await until(() => { try { return readFileSync(target).length > 1000 } catch { return false } }, '写入 PDF')
  const pdf = readFileSync(target)
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert.match(pdf.toString('latin1'), /\/Image/)
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('主页与拖入文件', async () => {
  const p = await openPage('app.html', { fileAccess: false })
  await until(() => /打开文件/.test(p.text()), '主页')
  await until(() => /还差一步/.test(p.text()), '权限提示')
  await until(() => /测试 笔记\.md/.test(p.text('.recents')), '最近打开')
  const f = new DiskFile(file)
  writeFileSync(file, START)
  const drop = new p.window.Event('drop', { bubbles: true, cancelable: true })
  const blob = await f.getFile()
  drop.dataTransfer = { types: ['Files'], items: [{ kind: 'file', getAsFile: () => blob, getAsFileSystemHandle: async () => f }] }
  p.window.dispatchEvent(drop)
  await until(() => p.text('.doc h1') === '标题一', '拖入后显示')
  await until(() => /点击授权文档所在的文件夹/.test(p.text('.doc')), '本地图片说明')
  await p.close()
})

test('偏好会记住', async () => {
  const p = await openPage(page(), { chromeStorage: {} })
  await until(() => p.$('.doc h1'), '渲染结果')
  await p.key('2', { altKey: true })
  await sleep(300)
  assert.equal(p.storage().prefs.mode, 'split')
  await p.close()
  const q = await openPage(page())
  await until(() => p.$ && q.$('.mode-split'), '沿用分屏模式')
  await q.close()
})
