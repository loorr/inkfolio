import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startMock } from '../helpers/mock-services.ts'
import { DiskFile, net, openPage, sleep, until } from './browser.mjs'

const mock = await startMock()
net.fetch = mock.fetch
after(() => mock.close())

const dir = mkdtempSync(join(tmpdir(), 'inkpage-tr-'))
mkdirSync(join(dir, '图片 素材'))
const file = join(dir, '设计说明.md')
const source = readFileSync(resolve(import.meta.dirname, '../../samples/06-长篇技术文档.md'), 'utf8')
writeFileSync(file, source)
copyFileSync(resolve(import.meta.dirname, '../../samples/图片 素材/存储引擎.svg'), join(dir, '图片 素材/存储引擎.svg'))
const page = (f = file) => `app.html?file=${encodeURIComponent(pathToFileURL(f).href)}`
const setup = async (p, service, fields) => {
  await p.click('翻译')
  await until(() => p.$('.translate'), '翻译对话框')
  await sleep(30)
  await p.click(service)
  for (const [k, v] of Object.entries(fields)) await p.fill(k, v)
}

test('谷歌：测试连接、全文翻译、三种视图、另存、原文不变', async (t) => {
  const out = new DiskFile(join(dir, '设计说明.en.md'))
  const p = await openPage(page(), { picker: { showSaveFilePicker: async (o) => ((p.suggested = o.suggestedName), out) } })
  await until(() => p.$('.doc h1'), '渲染结果')
  await t.test('没有密钥时不能开始，也没有发出任何请求', async () => {
    await p.click('翻译')
    await until(() => /还没有填写谷歌云的 API 密钥/.test(p.text('.translate')), '提示')
    assert.equal(p.button('测试连接').disabled, true)
    assert.equal(mock.calls.length, 0)
    await p.click('关闭')
  })
  await t.test('错误的密钥给出说明', async () => {
    await setup(p, '谷歌云翻译', { 'API 密钥': 'bad' })
    await p.click('测试连接')
    await until(() => /拒绝了请求/.test(p.text('.test-result')), '错误说明')
  })
  await t.test('正确的密钥连接成功', async () => {
    await p.fill('API 密钥', 'google-key')
    await p.click('测试连接')
    await until(() => /连接正常/.test(p.text('.test-result')), '成功')
    assert.deepEqual([...p.chrome.permissions.granted], ['https://translation.googleapis.com/*'])
    assert.match(p.text('.translate'), /段需要翻译，约发送 [\d,]+ 个字符/)
  })
  await t.test('翻译全文', async () => {
    await p.click('译成英文')
    await until(() => /翻译完成/.test(p.text('.toast')), '完成', 15000)
    assert.equal(p.$('.tr-bar .on').textContent, '译文')
    await until(() => /tr\d/.test(p.text('.doc h1')), '预览更新')
    await until(() => p.$$('.doc .katex').length > 40, '公式渲染')
    assert.ok(p.$('.doc img'))
  })
  await t.test('对照：每段原文后面跟着译文', async () => {
    await p.click('对照')
    await until(() => p.$('.doc [data-translation]'), '对照')
    const blocks = p.$$('.doc .block').slice(0, 6).map((b) => 'translation' in b.dataset)
    assert.deepEqual(blocks.slice(0, 4), [false, true, false, true])
  })
  await t.test('另存为单独的文件，原文件没有改动', async () => {
    await p.click('译文')
    await p.key('s', { ctrlKey: true })
    await until(() => existsSync(out.path ?? join(dir, '设计说明.en.md')) && /译文已保存/.test(p.text()), '保存')
    assert.equal(p.suggested, '设计说明.en.md')
    assert.match(readFileSync(join(dir, '设计说明.en.md'), 'utf8'), /```rust\npub fn get\(/)
    assert.equal(readFileSync(file, 'utf8'), source)
  })
  await t.test('不能用译文覆盖原文', async () => {
    p.window.showSaveFilePicker = async () => {
      writeFileSync(file, '') // 系统的保存窗口可能已经把选中的文件清空
      return new DiskFile(file)
    }
    await p.click('另存译文…')
    await until(() => /不能用译文覆盖原文/.test(p.text('.toast')), '拒绝')
    assert.equal(readFileSync(file, 'utf8'), source)
  })
  await t.test('译文可以编辑，切换视图不丢', async () => {
    await p.key('2', { altKey: true })
    await until(() => /tr\d/.test(p.text('.cm-content')), '编辑器里是译文')
    await p.paste('EDITED ')
    await until(() => /译文有修改/.test(p.text('.tr-bar')), '状态')
    await p.click('原文')
    assert.doesNotMatch(p.text('.cm-content'), /EDITED/)
    await p.click('译文')
    assert.match(p.text('.cm-content'), /EDITED/)
    assert.equal(p.$('.dirty'), null, '编辑译文不应让原文变成未保存')
    await p.key('1', { altKey: true })
    await sleep(700)
  })
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('重新打开：译文还在；原文改动后只补译变化的部分', async () => {
  const p = await openPage(page())
  await until(() => p.$('.tr-bar'), '找回译文')
  assert.match(p.text('.doc h1'), /日志结构/, '默认显示原文')
  mock.reset()
  await p.key('2', { altKey: true })
  await p.paste('全新的一段文字。\n\n')
  await until(() => /原文在翻译后又有改动/.test(p.text('.tr-bar')), '提示')
  await p.click('更新译文')
  await until(() => /翻译完成/.test(p.text('.toast')), '完成', 15000)
  assert.equal(p.window.confirms, 1, '译文手工改过，要先确认')
  // 新段落插在元数据前面，元数据因此变成正文，所以是两段；其余段落都不再发送。
  assert.equal(mock.calls.length, 1)
  assert.deepEqual(JSON.parse(mock.calls[0].body).q.map((q) => q.slice(0, 8)), ['全新的一段文字。', 'title: 日'])
  await p.key('1', { altKey: true })
  await p.close()
})

test('有道：签名正确，全文结构完整', async () => {
  const f = join(dir, '有道.md')
  writeFileSync(f, '# 标题\n\n用 `foo()` 计算 $x^2$ 的**结果**。\n')
  const p = await openPage(page(f))
  await until(() => p.$('.doc h1'), '渲染结果')
  await setup(p, '有道智云', { '应用 ID': 'app', 应用密钥: 'youdao-secret' })
  await p.click('译成英文')
  await until(() => /翻译完成/.test(p.text('.toast')), '完成')
  assert.equal(p.$$('.doc .katex').length, 1)
  assert.equal(p.text('.doc code'), 'foo()')
  await p.close()
})

test('大模型：停止、继续、失败的段落、对照版 PDF', async (t) => {
  const pdf = new DiskFile(join(dir, '对照.pdf'))
  const f = join(dir, '大模型.md')
  writeFileSync(f, source)
  const p = await openPage(page(f), { picker: { showSaveFilePicker: async (o) => ((p.suggested = o.suggestedName), pdf) } })
  await until(() => p.$('.doc h1'), '渲染结果')
  mock.reset()
  mock.state.behavior.delay = 60
  await setup(p, '大模型接口', { 接口地址: 'https://llm.test/v1', 'API 密钥': 'llm-key', 模型: 'm', 术语表: '快照 = snapshot' })
  await p.click('译成英文')
  await t.test('进度和停止', async () => {
    await until(() => /通读全文/.test(p.text('.tr-bar')), '通读')
    await until(() => /翻译中 [1-9]\d* \/ \d+/.test(p.text('.tr-bar')), '进度', 8000)
    await p.click('停止')
    await until(() => /译好的部分留着/.test(p.text('.toast')), '停止')
    await until(() => /tr\d/.test(p.text('.doc')), '已译部分')
  })
  await t.test('继续：译完剩下的；译不好的段落保留原文并列出', async () => {
    mock.reset()
    mock.state.behavior.llm = (items) => (items.some((i) => i.text.includes('校验覆盖')) ? '{"items":[]}' : null)
    await p.click('继续')
    await until(() => !p.button('停止') && /1 段保留了原文/.test(p.text('.tr-bar')), '完成', 15000)
    await p.click('1 段保留了原文')
    assert.match(p.text('.tr-failures'), /每个块后面有 5 字节的尾部/)
    mock.reset()
    await p.click('重试')
    await until(() => /翻译完成/.test(p.text('.toast')), '重试成功', 15000)
  })
  await t.test('对照版导出 PDF', async () => {
    await p.click('对照')
    await p.key('p', { ctrlKey: true })
    await until(() => p.button('导出') && !p.button('导出').disabled, '排版', 20000)
    await p.click('导出')
    await until(() => /已导出/.test(p.text('.toast')), '保存')
    assert.equal(p.suggested, '大模型.对照.pdf')
    const bytes = readFileSync(join(dir, '对照.pdf'))
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    if (process.env.KEEP_PDF) copyFileSync(join(dir, '对照.pdf'), process.env.KEEP_PDF)
  })
  assert.deepEqual(p.errors, [])
  await p.close()
})

test('选中文字翻译', async () => {
  mock.reset()
  const f = join(dir, '选中.md')
  writeFileSync(f, '第一段包含 $a_1$ 公式。\n\n第二段。\n')
  const p = await openPage(page(f))
  await until(() => p.$('.doc p'), '渲染结果')
  const sel = p.window.getSelection()
  sel.selectAllChildren(p.$('.doc p'))
  await p.key('t', { altKey: true })
  await until(() => p.$('.sel-result'), '结果')
  assert.match(p.text('.sel-result'), /tr\d.*\$a_1\$/)
  const body = JSON.parse(mock.calls.at(-1).body).messages[1].content
  assert.match(body, /第一段包含 \$a_1\$ 公式/)
  assert.doesNotMatch(body, /第二段/)
  await p.click('复制')
  assert.match(p.clip.text, /tr\d/)
  await p.close()
})

test('密钥：只在设置里；选择“关闭浏览器后忘掉”时不写入长期存储', async () => {
  const f = join(dir, '选中.md')
  const p = await openPage(page(f))
  await until(() => p.$('.doc p'), '渲染结果')
  const { indexedDB: _ } = globalThis
  const { translate, ...others } = p.storage()
  assert.equal(translate.llm.key, 'llm-key')
  assert.doesNotMatch(JSON.stringify(others), /llm-key|google-key|youdao-secret/)
  await setup(p, '大模型接口', {})
  p.$$('.translate input[role=switch]').find((x) => x.getAttribute('aria-label') === '关闭浏览器后忘掉密钥').click()
  await sleep(400)
  assert.doesNotMatch(JSON.stringify(p.storage()), /llm-key|google-key|youdao-secret/)
  assert.equal(p.$$('.translate input[type=password]')[0].value, 'llm-key')
  await p.click('关闭')
  await p.click('翻译')
  await until(() => p.$$('.translate input[type=password]')[0]?.value === 'llm-key', '本次会话里仍然可用')
  await p.fill('常用服务', 'deepseek')
  assert.equal(p.$$('.translate input[type=password]')[0].value, '', '换服务商时清空密钥')
  await p.close()
})
