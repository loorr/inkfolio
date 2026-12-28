/**
 * 自检页：在用户自己的 Chrome 里逐项跑一遍真实功能，并给出可以复制的报告。
 * 每一项都调用正式代码，不做模拟。
 */
import 'katex/dist/katex.min.css'
import '../app/app.css'
import '../app/doc.css'
import { parseDocument } from '../core/parse'
import { WorkerEngine } from '../pdf/client'
import { PdfPreview } from '../pdf/preview'
import { typeset } from '../pdf/typeset'
import { BROWSER } from '../platform/browser'
import { drafts } from '../platform/db'
import { fileAccessAllowed } from '../platform/files'
import { Preview } from '../preview/view'
import { builtinStatus } from '../translate/builtin'
import sample from './sample.md?raw'
import { LOCALE, msg } from '../platform/i18n'

const out = document.getElementById('out')!
document.body.style.overflow = 'auto'
out.className = 'home'
out.innerHTML = `<div class="home-inner" style="padding-top:48px;max-width:820px"><h1>${msg('自检')}</h1><p class="lead">${msg`在这台电脑的 ${BROWSER.name} 里逐项运行真实功能，结果可以复制给开发者。`}</p><ul id="list" style="list-style:none;padding:0"></ul><p><button id="copy" class="primary" disabled>${msg('复制报告')}</button> <a class="link" href="app.html" style="margin-left:14px">${msg('回到主页')}</a></p><h2 style="font-size:15px">${msg('阅读页样张')}</h2><div id="read" class="pane-preview font-serif" style="height:420px;overflow:auto;border:1px solid var(--line);border-radius:8px;--page-w:700px;--doc-size:16px;--doc-line:1.8;--doc-zoom:1"></div><h2 style="font-size:15px">${msg('PDF 样张')}</h2><div id="pdf" class="pdf-pages" style="height:640px;background:var(--surface);border-radius:8px"></div></div>`
document.documentElement.lang = LOCALE
document.title = msg('Quokkadown 自检')
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

const list = document.getElementById('list')!
const lines: string[] = [`Quokkadown ${chrome.runtime.getManifest().version}`, navigator.userAgent]

async function check(name: string, run: () => Promise<string>, optional = false) {
  const li = document.createElement('li')
  li.style.cssText = 'padding:7px 0;border-bottom:1px solid var(--line);display:flex;gap:12px'
  li.innerHTML = `<b style="width:1.4em">…</b><span style="flex:1"></span><small style="color:var(--ink-3)"></small>`
  li.querySelector('span')!.textContent = name
  list.append(li)
  const t = performance.now()
  let mark = '✓'
  let note: string
  try {
    note = await run()
  } catch (e) {
    mark = optional ? '–' : '✗'
    note = (e as Error).message || String(e)
  }
  const ms = Math.round(performance.now() - t)
  li.querySelector('b')!.textContent = mark
  if (mark === '✗') li.style.color = 'var(--danger)'
  li.querySelector('small')!.textContent = `${note} · ${ms} ms`
  lines.push(msg`${mark} ${name}：${note}（${ms} ms）`)
}

const doc = parseDocument(sample)
let pdf: Uint8Array | null = null

