/** Typst 版式模板。中文、英文各一套默认值，共用同一批块级组件。 */
import type { Lang } from '../core/language'
import { MATH_PRELUDE, typstString } from '../math/katexToTypst'
import { PAPERS, TEMPLATE_DEFAULTS, type PdfOptions } from './options'

export interface TemplateInput {
  options: PdfOptions
  lang: Lang
  title: string
  author: string
  /** 正文里已经排了标题块，页眉从第二页开始 */
  keywords: string[]
}

export interface Metrics {
  /** 磅 */
  fontSize: number
  textWidth: number
  textHeight: number
  /** 横放页面时的版心宽度 */
  flippedWidth: number
}

const MM = 72 / 25.4

export function metricsOf(options: PdfOptions, lang: Lang): Metrics {
  const p = PAPERS[options.paper]
  const [w, h] = options.landscape ? [p.height, p.width] : [p.width, p.height]
  const m = options.margin
  return {
    fontSize: options.fontSize || TEMPLATE_DEFAULTS[lang].fontSize,
    textWidth: (w - m.left - m.right) * MM,
    textHeight: (h - m.top - m.bottom) * MM,
    flippedWidth: (h - m.left - m.right) * MM,
  }
}

const f = (n: number) => String(Math.round(n * 1000) / 1000)

