/**
 * 文档自带的 HTML → mdast，PDF 排版只认这一种树。
 * 只映射有明确排版含义的标签；脚本、样式、表单一律忽略。
 */
import type { Nodes, PhrasingContent, RootContent } from 'mdast'

export type StyleKind = 'sub' | 'sup' | 'kbd' | 'underline' | 'mark' | 'small' | 'color' | 'center' | 'right'

/** 标准 mdast 没有的行内样式。 */
export interface Styled {
  type: 'styled'
  kind: StyleKind
  value?: string
  children: Nodes[]
  position?: undefined
}

const DROP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'BUTTON', 'SELECT', 'TEXTAREA', 'NOSCRIPT', 'HEAD', 'TITLE', 'META', 'LINK', 'VIDEO', 'AUDIO', 'CANVAS', 'MATH', 'svg'])
const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY', 'CENTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'TABLE', 'PRE', 'BLOCKQUOTE', 'HR'])

const styled = (kind: StyleKind, children: Nodes[], value?: string) => ({ type: 'styled', kind, children, value }) as unknown as Nodes

function colorOf(el: Element): string | null {
  const m = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(el.getAttribute('style') ?? '')
  return m ? m[1].trim() : el.getAttribute('color')
}

function alignOf(el: Element): 'center' | 'right' | null {
  const a = (el.getAttribute('align') ?? /text-align\s*:\s*(\w+)/i.exec(el.getAttribute('style') ?? '')?.[1] ?? '').toLowerCase()
  if (el.tagName === 'CENTER') return 'center'
  return a === 'center' || a === 'right' ? a : null
}

function inline(node: ChildNode): Nodes[] {
  if (node.nodeType === 3) {
    const value = (node.nodeValue ?? '').replace(/\s+/g, ' ')
    return value ? [{ type: 'text', value }] : []
  }
  if (node.nodeType !== 1) return []
  const el = node as Element
  if (DROP.has(el.tagName)) return []
  return wrapInline(el, inlines(el))
}

const inlines = (el: Element): Nodes[] => [...el.childNodes].flatMap(inline)

/** 行内标签的含义；认不出的标签只保留内容。 */
export function wrapInline(el: Element, children: Nodes[]): Nodes[] {
  const kids = children as PhrasingContent[]
  switch (el.tagName) {
    case 'BR': return [{ type: 'break' }]
    case 'IMG': {
      const src = el.getAttribute('src')
      if (!src) return []
      const width = el.getAttribute('width') ?? /width\s*:\s*([\d.]+(?:px|%)?)/i.exec(el.getAttribute('style') ?? '')?.[1]
      return [{ type: 'image', url: src, alt: el.getAttribute('alt'), title: el.getAttribute('title'), data: width ? { width } : undefined } as Nodes]
    }
    case 'STRONG': case 'B': return [{ type: 'strong', children: kids }]
    case 'EM': case 'I': case 'CITE': case 'DFN': case 'VAR': return [{ type: 'emphasis', children: kids }]
    case 'DEL': case 'S': case 'STRIKE': return [{ type: 'delete', children: kids }]
    case 'CODE': case 'TT': case 'SAMP': return [{ type: 'inlineCode', value: el.textContent ?? '' }]
    case 'A': {
      const href = el.getAttribute('href')
      return href ? [{ type: 'link', url: href, children: kids } as Nodes] : children
    }
    case 'SUB': return [styled('sub', children)]
    case 'SUP': return [styled('sup', children)]
    case 'KBD': return [styled('kbd', children)]
    case 'U': case 'INS': return [styled('underline', children)]
    case 'MARK': return [styled('mark', children)]
    case 'SMALL': return [styled('small', children)]
    case 'Q': return [{ type: 'text', value: '“' }, ...children, { type: 'text', value: '”' }]
    case 'SPAN': case 'FONT': {
      const color = colorOf(el)
      return color ? [styled('color', children, color)] : children
    }
    default: return children
  }
}

function flow(nodes: Iterable<ChildNode>): RootContent[] {
  const out: RootContent[] = []
  let run: Nodes[] = []
  const flush = () => {
    if (run.some((n) => n.type !== 'text' || n.value.trim())) out.push({ type: 'paragraph', children: run as PhrasingContent[] })
    run = []
  }
  for (const node of nodes) {
    if (node.nodeType === 1 && BLOCK.has((node as Element).tagName)) {
      flush()
      out.push(...block(node as Element))
    } else if (node.nodeType === 1 && (node as Element).querySelector('p,div,table,ul,ol,pre,blockquote,h1,h2,h3,h4')) {
      flush()
      out.push(...flow(node.childNodes))
    } else run.push(...inline(node))
  }
  flush()
  return out
}