await check(BROWSER.fileSwitch, async () => {
  if (await fileAccessAllowed()) return msg('已打开')
  throw new Error(msg('没有打开，双击 .md 文件时不会自动渲染'))
}, true)
await check(msg('解析 Markdown 与公式'), async () => {
  const math = JSON.stringify(doc.blocks.map((b) => b.node)).match(/"type":"(inlineMath|math)"/g)?.length ?? 0
  if (doc.blocks.length < 10 || math < 4) throw new Error(msg`块 ${doc.blocks.length}，公式 ${math}`)
  return msg`${doc.blocks.length} 个块，${math} 个公式`
})
await check(msg('渲染阅读页'), async () => {
  const p = new Preview(document.getElementById('read')!, {
    resolveImage: async (url) => ({ url }), openLink: () => {}, toggleTask: () => {}, jumpToSource: () => {}, allowImages: () => {},
  })
  p.update(doc)
  p.flush()
  const n = p.root.querySelectorAll('.katex').length
  if (!n) throw new Error(msg('公式没有渲染'))
  p.scrollToLine(20)
  await new Promise((r) => requestAnimationFrame(r))
  const line = p.topLine()
  p.scrollToLine(0)
  return msg`${n} 个公式；定位误差 ${Math.abs(line - 20).toFixed(1)} 行`
})
await check(msg('Mermaid 图表'), async () => {
  const view = document.querySelector('#read .diagram-view')
  for (let i = 0; i < 100 && !view?.querySelector('svg'); i++) await new Promise((r) => setTimeout(r, 50))
  const svg = view?.querySelector('svg')
  if (!svg) throw new Error(msg('图表没有画出来'))
  await document.fonts.load('14px "Noto Sans SC"', '图')
  // 字宽表和实际字体对不上时，文字会超出方框。
  let wide = 0
  for (const g of svg.querySelectorAll('g.node')) {
    const [box, text] = [g.querySelector('rect, path, circle'), g.querySelector('text')]
    if (box && text && text.getBoundingClientRect().width > box.getBoundingClientRect().width) wide++
  }
  if (wide) throw new Error(msg`${wide} 处文字超出方框`)
  return msg`${svg.querySelectorAll('g.node').length} 个节点，文字都在方框里`
})
await check(msg('公式和代码字体'), async () => {
  await document.fonts.ready
  await Promise.all(['16px KaTeX_Main', '16px "JetBrains Mono"', '16px "Source Serif 4"'].map((f) => document.fonts.load(f)))
  const bad = ['KaTeX_Main', 'JetBrains Mono', 'Source Serif 4'].filter((f) => !document.fonts.check(`16px "${f}"`))
  if (bad.length) throw new Error(msg`没有载入：${bad.join(msg('、'))}`)
  return msg('已载入')
})
await check(msg('本机存储（草稿）'), async () => {
  const id = 'selftest'
  await drafts.set(id, { id, name: 'x', text: '草稿', base: '', time: Date.now() })
  const ok = (await drafts.get(id))?.text === '草稿'
  await drafts.remove(id)
  if (!ok || (await drafts.get(id))) throw new Error(msg('读写不一致'))
  return msg('可读写')
})
await check(msg('保存文件的接口'), async () => {
  if (!('showSaveFilePicker' in window) || !('showDirectoryPicker' in window)) throw new Error(msg('这个浏览器不支持直接改写文件，只能下载副本'))
  return msg('可用')
}, true)
await check(msg('合并标签（页面之间传递文件）'), async () => {
  const [a, b] = [new BroadcastChannel('selftest'), new BroadcastChannel('selftest')]
  const got = await new Promise<boolean>((resolve) => {
    b.onmessage = () => resolve(true)
    a.postMessage(1)
    setTimeout(() => resolve(false), 1000)
  })
  a.close()
  b.close()
  if (!got) throw new Error(msg('页面之间收不到消息，双击的文件会各占一个标签页'))
  return msg('可用')
}, true)
await check(msg`${BROWSER.name} 自带的翻译`, async () => {
  const [zh, en] = [await builtinStatus('zh'), await builtinStatus('en')]
  const text = { missing: msg`这个版本的 ${BROWSER.name} 没有`, unavailable: msg('这台电脑用不了'), downloadable: msg('可用，第一次翻译时下载语言包'), downloading: msg('正在下载语言包'), available: msg('已就绪') }
  if ([zh, en].some((s) => s === 'missing' || s === 'unavailable')) throw new Error(msg`英译中：${text[zh]}；中译英：${text[en]}`)
  return msg`英译中：${text[zh]}；中译英：${text[en]}`
}, true)
await check(msg('排版引擎生成 PDF'), async () => {
  const engine = new WorkerEngine()
  const r = await typeset(engine, { doc, fileName: 'selftest.md', options: { toc: true }, loadImage: async () => null })
  engine.reset()
  pdf = r.pdf
  if (new TextDecoder('latin1').decode(r.pdf.subarray(0, 5)) !== '%PDF-') throw new Error(msg('输出不是 PDF'))
  return msg`${r.pages} 页，${Math.round(r.pdf.length / 1024)} KB`
})
await check(msg('分页预览'), async () => {
  if (!pdf) throw new Error(msg('没有可以预览的 PDF'))
  const view = new PdfPreview(document.getElementById('pdf')!, () => {})
  await view.show(pdf.slice())
  for (let i = 0; i < 50 && !document.querySelector('#pdf canvas'); i++) await new Promise((r) => setTimeout(r, 100))
  const canvas = document.querySelector<HTMLCanvasElement>('#pdf canvas')
  if (!canvas) throw new Error(msg('页面没有画出来'))
  const px = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, Math.min(canvas.height, 600)).data
  let dark = 0
  for (let i = 0; i < px.length; i += 4) if (px[i] < 100) dark++
  if (dark < 200) throw new Error(msg('画面是空白的'))
  return msg`${canvas.width} × ${canvas.height} 像素`
})

document.title = lines.some((l) => l.startsWith('✗')) ? msg('Quokkadown 自检：有问题') : msg('Quokkadown 自检：通过')
const copy = document.getElementById('copy') as HTMLButtonElement
copy.disabled = false
copy.onclick = () => void navigator.clipboard.writeText(lines.join('\n')).then(() => (copy.textContent = msg('已复制')))
