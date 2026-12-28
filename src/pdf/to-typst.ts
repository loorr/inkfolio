/** mdast → Typst 源码。文字一律写成字符串字面量，文档内容不可能被当成 Typst 代码执行。 */
import type { Code, Definition, FootnoteDefinition, Heading, Nodes, Paragraph, RootContent, Table } from 'mdast'
import { highlight, languageName, tokenLines, type Token } from '../core/highlight'
import { classify, countText, type Lang } from '../core/language'
import { toString } from 'mdast-util-to-string'
import { smartPunctuation } from '../core/typography'
import { ALERTS, ALERTS_EN, alertOf, captionOf, headingText, isTocMarker, Slugger, soleImages } from '../core/outline'
import type { ParsedDoc } from '../core/parse'
import { safeUrl } from '../core/render-html'
import { softBreak } from '../core/softbreak'
import { cssColorToHex } from '../math/css-colors'
import { katexToTypst, typstString } from '../math/katexToTypst'
import { collectMacros, macroPrefix, type MacroDefs } from '../math/macros'
import { foldInlineHtml, htmlToBlocks, type Styled } from './html-to-mdast'
import { measureInline, monoColumns, planColumns } from './measure'
import type { Metrics } from './template'
import { msg } from '../platform/i18n'

export interface ImageAsset {
  path: string
  /** 像素；0 表示未知 */
  width: number
  height: number
}

export interface ConvertInput {
  doc: ParsedDoc
  lang: Lang
  metrics: Metrics
  images: ReadonlyMap<string, ImageAsset | null>
  title: string
  tocDepth: number
  author: string
  date: string
  toc: boolean
  breaks: boolean
  /** 引擎判定无法排版的公式（按出现顺序的编号） */
  badMath: ReadonlySet<number>
  /** 引擎无法解码的图片 */
  badImages: ReadonlySet<string>
  /** Mermaid 源码 → 画好的图；画不出来时是错误说明 */
  diagrams?: ReadonlyMap<string, ImageAsset | string>
}

export interface Issue {
  kind: 'math' | 'image' | 'link' | 'diagram'
  message: string
  /** 全文中的字符位置 */
  offset: number
}

export interface ConvertOutput {
  code: string
  /** 公式片段，供引擎批量预检；下标即公式编号 */
  math: string[]
  imagePaths: string[]
  issues: Issue[]
}

