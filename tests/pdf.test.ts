import { beforeAll, describe, expect, test } from 'vitest'
import { JSDOM } from 'jsdom'
import { parseDocument } from '../src/core/parse'
import { detectLanguage } from '../src/core/language'
import { typeset } from '../src/pdf/typeset'
import { DEFAULT_PDF_OPTIONS, normalizeOptions, type PdfOptions } from '../src/pdf/options'
import { NodeEngine } from './helpers/node-engine'
import corpus from './fixtures/formulas.json'

const engine = new NodeEngine()
beforeAll(() => void (globalThis.DOMParser = new JSDOM('').window.DOMParser as typeof DOMParser))

async function read(pdf: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await getDocument({ data: pdf.slice(), useSystemFonts: false, verbosity: 0 }).promise
  const pages = []
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i)
    const { width, height } = p.getViewport({ scale: 1 })
    const items = (await p.getTextContent()).items.flatMap((x) => ('str' in x ? [x] : []))
    pages.push({ width, height, items, text: items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join('') })
  }
  return { pages, text: pages.map((p) => p.text).join('\n'), outline: await doc.getOutline(), meta: (await doc.getMetadata()).info as Record<string, string> }
}
const make = async (md: string, options: Partial<PdfOptions> = {}, loadImage: (u: string) => Promise<Uint8Array | null> = async () => null) => {
  const r = await typeset(engine, { doc: parseDocument(md), fileName: '文件.md', options, loadImage })
  return { ...r, ...(await read(r.pdf)) }
}
const squash = (s: string) => s.replace(/\s+/g, '')
const filler = (n: number) => Array.from({ length: n }, (_, i) => `第 ${i + 1} 段。排版的目标是让读者忘记排版本身，只留下内容。每一段都应当从容地落在页面上，不多不少，前后呼应。`).join('\n\n')

describe('语言判断', () => {
  test.each([
    ['中文', '这是一篇中文文档，里面有一点 English。', 'zh'],
    ['英文', 'This is an English document with 少量 Chinese inside the text.', 'en'],
    ['代码不参与判断', '说明文字很短。\n\n```js\nconst answer = compute the very long english looking code here\n```', 'zh'],
    ['公式和网址不参与判断', '求解方程 $\\text{some long english words inside math}$，见 https://example.com/a/very/long/english/path', 'zh'],
  ])('%s', (_, md, lang) => expect(detectLanguage(parseDocument(md)).lang).toBe(lang))
})

describe('版式选项', () => {
  test('越界和缺失的值回到合理范围', () => {
    const o = normalizeOptions({ paper: 'x' as never, fontSize: 900, lineHeight: NaN, margin: { top: -5, bottom: 23, left: 26, right: 1e9 } })
    expect(o).toMatchObject({ paper: 'a4', fontSize: 20, lineHeight: 0, margin: { top: 8, right: 60 } })
    expect(normalizeOptions(undefined)).toEqual(DEFAULT_PDF_OPTIONS)
  })
  test('默认 A4，纸张、方向可改', async () => {
    const a4 = (await make('正文')).pages[0]
    expect([Math.round(a4.width), Math.round(a4.height)]).toEqual([595, 842])
    const letter = (await make('正文', { paper: 'letter', landscape: true })).pages[0]
    expect([Math.round(letter.width), Math.round(letter.height)]).toEqual([792, 612])
  })
  test('页边距、字号和行距按设置生效', async () => {
    const r = await make(filler(3), { margin: { top: 40, bottom: 30, left: 50, right: 50 }, fontSize: 14, lineHeight: 2, paragraph: 'spaced', pageNumber: 'none', header: false })
    const items = r.pages[0].items.filter((i) => i.str.trim())
    expect(Math.min(...items.map((i) => i.transform[4]))).toBeCloseTo((50 / 25.4) * 72, 0)
    expect(items[0].height).toBeCloseTo(14, 0)
    const ys = [...new Set(items.map((i) => Math.round(i.transform[5] * 10) / 10))].sort((a, b) => b - a)
    expect(ys[0] - ys[1]).toBeCloseTo(28, 0)
  })
  test('页码与页眉可以关闭', async () => {
    const on = await make('# 文章标题\n\n' + filler(40))
    expect(on.pages[1].text).toContain('文章标题')
    expect(squash(on.pages[1].text)).toContain(`2/${on.pages.length}`)
    const off = await make('# 文章标题\n\n' + filler(40), { header: false, pageNumber: 'none' })
    expect(off.pages[1].text).not.toContain('文章标题')
    expect(squash(off.pages[1].text)).not.toContain(`2/${off.pages.length}`)
  })
})