function block(el: Element): RootContent[] {
  const aligned = (blocks: RootContent[]): RootContent[] => {
    const a = alignOf(el)
    return a && blocks.length ? [styled(a, blocks as Nodes[]) as RootContent] : blocks
  }
  const h = /^H([1-6])$/.exec(el.tagName)
  if (h) return [{ type: 'heading', depth: +h[1] as 1, children: inlines(el) as PhrasingContent[] }]
  switch (el.tagName) {
    case 'HR': return [{ type: 'thematicBreak' }]
    case 'PRE': {
      const code = el.querySelector('code')
      const lang = /language-([\w+-]+)/.exec(code?.className ?? '')?.[1]
      return [{ type: 'code', lang, value: (el.textContent ?? '').replace(/^\n|\n$/g, '') }]
    }
    case 'BLOCKQUOTE': return [{ type: 'blockquote', children: flow(el.childNodes) as never }]
    case 'UL': case 'OL': {
      const items = [...el.children].filter((c) => c.tagName === 'LI')
      return [{
        type: 'list', ordered: el.tagName === 'OL', start: el.tagName === 'OL' ? +(el.getAttribute('start') ?? 1) : null, spread: false,
        children: items.map((li) => ({ type: 'listItem', spread: false, children: flow(li.childNodes) as never })),
      }]
    }
    case 'TABLE': {
      const rows = [...el.querySelectorAll('tr')]
      if (!rows.length) return []
      const cells = rows.map((tr) => [...tr.children].filter((c) => /^T[HD]$/.test(c.tagName)))
      const width = Math.max(...cells.map((r) => r.length))
      const hasHead = !!el.querySelector('th')
      return [{
        type: 'table', align: [], data: { headless: !hasHead } as never,
        children: cells.map((r) => ({
          type: 'tableRow',
          children: Array.from({ length: width }, (_, i) => ({ type: 'tableCell' as const, children: (r[i] ? inlines(r[i]) : []) as PhrasingContent[] })),
        })),
      }]
    }
    case 'SUMMARY': case 'DT': return [{ type: 'paragraph', children: [{ type: 'strong', children: inlines(el) as PhrasingContent[] }] }]
    default: return aligned(flow(el.childNodes))
  }
}

export function htmlToBlocks(html: string): RootContent[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return flow(doc.body.childNodes)
}

const VOID = /^(br|img|hr|wbr|input)$/i

/**
 * 段落里的行内 HTML 在 mdast 里是散开的开始/结束标签，这里配对还原成一棵树。
 * 配不上对的标签直接忽略。
 */
export function foldInlineHtml(nodes: Nodes[]): Nodes[] {
  if (!nodes.some((n) => n.type === 'html')) return nodes
  const out: Nodes[] = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.type !== 'html') {
      out.push(n)
      continue
    }
    const open = /^<([a-z][\w-]*)\b[^>]*?(\/?)>$/i.exec(n.value.trim())
    if (!open) continue
    const name = open[1].toLowerCase()
    const doc = new DOMParser().parseFromString(n.value, 'text/html')
    const el = doc.body.firstElementChild
    if (VOID.test(name) || open[2]) {
      if (el) out.push(...wrapInline(el, []))
      continue
    }
    let depth = 1
    let j = i + 1
    for (; j < nodes.length; j++) {
      const m = nodes[j]
      if (m.type !== 'html') continue
      const v = m.value.trim().toLowerCase()
      if (v.startsWith(`</${name}`)) depth--
      else if (new RegExp(`^<${name}[\\s>]`).test(v)) depth++
      if (!depth) break
    }
    if (j >= nodes.length) continue
    const inner = nodes.slice(i + 1, j)
    if (el && !DROP.has(el.tagName)) {
      if (el.tagName === 'CODE') el.textContent = inner.map((k) => ('value' in k ? k.value : '')).join('')
      out.push(...wrapInline(el, foldInlineHtml(inner)))
    }
    i = j
  }
  return out
}