const s = typstString
const HAN_END = /[\u2e80-\u2fff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]$/
const HAN_START = /^[\u2e80-\u2fff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/

class Converter {
  math: string[] = []
  images: string[] = []
  issues: Issue[] = []
  private macros: MacroDefs
  private equation = 0
  private anchors = new Map<string, number>()
  private headings = 0
  /** 正在排要折行的窄列，较短的标识符也要埋断行点 */
  private narrow = false
  /** 当作文章标题排的一级标题：进书签，不进目录 */
  private titleNode: Nodes | null = null
  private notes = new Map<string, number>()
  private base = 0
  private nest = 0
  private depth = 0
  /** 前一个字符，用来判断引号的方向 */
  private before = ''

  constructor(private input: ConvertInput) {
    this.macros = collectMacros(input.doc)
    const slugger = new Slugger()
    let i = 0
    for (const b of input.doc.blocks) if (b.node.type === 'heading') this.anchors.set(slugger.next(headingText(b.node)), i++)
  }

  private issue(kind: Issue['kind'], message: string, node: Nodes) {
    this.issues.push({ kind, message, offset: this.base + (node.position?.start.offset ?? 0) })
  }

  // ---- 行内 ----

  private words(text: string): string {
    // 过长的连续串（网址、标识符）里埋入零宽的断行点，不进入复制出来的文字。
    if (!(this.narrow ? /[^\s\u2e80-\uffef]{9,}/ : /[^\s\u2e80-\uffef]{22,}/).test(text)) return `#${s(text)};`
    return text
      .split(/(?<=[/_.\-=&?:,)\]}])(?=[^\s/])/)
      .map((p) => (p.length > 40 ? p.match(/[\s\S]{1,24}/gu)!.map((q) => `#${s(q)};`).join('#zb;') : `#${s(p)};`))
      .join('#zb;')
  }

  inline(raw: Nodes[]): string {
    const nodes = foldInlineHtml(raw)
    let out = ''
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      this.before = i ? tailChar(nodes[i - 1]) : this.before
      const code = this.inlineNode(n)
      if (n.type === 'inlineMath' || n.type === 'inlineCode') {
        const prev = nodes[i - 1]
        const next = nodes[i + 1]
        if (prev?.type === 'text' && HAN_END.test(prev.value)) out += '#gap;'
        out += code
        if (next?.type === 'text' && HAN_START.test(next.value)) out += '#gap;'
      } else out += code
    }
    return out
  }

  private inlineNode(n: Nodes): string {
    switch (n.type) {
      case 'text': {
        const value = this.input.lang === 'en' ? smartPunctuation(n.value, this.before) : n.value
        const lines = softBreak(value, this.input.breaks)
        return lines.map((l) => (l ? this.words(l) : '')).join('#linebreak();')
      }
      case 'strong':
        return `#strong[${this.inline(n.children)}]`
      case 'emphasis':
        return `#emph[${this.inline(n.children)}]`
      case 'delete':
        return `#strike[${this.inline(n.children)}]`
      case 'inlineCode':
        return `#icode[${this.words(n.value.replace(/\s+/g, ' '))}]`
      case 'break':
        return '#linebreak();'
      case 'link':
        return this.link(n.url, this.inline(n.children))
      case 'linkReference': {
        const d = this.def(n.identifier)
        return d ? this.link(d.url, this.inline(n.children)) : this.inline(n.children)
      }
      case 'image':
        return this.inlineImage(n.url, n.alt ?? '', n)
      case 'imageReference': {
        const d = this.def(n.identifier)
        return d ? this.inlineImage(d.url, n.alt ?? '', n) : this.words(n.alt ?? '')
      }
      case 'inlineMath':
        return n.display ? this.display(n.value, n) : this.inlineMath(n.value, n)
      case 'footnoteReference':
        return this.footnote(n.identifier, n.label ?? n.identifier)
      case 'html':
        return ''
    }
    if ((n as { type: string }).type === 'styled') return this.styled(n as unknown as Styled)
    return 'children' in n ? this.inline((n as { children: Nodes[] }).children) : ''
  }

  private styled(n: Styled): string {
    if (n.kind === 'center' || n.kind === 'right') return `#align(${n.kind})[${this.blocks(n.children as RootContent[])}]`
    const body = `[${this.inline(n.children)}]`
    switch (n.kind) {
      case 'sub': return `#sub${body}`
      case 'sup': return `#super${body}`
      case 'kbd': return `#kbd${body}`
      case 'underline': return `#underline(offset: 0.18em)${body}`
      case 'mark': return `#highlight(fill: rgb("#fff2b3"))${body}`
      case 'small': return `#text(size: 0.85em)${body}`
      case 'color': {
        const hex = cssColorToHex(n.value ?? '')
        return hex ? `#text(fill: rgb("${hex}"))${body}` : body.slice(1, -1)
      }
    }
  }

  private def(id: string): Definition | undefined {
    return this.input.doc.definitions.get(id)
  }

  private link(url: string, body: string): string {
    if (url.startsWith('#')) {
      let id = url.slice(1)
      try {
        id = decodeURIComponent(id)
      } catch { /* 保留原样 */ }
      const i = this.anchors.get(id) ?? this.anchors.get(id.toLowerCase())
      return i === undefined ? body : `#link(<sec-${i}>)[${body}]`
    }
    const href = safeUrl(url)
    // file:// 会暴露本机路径，对别人也打不开。
    if (!href || /^file:/i.test(href)) return body
    return `#link(${s(href)})[${body}]`
  }

  private footnote(id: string, label: string): string {
    const def: FootnoteDefinition | undefined = this.input.doc.footnotes.get(id)
    if (!def) return this.words(`[^${label}]`)
    const seen = this.notes.get(id)
    if (seen !== undefined) return `#footnote(<fn-${seen}>)`
    const no = this.notes.size
    this.notes.set(id, no)
    this.nest++
    const body = this.blocks(def.children)
    this.nest--
    return `#footnote[${body}]<fn-${no}>`
  }

  // ---- 公式 ----

  private convertMath(tex: string, display: boolean, node: Nodes) {
    const index = this.math.length
    this.math.push('')
    if (this.input.badMath.has(index)) return { index, math: null }
    try {
      const math = katexToTypst(tex, { display, prefix: macroPrefix(tex, this.macros), nextNumber: () => ++this.equation })
      this.math[index] = display ? `$ ${math.body} $` : `$${math.body}$`
      return { index, math }
    } catch (e) {
      this.issue('math', e instanceof Error ? e.message.replace(/^KaTeX parse error:\s*/, '') : String(e), node)
      return { index, math: null }
    }
  }

  private badMath(tex: string, display: boolean, index: number, node: Nodes): string {
    if (this.input.badMath.has(index)) this.issue('math', msg('排版引擎无法处理这个公式，已保留源码'), node)
    const label = this.input.lang === 'zh' ? '公式有误 ' : 'Invalid formula '
    const body = `#missing[${`#${s(label)};`}][#icode[${this.words(tex.replace(/\s+/g, ' '))}]]`
    return display ? `#align(center)[${body}]` : body
  }

  private inlineMath(tex: string, node: Nodes): string {
    const { index, math } = this.convertMath(tex, false, node)
    return math ? `/*m${index}*/$${math.body}$` : this.badMath(tex, false, index, node)
  }

  private display(tex: string, node: Nodes): string {
    const { index, math } = this.convertMath(tex, true, node)
    if (!math) return this.badMath(tex, true, index, node)
    const mark = `/*m${index}*/`
    const plain = `$ ${math.body} $`
    const tag = math.tag ? `[$${/^"/.test(math.tag) ? math.tag : `\\(${math.tag}\\)`}$]` : null
    const whole = tag ? `math.equation(block: true, numbering: _ => ${tag}, number-align: right + horizon, ${plain}.body)` : plain
    // 只有看起来可能超宽的才做宽度判断，避免给每个公式都加一次测量。
    if (tex.length < 56 && !/\\begin|\\quad|\\text/.test(tex)) return `${mark}#${tag ? whole : `[${plain}]`};`
    if (math.multiline && tex.split('\\\\').length > 7) return `${mark}#[#show math.equation: set block(breakable: true);${tag ? `#${whole}` : plain}];`
    return `${mark}#wide-eq(breakable: ${math.breakable}, tag: ${tag ?? 'none'}, ${whole}, ${plain}, $display(${math.breakable ? math.body.replace(/(?<!\\)&/g, '') : '""'})$);`
  }

  // ---- 图片 ----

  private asset(url: string): ImageAsset | null {
    const a = this.input.images.get(url)
    if (!a || this.input.badImages.has(a.path)) return null
    if (!this.images.includes(a.path)) this.images.push(a.path)
    return a
  }

  private lost(alt: string, url: string, node: Nodes): string {
    this.issue('image', msg`图片没有载入：${url.length > 80 ? url.slice(0, 77) + '…' : url}`, node)
    const label = this.input.lang === 'zh' ? '图片未载入 ' : 'Missing image '
    return `#missing[#${s(label)};][${this.words(alt || url.split('/').pop() || '')}]`
  }

  private inlineImage(url: string, alt: string, node: Nodes): string {
    const a = this.asset(url)
    if (!a) return this.lost(alt, url, node)
    // 段落里的图片（徽章、图标）按 96 dpi 折算，不超过版心。
    const w = this.imageWidth(a, node)
    return `#box(baseline: 20%, /*i${this.images.indexOf(a.path)}*/image(${s(a.path)}, width: ${w}, alt: ${s(alt)}))`
  }

  private imageWidth(a: ImageAsset, node: Nodes): string {
    const given = String((node.data as { width?: string } | undefined)?.width ?? '')
    const { textWidth, textHeight } = this.input.metrics
    if (/%$/.test(given)) return `${Math.min(100, Math.max(1, parseFloat(given)))}%`
    let w = given ? parseFloat(given) * 0.75 : a.width * 0.75
    if (!w) return '70%'
    w = Math.min(w, textWidth)
    // 过高的图片按版心高度的 70% 收缩，给图注留位置。
    if (a.height && a.width) w = Math.min(w, (textHeight * 0.7 * a.width) / a.height)
    return `${Math.round(w * 100) / 100}pt`
  }

  private figure(nodes: Nodes[]): string {
    const one = (n: Nodes): string => {
      if (n.type === 'link') return this.link(n.url, one(n.children[0]))
      const url = n.type === 'image' ? n.url : n.type === 'imageReference' ? this.def(n.identifier)?.url : undefined
      const alt = 'alt' in n ? (n.alt ?? '') : ''
      const a = url ? this.asset(url) : null
      if (!a) return this.lost(alt, url ?? '', n)
      return `#box(/*i${this.images.indexOf(a.path)}*/image(${s(a.path)}, width: ${this.imageWidth(a, n)}, alt: ${s(alt)}))`
    }
    const only = nodes.length === 1 ? nodes[0] : null
    const target = only?.type === 'link' ? only.children[0] : only
    let caption = ''
    if (target?.type === 'image') caption = captionOf(target)
    else if (target?.type === 'imageReference') caption = captionOf({ alt: target.alt, title: this.def(target.identifier)?.title })
    return `#figure(kind: image, supplement: none, numbering: none${caption ? `, caption: [${this.words(caption)}]` : ''})[${nodes.map(one).join('#h(0.8em);')}]`
  }

  /** Mermaid 图。画不出来时返回空，按代码排出源码，内容不会丢。 */
  private diagram(n: Code): string {
    const a = this.input.diagrams?.get(n.value)
    if (!a || typeof a === 'string') {
      this.issue('diagram', msg`图表没有画出来，保留了源码：${a ?? msg('未知原因')}`, n)
      return ''
    }
    if (this.input.badImages.has(a.path)) {
      this.issue('diagram', msg('图表没有画出来，保留了源码'), n)
      return ''
    }
    if (!this.images.includes(a.path)) this.images.push(a.path)
    const alt = this.input.lang === 'zh' ? '图表' : 'Diagram'
    // 图里的字默认 14 像素。按 0.63 折算约 8.8pt，比正文略小，和图注相称；高度不超过版心的七成。
    const { textWidth, textHeight } = this.input.metrics
    const w = Math.min(a.width * 0.63, textWidth, (textHeight * 0.7 * a.width) / Math.max(1, a.height))
    // 缩到 5pt 以下就提醒一声。
    if ((w / a.width) * 14 < 5) this.issue('diagram', msg('图表很大，缩进页面后字会很小，可以换个方向或拆成几张'), n)
    return `#figure(kind: image, supplement: none, numbering: none)[#box(/*i${this.images.indexOf(a.path)}*/image(${s(a.path)}, width: ${Math.round(w * 100) / 100}pt, alt: ${s(alt)}))]`
  }

  // ---- 块级 ----

  blocks(nodes: RootContent[]): string {
    return nodes
      .map((n, i) => this.block(n, nodes[i + 1]))
      .filter(Boolean)
      .join('\n\n')
  }

  block(n: RootContent, next?: RootContent): string {
    const kind = (n.data as { translation?: string } | undefined)?.translation
    if (!kind) return this.plainBlock(n, next)
    // 双语对照里的译文：颜色区分，按译文的语言断词，段首不缩进。
    const body = this.plainBlock({ ...n, data: undefined } as RootContent)
    const { han, words } = countText(toString(n))
    const { lang } = classify(han, words)
    return body && `#translated(lang: ${s(lang)}, heading: ${kind === 'heading'})[${body}]`
  }

  private plainBlock(n: RootContent, next?: RootContent): string {
    switch (n.type) {
      case 'paragraph': {
        if (isTocMarker(n)) return this.outline()
        const images = soleImages(n)
        if (images) return this.figure(images as Nodes[])
        this.before = ''
        const body = this.inline(n.children)
        if (!body) return ''
        // “如下：”这样的引导句不和后面的列表、代码、图片分在两页；短句后紧跟公式也算。
        const tail = n.children[n.children.length - 1]
        const colon = tail?.type === 'text' && /[：:]\s*$/.test(tail.value)
        const leads = next && ((colon && (['list', 'code', 'table', 'math'].includes(next.type) || soleImages(next))) || (next.type === 'math' && toString(n).length < 90))
        return leads ? `#hang(par[${body}])` : body
      }
      case 'heading': {
        const label = this.depth === 0 ? `<sec-${this.headings++}>` : ''
        return `#heading(level: ${n.depth}, outlined: ${this.depth === 0 && n !== this.titleNode}, bookmarked: ${this.depth === 0})[${this.inline(n.children)}]${label}`
      }
      case 'thematicBreak':
        return '#rule-line'
      case 'blockquote': {
        const alert = alertOf(n)
        const body = this.nested(1.7, () => this.blocks((alert ? alert.children : n.children) as RootContent[]))
        if (!alert) return `#quoteblock[${body}]`
        const color = { NOTE: '#1a66c2', TIP: '#1a7f45', IMPORTANT: '#7a4bc2', WARNING: '#a86200', CAUTION: '#c0332b' }[alert.kind]
        const name = (this.input.lang === 'zh' ? ALERTS : ALERTS_EN)[alert.kind]
        return `#alert(rgb("${color}"), ${s(name)})[${body}]`
      }
      case 'list': {
        const task = n.children.some((c) => typeof c.checked === 'boolean')
        const loose = n.spread || n.children.some((c) => c.spread)
        const items = n.children.map((item) => {
          const body = this.nested(1.6, () => this.blocks(item.children as RootContent[]))
          const box = typeof item.checked === 'boolean' ? `#checkbox(${item.checked});` : ''
          return `[${box}${body}]`
        })
        const extra = task && !n.ordered ? ', marker: none, body-indent: 0pt' : ''
        const start = n.ordered && n.start != null && n.start !== 1 ? `, start: ${n.start}` : ''
        return `#${n.ordered ? 'enum' : 'list'}(tight: ${!loose}${extra}${start}, ${items.join(', ')})`
      }
      case 'code':
        return (languageName(n.lang) === 'mermaid' && this.diagram(n)) || this.code(n.value, languageName(n.lang))
      case 'math':
        return this.display(n.value, n)
      case 'table':
        return this.table(n)
      case 'html': {
        this.depth++
        const out = this.blocks(htmlToBlocks(n.value))
        this.depth--
        return out
      }
      case 'definition':
      case 'footnoteDefinition':
      case 'yaml':
        return ''
    }
    return this.inline([n as Nodes])
  }

  private nested(em: number, run: () => string): string {
    this.nest += em
    this.depth++
    const out = run()
    this.nest -= em
    this.depth--
    return out
  }

  private get room(): number {
    return this.input.metrics.textWidth - this.nest * this.input.metrics.fontSize
  }

  private code(value: string, lang: string): string {
    const base = this.input.metrics.fontSize
    const lines = tokenLines(highlight(value.replace(/\t/g, '    '), lang))
    const longest = Math.max(1, ...value.split('\n').map(monoColumns))
    const columns = (scale: number) => Math.floor((this.room - 1.65 * base) / (0.6 * scale * base))
    // 只差一点就能放下时缩小字号，否则折行。
    const scale = longest <= columns(0.84) ? 0.84 : longest <= columns(0.74) ? Math.max(0.74, ((this.room - 1.65 * base) / (0.6 * base * longest)) * 0.995) : 0.8
    const limit = columns(scale)
    const out = lines.map((l) => {
      const parts = wrapLine(l, limit)
      // 折下来的部分比原行多缩进两格，和真正的换行区分开。
      const lead = parts.length > 1 ? hangOf(l, limit) : 0
      return parts.map(tokens).join(`#linebreak();#h(${Math.round(lead * 60) / 100}em);`)
    })
    const body = out.map((l) => l || '#"";').join('#linebreak();')
    const label = lang && lines.length > 1 ? s(lang) : 'none'
    return `#codeblock(lang: ${label}, long: ${lines.length > 14}, scale: ${Math.round(scale * 1000) / 1000})[${body}]`
  }

  private table(n: Table): string {
    const headless = !!(n.data as { headless?: boolean } | undefined)?.headless
    const rows = n.children
    const count = Math.max(1, ...rows.map((r) => r.children.length))
    const widths = rows.map((r) => r.children.map((c) => measureInline(foldInlineHtml(c.children as Nodes[]))))
    const { fontSize, flippedWidth } = this.input.metrics
    const plan = planColumns(widths, this.room, this.depth === 0 ? flippedWidth : 0, fontSize)
    this.narrow = !!plan.widths
    const cell = (r: Table['children'][number]) => Array.from({ length: count }, (_, i) => `[${r.children[i] ? this.inline(r.children[i].children) : ''}]`).join(', ')
    const head = headless ? '' : cell(rows[0])
    const body = (headless ? rows : rows.slice(1)).map(cell)
    this.narrow = false
    // 单行内容极多时允许在行内断页，否则整行挪到下一页。
    const tall = plan.widths && widths.some((r) => r.some((c, i) => (c.max * fontSize * 0.93 * plan.scale) / (plan.widths![i] - fontSize) > 22))
    // 小表整体放在一页；估算高度超过半页的才允许拆开。
    const em = fontSize * 0.93 * plan.scale
    const height = widths.reduce((h, r) => h + Math.max(1, ...r.map((c, i) => (plan.widths ? Math.ceil(c.max / Math.max(1, plan.widths[i] / em - 1.2)) : 1))) * 1.5 + 1, 0) * em
    const whole = height < this.input.metrics.textHeight * 0.5
    const align = Array.from({ length: count }, (_, i) => `${n.align?.[i] ?? 'left'} + horizon`)
    const cols = plan.widths ? `(${plan.widths.map((w) => `${Math.round(w * 100) / 100}pt`).join(', ')},)` : `(${Array(count).fill('auto').join(', ')},)`
    const code = `#mdtable(columns: ${cols}, align: (${align.join(', ')},), size: ${plan.scale}, split: ${!!tall}, whole: ${whole}${head ? `, head: (${head},)` : ''}${body.length ? ',\n' + body.join(',\n') : ''})`
    return plan.landscape ? `#page(flipped: true)[${code}]` : code
  }

  private outline(): string {
    const levels = this.input.doc.blocks.flatMap((b) => (b.node !== this.titleNode && b.node.type === 'heading' ? [b.node.depth] : []))
    if (!levels.length) return ''
    // 正文里最高的标题级别，目录从它开始缩进和计层。
    const top = Math.min(...levels)
    const label = this.input.lang === 'zh' ? '目录' : 'Contents'
    return `#block(above: 1.6em, below: 1em, text(font: small-font, weight: 700, size: 1.2 * base, ${s(label)}))\n#[#show footnote: none\n#show outline.entry.where(level: ${top}): set text(${this.input.lang === 'zh' ? 'font: small-font, weight: 700, size: 0.96em' : 'weight: 600'})\n#show outline.entry.where(level: ${top}): set block(above: 1.1em)\n#outline(depth: ${Math.min(6, top - 1 + this.input.tocDepth)}, indent: n => calc.max(0, n - ${top - 1}) * 1.4em)]`
  }

  run(): string {
    const { doc, title, author, date, toc } = this.input
    const parts: string[] = []
    const first = doc.blocks.find((b) => !['definition', 'footnoteDefinition', 'html'].includes(b.node.type))
    const h1 = doc.blocks.filter((b) => b.node.type === 'heading' && b.node.depth === 1)
    const meta = [author, date].filter(Boolean)
    // 全文唯一、且位于开头的一级标题当作文章标题排；与元数据里的标题重复时只排一次。
    const lead = h1.length === 1 && h1[0] === first && (!doc.frontmatter.title || headingText(h1[0].node as Heading) === doc.frontmatter.title.trim()) ? h1[0] : null
    const titleBlock = (body: string) =>
      `#block(width: 100%, above: 0pt, below: 1.9 * base, sticky: true)[#set align(center)\n#show heading: set block(above: 0.6 * base, below: 0pt)\n#show heading: set text(size: 1.9 * base)\n${body}${meta.length ? `\n#block(above: 1.15 * base, text(size: 0.95 * base, fill: muted)[${meta.map((m) => `#${s(m)};`).join('#h(1.6em);')}])` : ''}]`
    const done = new Set<unknown>()
    if (doc.frontmatter.title && !lead) parts.push(titleBlock(`#heading(level: 1, outlined: false, bookmarked: false)[#${s(title)};]`))
    else if (lead) {
      this.titleNode = lead.node
      this.base = lead.baseOffset
      // 对照版：标题的译文排在标题下面。
      const sub = doc.blocks[doc.blocks.indexOf(lead) + 1]
      const twin = (sub?.node.data as { translation?: string } | undefined)?.translation === 'heading' ? sub : null
      parts.push(titleBlock(this.plainBlock(lead.node) + (twin ? `\n#block(above: 0.9 * base, text(size: 1.2 * base, font: small-font, fill: rgb("#2f4d6e"))[${this.inline((twin.node as Paragraph).children)}])` : '')))
      done.add(lead)
      if (twin) done.add(twin)
    }
    if (toc) {
      const outline = this.outline()
      if (outline) parts.push(outline + '\n#pagebreak(weak: true)')
    }
    doc.blocks.forEach((b, i) => {
      if (done.has(b)) return
      this.base = b.baseOffset
      const code = this.block(b.node, doc.blocks[i + 1]?.node)
      if (code) parts.push(code)
    })
    return parts.join('\n\n')
  }
}