describe('结构', () => {
  test('元数据标题与一级标题重复时只排一次；书签和目录完整', async () => {
    const r = await make('---\ntitle: 总标题\nauthor: 某人\n---\n\n# 总标题\n\n## 甲\n\n正文\n\n### 甲一\n\n正文\n\n## 乙\n\n正文', { toc: true, header: false })
    expect(r.text.match(/总标题/g)).toHaveLength(1)
    expect(r.meta.Title).toBe('总标题')
    expect(r.meta.Author).toBe('某人')
    expect(r.outline.map((o) => o.title)).toEqual(['总标题'])
    expect(r.outline[0].items.map((o: { title: string }) => o.title)).toEqual(['甲', '乙'])
    expect(squash(r.pages[0].text)).toMatch(/目录甲[.\s]*2甲一[.\s]*2乙[.\s]*2/)
  })
  test('标题不会孤零零留在页尾', async () => {
    for (let n = 14; n < 22; n++) {
      const r = await make(filler(n) + '\n\n## 小节标题\n\n标题后面的正文紧跟着出现。', { header: false, pageNumber: 'none' })
      const p = r.pages.find((x) => x.text.includes('小节标题'))!
      expect(p.text, `${n} 段`).toContain('标题后面的正文')
    }
  })
  test('长表格跨页时重复表头，行不会被拆开', async () => {
    const rows = Array.from({ length: 90 }, (_, i) => `| ${i + 1} | 名称 ${i + 1} | 说明 |`).join('\n')
    const r = await make(`| 编号列 | 名称列 | 说明列 |\n|--:|---|---|\n${rows}`)
    expect(r.pages.length).toBeGreaterThan(2)
    for (const p of r.pages) expect(p.text).toContain('编号列')
  })
  test('列太多、连最长单词都放不下时单独横放一页', async () => {
    const cols = Array.from({ length: 14 }, (_, i) => `measurement${i}`)
    const r = await make(`前文\n\n| ${cols.join(' | ')} |\n|${'---|'.repeat(14)}\n| ${cols.map(() => 'supercalifragil').join(' | ')} |\n\n后文`)
    expect(r.pages.some((p) => p.width > p.height)).toBe(true)
    expect(r.pages.at(-1)!.width).toBeLessThan(r.pages.at(-1)!.height)
    expect(r.text).toContain('后文')
  })
  test('文字全部落在版心内：长代码、长网址、长标识符', async () => {
    const r = await make(`\`\`\`\n${'x'.repeat(400)}\n${'func(argument, '.repeat(30)}\n\`\`\`\n\nhttps://example.com/${'segment/'.repeat(40)}\n\n\`${'very_long_identifier_'.repeat(12)}\`\n\n| 列 | 说明 |\n|---|---|\n| \`${'config.key.'.repeat(9)}\` | 文字 |`)
    for (const p of r.pages) for (const i of p.items) expect(i.transform[4] + i.width, i.str).toBeLessThan(p.width - 60)
    expect(squash(r.text)).toContain('x'.repeat(60))
  })
  test('脚注、任务列表、定义好的链接', async () => {
    const r = await make('正文[^1]，[链接][a]。\n\n- [x] 完成\n- [ ] 待办\n\n[^1]: 脚注内容\n[a]: https://example.com')
    expect(r.text).toContain('脚注内容')
    expect(r.issues).toEqual([])
  })
})

describe('内容安全', () => {
  test('正文里的排版引擎语法只当作文字', async () => {
    const evil = '#import "x.typ" #eval("1") *a* `$x$` \\#set page(width: 1pt) @ref <label> // 注释 /* 块 */ "引号" \\\\ ~ --- $5'
    const r = await make('```\n' + evil + '\n```\n\n' + evil.replaceAll('<label>', '&lt;label&gt;'), { template: 'zh' })
    expect(r.pages).toHaveLength(1)
    expect(squash(r.text)).toContain(squash('#import "x.typ" #eval("1")'))
    expect(squash(r.text)).toContain('@ref<label>//注释/*块*/')
  })
  test('标题、作者、图片说明里的特殊字符', async () => {
    const r = await make('---\ntitle: \'a"b\\c #x [y]\'\nauthor: "]$#"\n---\n\n![说明 "\\]#x](没有.png)')
    expect(r.text).toContain('a"b\\c #x [y]')
    expect(r.issues.map((i) => i.kind)).toEqual(['image'])
  })
  test('损坏的图片只影响自己', async () => {
    const r = await make('前\n\n![坏图](a.png)\n\n后', {}, async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0, 1, 2, 3]))
    expect(r.text).toMatch(/前[\s\S]*后/)
    expect(r.issues.some((i) => i.kind === 'image')).toBe(true)
  })
})

describe('公式', () => {
  test('写错的公式只影响自己，并指出位置', async () => {
    const md = '前 $\\frac{1}{2}$\n\n$$\n\\frac{a}{\n$$\n\n后 $\\nosuch$ 与 $x$'
    const r = await make(md)
    expect(r.issues).toHaveLength(2)
    expect(md.slice(r.issues[0].offset)).toMatch(/^\$\$/)
    expect(r.text).toMatch(/前[\s\S]*公式有误[\s\S]*后/)
  })
  test(`${corpus.length} 条公式逐条排版`, async () => {
    const r = await make(corpus.map((c, i) => `${i}\n\n$$\n${c}\n$$`).join('\n\n'))
    expect(r.issues.map((i) => i.message)).toEqual([])
  }, 60_000)
  test('公式在 PDF 里是文字而不是图片', async () => {
    const r = await make('$$E = mc^2 + \\int_0^\\infty \\alpha\\,dx$$')
    expect(r.text.normalize('NFKC')).toMatch(/E\s*=\s*mc/)
    expect(r.text).toMatch(/∫/)
  })
})