export function buildTemplate({ options, lang, title, author, keywords }: TemplateInput): string {
  const zh = lang === 'zh'
  const p = PAPERS[options.paper]
  const size = options.fontSize || TEMPLATE_DEFAULTS[lang].fontSize
  const line = options.lineHeight || TEMPLATE_DEFAULTS[lang].lineHeight
  const indent = options.paragraph === 'auto' ? zh : options.paragraph === 'indent'
  const m = options.margin
  const leading = f(line - 1)
  // 段间距：缩进式与行距相同（版面匀称），留白式再加大。
  const spacing = f(indent ? line - 1 : line - 1 + (zh ? 0.55 : 0.5))
  const link = options.coloredLinks ? 'rgb("#1f4e8c")' : 'black'
  const body = zh ? '(serif-latin, "Noto Serif SC", "Noto Sans SC", "Noto Emoji", "New Computer Modern Math")' : '("Libertinus Serif", "Noto Serif SC", "Noto Emoji", "New Computer Modern Math")'
  const bold = zh ? '(serif-latin, "Noto Sans SC", "Noto Serif SC", "Noto Emoji")' : '("Libertinus Serif", "Noto Sans SC", "Noto Serif SC", "Noto Emoji")'
  const italic = zh ? '(serif-latin, "LXGW WenKai GB", "Noto Serif SC", "Noto Emoji")' : '("Libertinus Serif", "LXGW WenKai GB", "Noto Serif SC", "Noto Emoji")'
  const heading = zh ? '("Noto Sans SC", "Noto Serif SC", "Noto Emoji", "New Computer Modern Math")' : '("Libertinus Serif", "Noto Sans SC", "Noto Serif SC", "Noto Emoji", "New Computer Modern Math")'
  const small = zh ? '("Noto Sans SC", "Noto Serif SC", "Noto Emoji")' : '("Libertinus Serif", "Noto Sans SC", "Noto Serif SC", "Noto Emoji")'
  const number = { none: 'none', plain: '[#cur]', total: zh ? '[#cur / #all]' : '[#cur of #all]' }[options.pageNumber]
  const h = zh
    ? [[1.62, 2.0, 1.1], [1.32, 1.7, 0.85], [1.14, 1.35, 0.7], [1.04, 1.15, 0.6], [1, 1.0, 0.55], [1, 1.0, 0.55]]
    : [[1.6, 1.9, 0.95], [1.3, 1.6, 0.75], [1.12, 1.3, 0.6], [1, 1.1, 0.55], [1, 1.0, 0.5], [1, 1.0, 0.5]]

  return `
#let serif-latin = (name: "Source Serif 4", covers: "latin-in-cjk")
#let body-font = ${body}
#let small-font = ${small}
#let mono-font = ((name: "JetBrains Mono", covers: "latin-in-cjk"), "Noto Sans SC", "Noto Serif SC", "Noto Emoji", "New Computer Modern Math")
#let muted = rgb("#5f6368")
#let hair = rgb("#c9ccd1")
#let link-color = ${link}
#let base = ${f(size)}pt
#let doc-title = ${typstString(title)}

#set document(title: doc-title, author: ${author ? typstString(author) : '()'}, keywords: (${keywords.map(typstString).join(', ')}${keywords.length ? ',' : ''}), date: none)
#set page(
  width: ${f(options.landscape ? p.height : p.width)}mm, height: ${f(options.landscape ? p.width : p.height)}mm,
  margin: (top: ${f(m.top)}mm, bottom: ${f(m.bottom)}mm, left: ${f(m.left)}mm, right: ${f(m.right)}mm),
  header-ascent: 35%, footer-descent: 38%,
  header: ${options.header ? `context if counter(page).get().first() > 1 {
    set text(font: small-font, size: 0.8 * base, fill: muted)
    set par(first-line-indent: 0pt)
    box(width: 100%, clip: true, height: 1.2em, doc-title)
    v(-0.62em)
    line(length: 100%, stroke: 0.4pt + hair)
  }` : 'none'},
  footer: ${number === 'none' ? 'none' : `context {
    set align(center)
    set text(font: small-font, size: 0.82 * base, fill: muted, number-width: "tabular")
    let cur = counter(page).display()
    let all = counter(page).final().first()
    ${number}
  }`},
)
// 每行固定占 1em 高，行距不受混排字体影响，正文因此落在均匀的行网格上。
#set text(font: body-font, size: base, lang: "${lang}"${zh ? ', region: "cn"' : ', hyphenate: true'}, top-edge: 0.8em, bottom-edge: -0.2em, cjk-latin-spacing: auto, overhang: true, costs: (orphan: 400%, widow: 400%, runt: 120%))
#set par(justify: ${options.justify}, leading: ${leading}em, spacing: ${spacing}em, first-line-indent: ${indent ? `(amount: ${zh ? 2 : 1.4}em, all: ${zh})` : '0pt'}, linebreaks: "optimized")
#set strong(delta: 0)
#show strong: set text(font: ${bold}, weight: ${zh ? 600 : 700})
#show emph: set text(font: ${italic})
#show link: set text(fill: link-color)
#show math.equation: set text(font: ("New Computer Modern Math", "Noto Serif SC", "Noto Emoji"), top-edge: "cap-height", bottom-edge: "baseline")
#show math.equation.where(block: true): set par(leading: 0.85em)
#show math.equation.where(block: true): set block(spacing: ${f(line - 1 + 0.45)}em)

// 标题
#show heading: set text(font: ${heading}, weight: 700, hyphenate: false)
#show heading: set par(justify: false, leading: 0.45em, first-line-indent: 0pt)
${h.map(([s, a, b], i) => `#show heading.where(level: ${i + 1}): set text(size: ${f(s)} * base)\n#show heading.where(level: ${i + 1}): set block(above: ${f(a * 1)} * base + ${f((line - 1) * 0.5)} * base, below: ${f(b)} * base${zh ? '' : ''})`).join('\n')}
${zh ? '' : '#show heading.where(level: 4): set text(style: "italic")'}

// 列表、表格、代码等块内部不做首行缩进
#let flat(body) = { set par(first-line-indent: 0pt); body }
#show list: flat
#show enum: flat
#show figure: flat
#show table: flat
#show footnote.entry: flat
#show outline: flat
#set list(marker: ([•], [–], [◦]), indent: ${zh ? 0.6 : 0.3}em, body-indent: 0.55em, spacing: ${leading}em)
#set enum(indent: ${zh ? 0.4 : 0.2}em, body-indent: 0.5em, spacing: ${leading}em, numbering: "1.a.i.")
#set footnote.entry(gap: 0.55em, separator: line(length: 26%, stroke: 0.5pt + hair))
#show footnote.entry: set text(size: 0.85 * base)
#show footnote.entry: set par(leading: 0.5em)

#set image(fit: "contain")
#set figure(gap: 0.7em)
#set figure.caption(separator: [])
#show figure.caption: set text(font: small-font, size: 0.88 * base, fill: rgb("#3c4043"))
#show figure.caption: set par(justify: false, leading: 0.5em)
#show figure: set block(above: 1.5em, below: 1.5em)

#set outline(title: none)
#set outline.entry(fill: box(width: 1fr, inset: (left: 0.3em, right: 0.3em), repeat(gap: 0.25em, text(fill: hair)[.])))
#show outline.entry: set block(above: 0.8em)

${MATH_PRELUDE}

#let translated(lang: "en", heading: false, body) = {
  set text(fill: rgb("#2f4d6e"), lang: lang, hyphenate: lang == "en")
  set par(first-line-indent: 0pt)
  if heading { block(width: 100%, above: 0.7em, below: ${f(line - 1 + 0.15)}em, sticky: true, body) } else { block(width: 100%, above: ${f(line - 1 + 0.12)}em, below: ${f(line - 1 + 0.45)}em, body) }
}
#let hang(body) = block(sticky: true, body)
#let rule-line = block(above: 1.6em, below: 1.6em, width: 100%, align(center, line(length: 30%, stroke: 0.6pt + hair)))

