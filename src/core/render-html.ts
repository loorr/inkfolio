/** mdast 块 → HTML 字符串。这里生成的内容全部转义；文档自带的 HTML 由 sanitize 统一清洗。 */
import type { AlignType, Definition, Nodes, RootContent, Table } from 'mdast'
import { highlight, languageName } from './highlight'
import { ALERTS, ALERTS_EN, alertOf, captionOf, isTocMarker, soleImages } from './outline'
import { macroPrefix, type MacroDefs } from '../math/macros'
import { softBreak } from './softbreak'
import { renderMath } from '../math/katex'
import { LANG, msg } from '../platform/i18n'

export interface RenderContext {
  definitions: ReadonlyMap<string, Definition>
  /** 脚注标识 → 编号，按首次引用的顺序。 */
  footnotes: ReadonlyMap<string, number>
  macros: MacroDefs
  /** 单个换行也当作换行 */
  breaks?: boolean
}

export interface RenderedBlock {
  html: string
  /** 公式的 HTML 在清洗之后再放回去：KaTeX 的输出可信，且清洗会很慢。 */
  math: string[]
  /** 含有文档自带的 HTML。 */
  raw: boolean
  errors: number
}

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** 只放行无害的协议；相对地址原样保留，由阅读页按文档位置解析。 */
export function safeUrl(url: string, image = false): string {
  // eslint-disable-next-line no-control-regex
  const probe = url.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029]/g, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(probe)?.[1].toLowerCase()
  if (!scheme) return url
  if (/^[a-z]$/.test(scheme)) return 'file:///' + url.replace(/\\/g, '/') // Windows 盘符 C:\…
  const ok = image ? ['http', 'https', 'file', 'data', 'blob'] : ['http', 'https', 'mailto', 'tel', 'file']
  if (!ok.includes(scheme)) return ''
  if (scheme === 'data' && !/^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i.test(probe)) return ''
  return url
}

class Renderer {
  math: string[] = []
  raw = false
  errors = 0
  constructor(private ctx: RenderContext) {}

  private formula(tex: string, display: boolean, node: Nodes): string {
    const { html, error } = renderMath(tex, display, macroPrefix(tex, this.ctx.macros))
    if (error) this.errors++
    this.math.push(html)
    const at = node.position?.start.offset ?? 0
    const tag = display ? 'div' : 'span'
    // 出现在段落里的独立公式只能用 span，否则 <p> 会被浏览器拆开。
    const el = display && node.type === 'inlineMath' ? 'span' : tag
    return `<${el} class="math${display ? ' math-display' : ''}" data-math="${this.math.length - 1}" data-offset="${at}"></${el}>`
  }

  list(nodes: Nodes[]): string {
    return nodes.map((n) => this.node(n)).join('')
  }

  private link(url: string, title: string | null | undefined, body: string): string {
    const href = safeUrl(url)
    if (!href) return `<span class="link-blocked" title="${msg('已拦截不安全的链接')}">${body}</span>`
    return `<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${body}</a>`
  }

  private image(url: string, alt: string | null | undefined, title: string | null | undefined): string {
    const src = safeUrl(url, true)
    return `<img data-src="${escapeHtml(src)}" alt="${escapeHtml(alt ?? '')}"${title ? ` title="${escapeHtml(title)}"` : ''}>`
  }