const tokens = (list: Token[]) => list.map((t) => (t.kind ? `#k-${t.kind}(${s(t.text)});` : `#${s(t.text)};`)).join('')

/** 续行的缩进列数：原行缩进再加两格，最多占三分之一行宽。 */
const hangOf = (line: Token[], limit: number) => Math.min(/^ */.exec(line.map((t) => t.text).join(''))![0].length + 2, Math.floor(limit / 3))

const tailChar = (n: Nodes): string => {
  const t = n.type === 'inlineMath' || n.type === 'inlineCode' ? 'x' : n.type === 'break' ? ' ' : (toString(n) ?? '')
  return t[t.length - 1] ?? ''
}

/** 把一行代码按列数折开；优先断在空格或标点后。 */
export function wrapLine(line: Token[], limit: number): Token[][] {
  const total = line.reduce((w, t) => w + monoColumns(t.text), 0)
  if (total <= limit || limit < 10) return [line]
  const chars: { ch: string; kind: Token['kind'] }[] = []
  for (const t of line) for (const ch of t.text) chars.push({ ch, kind: t.kind })
  const hang = hangOf(line, limit)
  const out: Token[][] = []
  let from = 0
  while (from < chars.length) {
    const room = out.length ? limit - hang : limit
    let w = 0
    let to = from
    while (to < chars.length && w + monoColumns(chars[to].ch) <= room) w += monoColumns(chars[to++].ch)
    if (to < chars.length) {
      for (let k = to; k > from + (to - from) * 0.55; k--)
        if (/[\s,;(){}[\]|&=+/.\-，。；、]/.test(chars[k - 1].ch)) {
          to = k
          break
        }
    }
    if (to === from) to++
    const part: Token[] = []
    for (const c of chars.slice(from, to)) {
      const last = part[part.length - 1]
      if (last && last.kind === c.kind) last.text += c.ch
      else part.push({ text: c.ch, kind: c.kind })
    }
    out.push(part)
    from = to
  }
  return out
}