#let icode(body) = {
  set text(font: mono-font, size: 0.88em, features: (calt: 0), hyphenate: false)
  highlight(fill: rgb("#f1f3f4"), extent: 0.12em, top-edge: 0.86em, bottom-edge: -0.24em, radius: 2pt, body)
}
#let kbd(body) = box(inset: (x: 0.35em, y: 0.15em), radius: 2.5pt, stroke: 0.5pt + hair, text(font: mono-font, size: 0.8em, body))

// 代码块：短的不拆页，长的允许在行间断开
#let codeblock(lang: none, long: false, scale: 0.84, body) = block(
  width: 100%, breakable: long, above: ${f(line - 1 + 0.55)}em, below: ${f(line - 1 + 0.55)}em,
  fill: rgb("#f7f8f9"), stroke: (left: 2pt + rgb("#d5dae0")), radius: (right: 2pt), inset: (left: 0.9em, right: 0.7em, top: 0.75em, bottom: 0.75em),
  {
    set text(font: mono-font, size: scale * base, features: (calt: 0), hyphenate: false, cjk-latin-spacing: none, costs: (orphan: 200%, widow: 200%))
    set par(justify: false, leading: 0.48em, first-line-indent: 0pt, linebreaks: "simple")
    if lang != none { place(top + right, dy: -0.3em, text(font: small-font, size: 0.72 * base, fill: rgb("#9aa0a6"), lang)) }
    body
  },
)
#let k-keyword(b) = text(fill: rgb("#8a2f8f"), b)
#let k-string(b) = text(fill: rgb("#1d6b3a"), b)
#let k-number(b) = text(fill: rgb("#9a4a00"), b)
#let k-comment(b) = text(fill: rgb("#6e7781"), b)
#let k-title(b) = text(fill: rgb("#1a4f9c"), b)
#let k-type(b) = text(fill: rgb("#0b6e76"), b)
#let k-attr(b) = text(fill: rgb("#7a4d00"), b)
#let k-meta(b) = text(fill: rgb("#5f6368"), b)
#let k-variable(b) = text(fill: rgb("#a03030"), b)
#let k-addition(b) = highlight(fill: rgb("#e2f5e6"), text(fill: rgb("#1d6b3a"), b))
#let k-deletion(b) = highlight(fill: rgb("#fbe6e6"), text(fill: rgb("#a03030"), b))