  node(n: Nodes): string {
    switch (n.type) {
      case 'text':
        return softBreak(n.value, !!this.ctx.breaks).map(escapeHtml).join('<br>')
      case 'paragraph': {
        if (isTocMarker(n)) return '<nav class="inline-toc" data-toc></nav>'
        const images = soleImages(n)
        if (images) {
          const only = images.length === 1 ? images[0] : null
          const def = only?.type === 'imageReference' ? this.ctx.definitions.get(only.identifier) : undefined
          const caption = only && (only.type === 'image' || only.type === 'imageReference') ? captionOf({ alt: only.alt, title: only.type === 'image' ? only.title : def?.title }) : ''
          return `<figure>${this.list(images)}${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}</figure>`
        }
        return `<p>${this.list(n.children)}</p>`
      }
      case 'heading':
        return `<h${n.depth} data-heading>${this.list(n.children)}</h${n.depth}>`
      case 'thematicBreak':
        return '<hr>'
      case 'blockquote': {
        const alert = alertOf(n)
        if (alert) return `<div class="alert alert-${alert.kind.toLowerCase()}"><p class="alert-title">${(LANG === 'zh' ? ALERTS : ALERTS_EN)[alert.kind]}</p>${this.list(alert.children)}</div>`
        return `<blockquote>${this.list(n.children)}</blockquote>`
      }
      case 'list': {
        const tag = n.ordered ? 'ol' : 'ul'
        const task = n.children.some((c) => typeof c.checked === 'boolean')
        const loose = n.spread || n.children.some((c) => c.spread)
        const items = n.children.map((item) => {
          const box = typeof item.checked === 'boolean' ? `<input type="checkbox" data-task="${item.position?.start.offset ?? 0}"${item.checked ? ' checked' : ''}>` : ''
          let first = true
          const body = item.children
            .map((c) => {
              if (c.type !== 'paragraph') return this.node(c)
              const html = this.list(c.children)
              const lead = first ? box : ''
              first = false
              return loose ? `<p>${lead}${html}</p>` : lead + html
            })
            .join(loose ? '' : '\n')
          return `<li${box ? ' class="task"' : ''} data-l="${item.position?.start.line ?? 1}">${first ? box : ''}${body}</li>`
        })
        return `<${tag}${n.ordered && n.start != null && n.start !== 1 ? ` start="${n.start}"` : ''}${task ? ' class="tasks"' : ''}>${items.join('')}</${tag}>`
      }
      case 'table':
        return this.table(n)
      case 'code': {
        const lang = languageName(n.lang)
        const diagram = lang === 'mermaid' ? ` data-diagram data-offset="${n.position?.start.offset ?? 0}"` : ''
        const body = highlight(n.value, lang)
          .map((t) => (t.kind ? `<span class="tk-${t.kind}">${escapeHtml(t.text)}</span>` : escapeHtml(t.text)))
          .join('')
        return `<div class="code-block"${diagram}><div class="code-bar"><span class="code-lang">${escapeHtml(lang)}</span><button type="button" class="code-copy" data-copy>${msg('复制')}</button></div><pre><code>${body}\n</code></pre></div>`
      }
      case 'math':
        return this.formula(n.value, true, n)
      case 'inlineMath':
        return this.formula(n.value, n.display, n)
      case 'html':
        this.raw = true
        return n.value
      case 'emphasis':
        return `<em>${this.list(n.children)}</em>`
      case 'strong':
        return `<strong>${this.list(n.children)}</strong>`
      case 'delete':
        return `<del>${this.list(n.children)}</del>`
      case 'inlineCode':
        return `<code>${escapeHtml(n.value)}</code>`
      case 'break':
        return '<br>'
      case 'link':
        return this.link(n.url, n.title, this.list(n.children))
      case 'image':
        return this.image(n.url, n.alt, n.title)
      case 'linkReference': {
        const d = this.ctx.definitions.get(n.identifier)
        return d ? this.link(d.url, d.title, this.list(n.children)) : this.list(n.children)
      }
      case 'imageReference': {
        const d = this.ctx.definitions.get(n.identifier)
        return d ? this.image(d.url, n.alt, d.title) : escapeHtml(n.alt ?? '')
      }
      case 'footnoteReference': {
        const no = this.ctx.footnotes.get(n.identifier)
        if (!no) return escapeHtml(`[^${n.label ?? n.identifier}]`)
        return `<sup class="fn-ref"><a href="#fn-${no}" data-fn="${no}" role="doc-noteref">${no}</a></sup>`
      }
      case 'definition':
      case 'footnoteDefinition':
      case 'yaml':
        return ''
      default:
        return 'children' in n ? this.list((n as { children: Nodes[] }).children) : ''
    }
  }

  private table(n: Table): string {
    const cell = (tag: string, a: AlignType | undefined, html: string) => `<${tag}${a ? ` class="ta-${a}"` : ''}>${html}</${tag}>`
    const row = (r: Table['children'][number], tag: string) => {
      const cells = r.children.map((c, i) => cell(tag, n.align?.[i], this.list(c.children)))
      return `<tr data-l="${r.position?.start.line ?? 1}">${cells.join('')}</tr>`
    }
    const [head, ...body] = n.children
    return `<div class="table-wrap"><table>${head ? `<thead>${row(head, 'th')}</thead>` : ''}${body.length ? `<tbody>${body.map((r) => row(r, 'td')).join('')}</tbody>` : ''}</table></div>`
  }
}

export function renderNode(node: RootContent, ctx: RenderContext): RenderedBlock {
  const r = new Renderer(ctx)
  const html = r.node(node as Nodes)
  return { html, math: r.math, raw: r.raw, errors: r.errors }
}

/** 脚注按首次引用的顺序编号；只有定义、没有引用的不显示。 */
export function numberFootnotes(blocks: { node: RootContent }[], defined: ReadonlyMap<string, unknown>): Map<string, number> {
  const out = new Map<string, number>()
  const walk = (n: Nodes) => {
    if (n.type === 'footnoteReference') {
      if (defined.has(n.identifier) && !out.has(n.identifier)) out.set(n.identifier, out.size + 1)
    } else if (n.type !== 'footnoteDefinition' && 'children' in n) for (const c of n.children) walk(c as Nodes)
  }
  for (const b of blocks) walk(b.node as Nodes)
  return out
}