export function toTypst(input: ConvertInput): ConvertOutput {
  const c = new Converter(input)
  const code = c.run()
  return { code, math: c.math, imagePaths: c.images, issues: c.issues }
}

/** 导出前需要取回的图片地址。 */
/** 文档里的 Mermaid 源码，去掉重复的。 */
export function collectDiagrams(doc: ParsedDoc): string[] {
  const out = new Set<string>()
  const walk = (n: Nodes) => {
    if (n.type === 'code') {
      if (languageName(n.lang) === 'mermaid') out.add(n.value)
    } else if ('children' in n) for (const c of n.children) walk(c as Nodes)
  }
  for (const b of doc.blocks) walk(b.node as Nodes)
  return [...out]
}

export function collectImages(doc: ParsedDoc): string[] {
  const urls = new Set<string>()
  const walk = (nodes: Nodes[]) => {
    for (const n of nodes) {
      if (n.type === 'image') urls.add(n.url)
      else if (n.type === 'imageReference') {
        const d = doc.definitions.get(n.identifier)
        if (d) urls.add(d.url)
      } else if (n.type === 'html') {
        for (const m of n.value.matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) urls.add((m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, '&'))
      } else if ('children' in n) walk(n.children as Nodes[])
    }
  }
  walk(doc.blocks.map((b) => b.node as Nodes))
  return [...urls]
}