#let quoteblock(body) = block(width: 100%, above: ${f(line - 1 + 0.45)}em, below: ${f(line - 1 + 0.45)}em, inset: (left: 1.1em, right: 0.6em, y: 0.1em), stroke: (left: 1.6pt + hair), {
  set par(first-line-indent: 0pt, spacing: ${f(line - 1 + 0.25)}em)
  set text(${zh ? 'font: (serif-latin, "LXGW WenKai GB", "Noto Serif SC", "Noto Emoji", "New Computer Modern Math"), ' : ''}fill: rgb("#3c4043"))
  body
})
#let alert(color, title, body) = block(width: 100%, above: ${f(line - 1 + 0.5)}em, below: ${f(line - 1 + 0.5)}em, inset: (left: 1.1em, right: 0.9em, y: 0.7em), fill: color.lighten(94%), stroke: (left: 2pt + color), {
  set par(first-line-indent: 0pt, spacing: ${f(line - 1 + 0.2)}em)
  block(sticky: true, below: 0.55em, text(font: small-font, weight: 700, size: 0.92em, fill: color.darken(10%), title))
  body
})
#let checkbox(done) = box(width: 0.82em, height: 0.82em, baseline: 0.1em, radius: 1.5pt, stroke: 0.6pt + rgb("#80868b"), fill: if done { rgb("#3c6fb4") } else { none }, if done { place(center + horizon, curve(stroke: 1pt + white, curve.move((0pt, 0.12em)), curve.line((0.17em, 0.29em)), curve.line((0.46em, -0.06em)))) }) + h(0.5em)

// 三线表。columns 由宿主按内容估算；head 为 none 时没有表头。
#let mdtable(columns: auto, align: auto, size: 1.0, split: false, whole: false, head: (), ..cells) = {
  set text(size: size * 0.93 * base, hyphenate: ${zh ? 'false' : 'auto'})
  set par(justify: false, leading: 0.48em, first-line-indent: 0pt${zh ? ', linebreaks: "simple"' : ''})
  let n = if type(columns) == array { columns.len() } else { columns }
  std.align(center, block(above: 1.4em, below: 1.5em, breakable: not whole, table(
    columns: columns, align: align,
    inset: (x: 0.6em * size, y: 0.5em * size),
    stroke: (x, y) => (top: if y == 0 { 1pt } else if y == 1 and head.len() > 0 { 0.6pt } else { 0.3pt + hair }),
    ..if head.len() > 0 { (table.header(repeat: true, ..head.map(c => table.cell(breakable: false, text(font: ${zh ? '(serif-latin, "Noto Sans SC", "Noto Serif SC")' : 'body-font'}, weight: 600, c)))),) },
    ..cells.pos().map(c => table.cell(breakable: split, c)),
    table.hline(stroke: 1pt),
  )))
}

// 超宽公式：略宽时等比缩小；单行长公式在运算符处折行；都不行再继续缩小
#let scaled-eq(k, tag, body) = block(width: 100%, spacing: ${f(line - 1 + 0.45)}em, {
  let shown = std.scale(x: k * 100%, y: k * 100%, reflow: true, body)
  if tag == none { std.align(center, shown) } else {
    grid(columns: (1fr, auto), column-gutter: 1em, align: (center + horizon, right + horizon), shown, tag)
  }
})
#let wide-eq(breakable: false, tag: none, whole, body, inline-body) = layout(size => {
  let room = size.width - if tag == none { 0pt } else { measure(tag).width * 2 + 1.5em.to-absolute() }
  let w = measure(body).width
  if w <= room { whole }
  else if w * 0.92 <= room or not breakable { scaled-eq(calc.max(room / w, 0.3), tag, body) }
  else {
    block(width: 100%, spacing: ${f(line - 1 + 0.45)}em, {
      set par(justify: false, leading: 0.75em, first-line-indent: 0pt)
      if tag == none { std.align(center, inline-body) } else {
        grid(columns: (1fr, auto), column-gutter: 1em, align: (center + horizon, right + horizon), inline-body, tag)
      }
    })
  }
})
#let missing(kind, body) = box(inset: (x: 0.5em, y: 0.3em), radius: 2pt, stroke: (paint: rgb("#c5221f"), thickness: 0.5pt, dash: "dashed"), text(size: 0.85em, fill: rgb("#a03030"), kind + body))
`
}
