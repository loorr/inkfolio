/**
 * 预览区。直接管理 DOM，不经过 React：编辑时只替换真正变化的块，
 * 首屏之外的块在空闲时间补齐，长文档也能立刻看到开头。
 */
import type { FootnoteDefinition, Heading, Nodes } from 'mdast'
import { isTranslation } from '../core/bilingual'
import { headingText, outlineOf, type OutlineItem } from '../core/outline'
import { blockEndLine, blockLine, blockStart, type ParsedDoc } from '../core/parse'
import { escapeHtml, numberFootnotes, renderNode, type RenderContext } from '../core/render-html'
import { toUnits, type Unit } from '../core/units'
import { collectMacros } from '../math/macros'
import { renderDiagram } from '../diagram/mermaid'
import { sanitize, sanitizeSvg } from './sanitize'
import { msg } from '../platform/i18n'

export interface PreviewHost {
  /** 图片地址 → 可以加载的地址；返回说明文字表示不能显示 */
  resolveImage(src: string): Promise<{ url: string } | { blocked: string; action?: 'remote' | 'folder' }>
  openLink(href: string, newTab: boolean): void
  toggleTask(offset: number, checked: boolean): void
  jumpToSource(offset: number): void
  allowImages(action: 'remote' | 'folder'): void
}

interface Mounted {
  key: unknown[]
  sig: string
  unit: Unit
  el: HTMLElement
  ready: boolean
  line: number
  endLine: number
  mathErrors: number
  /** 其中的标题对应的目录项 */
  heads: OutlineItem[]
}

const EAGER = 40

export class Preview {
  readonly root: HTMLElement
  outline: OutlineItem[] = []
  onOutline?: (items: OutlineItem[]) => void
  onErrors?: (count: number) => void
  private mounted: Mounted[] = []
  private byEl = new WeakMap<Element, Mounted>()
  private notes: HTMLElement
  private ctx: RenderContext = { definitions: new Map(), footnotes: new Map(), macros: new Map() }
  private sig = ''
  private breaks = false
  private dark = false
  /** 正在编辑图表时，新图画好之前先留着旧图，避免闪动 */
  private stale: Element | null = null
  private idle = 0
  private io: IntersectionObserver | null = null
  private doc: ParsedDoc | null = null
  /** 全文还没有解析完时，要去的位置在后面；补齐后再去。用户自己动了就作废。 */
  private later: (() => void) | null = null

  constructor(readonly scroller: HTMLElement, private host: PreviewHost) {
    this.root = document.createElement('article')
    this.root.className = 'doc'
    // 排版规则和字体按中文环境调好，不随界面语言变；英文标题各自标了 lang。
    this.root.lang = 'zh-CN'
    this.notes = document.createElement('section')
    this.notes.className = 'footnotes'
    scroller.append(this.root)
    for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) scroller.addEventListener(type, this.forget, { passive: true })
    this.root.addEventListener('click', this.click)
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.target as Element).classList?.contains('math-error')) this.click(e)
    })
    if (typeof IntersectionObserver === 'function') {
      this.io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) this.fill(this.byEl.get(e.target))
      }, { root: scroller, rootMargin: '1200px 0px' })
    }
  }

  destroy(): void {
    this.cancelIdle()
    this.io?.disconnect()
    for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) this.scroller.removeEventListener(type, this.forget)
    this.root.remove()
  }

  private forget = () => void (this.later = null)

  setBreaks(on: boolean): void {
    if (this.breaks === on) return
    this.breaks = on
    if (this.doc) this.update(this.doc)
  }

  /** 深浅色切换：图表的颜色写在图里，要重画。 */
  setDark(on: boolean): void {
    if (this.dark === on) return
    this.dark = on
    this.loadDiagrams(this.root)
  }

  /** 图片权限等外部条件变了，重新解析图片地址。 */
  refreshImages(): void {
    for (const img of this.root.querySelectorAll<HTMLElement>('.img-blocked')) {
      const fresh = document.createElement('img')
      fresh.setAttribute('data-src', img.dataset.src ?? '')
      fresh.alt = img.dataset.alt ?? ''
      img.replaceWith(fresh)
    }
    this.loadImages(this.root)
  }

  update(doc: ParsedDoc): void {
    // 补齐全文时，开头这些已经显示出来的块不能退回占位。
    const eager = this.doc?.partial ? Math.max(EAGER, this.mounted.length) : EAGER
    this.doc = doc
    const footnotes = numberFootnotes(doc.blocks, doc.footnotes)
    const macros = collectMacros(doc)
    this.ctx = { definitions: doc.definitions, footnotes, macros, breaks: this.breaks }
    // 影响全文的上下文变了，相关的块才需要重画；用签名区分。
    const defs = JSON.stringify([[...doc.definitions].map(([k, d]) => [k, d.url, d.title]), [...footnotes], [...macros], this.breaks])
    // 内容相同就沿用原来的字符串：逐块比较时只比引用，不必每次比完整个签名。
    if (this.sig !== defs) this.sig = defs
    const units = toUnits(doc.blocks.filter((b) => b.node.type !== 'definition' && b.node.type !== 'footnoteDefinition'))
    const same = (m: Mounted, u: Unit) => m.sig === this.sig && m.key.length === u.blocks.length && u.blocks.every((b, i) => b.node === m.key[i])

    let head = 0
    while (head < this.mounted.length && head < units.length && same(this.mounted[head], units[head])) head++
    let tail = 0
    while (tail < this.mounted.length - head && tail < units.length - head && same(this.mounted[this.mounted.length - 1 - tail], units[units.length - 1 - tail])) tail++

    const old = this.mounted.slice(head, this.mounted.length - tail)
    const before = this.mounted[this.mounted.length - tail]?.el ?? null
    const pool = new Map<unknown, Mounted[]>()
    for (const m of old) if (m.sig === this.sig) pool.set(m.key[0], [...(pool.get(m.key[0]) ?? []), m])
    const fresh: Mounted[] = []
    const fragment = document.createDocumentFragment()
    const single = old.length === 1 && units.length - head - tail === 1
    this.stale = single ? old[0].el.querySelector('.diagram-view > svg') : null
    units.slice(head, units.length - tail).forEach((unit, i) => {
      const reuse = pool.get(unit.blocks[0].node)?.find((m) => same(m, unit))
      if (reuse) {
        pool.get(unit.blocks[0].node)!.splice(pool.get(unit.blocks[0].node)!.indexOf(reuse), 1)
        fresh.push(reuse)
        fragment.append(reuse.el)
        return
      }
      const el = document.createElement('div')
      el.className = 'block'
      const m: Mounted = { key: unit.blocks.map((b) => b.node), sig: this.sig, unit, el, ready: false, line: 0, endLine: 0, mathErrors: 0, heads: [] }
      this.byEl.set(el, m)
      fresh.push(m)
      if (head + i < eager || units.length - head - tail < EAGER) this.fill(m)
      else {
        el.style.minHeight = `${Math.max(1, blockEndLine(unit.blocks[unit.blocks.length - 1]) - blockLine(unit.blocks[0]) + 1) * 1.6}em`
        this.io?.observe(el)
      }
      fragment.append(el)
    })
    this.stale = null
    const keep = new Set(fresh)
    for (const m of old) if (!keep.has(m)) {
      this.io?.unobserve(m.el)
      m.el.remove()
    }
    this.root.insertBefore(fragment, before ?? (this.notes.parentNode === this.root ? this.notes : null))
    this.mounted = [...this.mounted.slice(0, head), ...fresh, ...this.mounted.slice(this.mounted.length - tail)]
    this.mounted.forEach((m, i) => {
      m.unit = units[i]
      m.line = blockLine(units[i].blocks[0])
      m.endLine = blockEndLine(units[i].blocks[units[i].blocks.length - 1])
      m.el.dataset.line = String(m.line)
    })
    this.renderNotes(doc, footnotes)
    this.outline = outlineOf(doc)
    this.assignHeadings()
    this.onOutline?.(this.outline)
    this.reportErrors()
    this.schedule()
    const { later } = this
    if (later && !doc.partial) {
      this.later = null
      later()
    }
  }

  private reportErrors() {
    this.onErrors?.(this.mounted.reduce((n, m) => n + m.mathErrors, 0))
  }

  /** 生成一个单元的内容。 */
  private fill(m: Mounted | undefined): void {
    if (!m || m.ready) return
    m.ready = true
    this.io?.unobserve(m.el)
    m.el.style.minHeight = ''
    const { fragment, errors } = this.renderUnit(m.unit)
    m.mathErrors = errors
    m.el.replaceChildren(fragment)
    if (isTranslation(m.unit.blocks[0].node as Nodes)) m.el.dataset.translation = ''
    this.loadImages(m.el)
    this.loadDiagrams(m.el)
    this.fillToc(m.el)
    this.nameHeadings(m)
  }

  private renderUnit(unit: Unit): { fragment: DocumentFragment; errors: number } {
    const math: string[] = []
    let html = ''
    let raw = false
    let errors = 0
    const first = unit.blocks[0]
    for (const b of unit.blocks) {
      const r = renderNode(b.node, this.ctx)
      // 合并单元时，公式编号和位置都要换算到整个单元。
      const shift = math.length
      const delta = b.baseOffset - first.baseOffset
      html += shift || delta
        ? r.html
            .replace(/data-math="(\d+)"/g, (_, n) => `data-math="${+n + shift}"`)
            .replace(/data-(offset|task)="(\d+)"/g, (_, k, n) => `data-${k}="${+n + delta}"`)
        : r.html
      math.push(...r.math)
      raw ||= r.raw
      errors += r.errors
    }
    let fragment: DocumentFragment
    if (raw) fragment = sanitize(html)
    else {
      // 没有夹带 HTML 的块，标签全部由 render-html 生成，文字均已转义。
      const t = document.createElement('template')
      t.innerHTML = html
      fragment = document.importNode(t.content, true)
    }
    for (const el of fragment.querySelectorAll<HTMLElement>('[data-math]')) {
      const code = math[Number(el.dataset.math)]
      if (code !== undefined) el.innerHTML = code
    }
    return { fragment, errors }
  }

  private renderNotes(doc: ParsedDoc, numbers: Map<string, number>): void {
    if (!numbers.size) {
      this.notes.remove()
      return
    }
    // 倒着放：两段完全相同时共用节点，以前面的为准。
    const holders = new Map(doc.blocks.map((b) => [b.node, b] as const).reverse())
    const items = [...numbers].map(([id, no]) => {
      const def = doc.footnotes.get(id) as FootnoteDefinition
      const holder = holders.get(def)!
      const { fragment } = this.renderUnit({ blocks: def.children.map((node) => ({ node, baseOffset: holder.baseOffset, baseLine: holder.baseLine })) })
      const li = document.createElement('li')
      li.id = `fn-${no}`
      li.append(fragment)
      const back = document.createElement('a')
      back.className = 'fn-back'
      back.href = `#fnref-${no}`
      back.dataset.back = String(no)
      back.textContent = '↩'
      back.setAttribute('aria-label', msg('回到正文'))
      ;(li.lastElementChild?.tagName === 'P' ? li.lastElementChild : li).append(' ', back)
      return li
    })
    const ol = document.createElement('ol')
    ol.append(...items)
    this.notes.replaceChildren(ol)
    this.root.append(this.notes)
    this.loadImages(this.notes)
    this.loadDiagrams(this.notes)
  }

  private assignHeadings(): void {
    // 只有顶层标题参与目录；其顺序与 outline 一致。
    let i = 0
    for (const m of this.mounted) {
      m.heads = m.unit.blocks.filter((b) => b.node.type === 'heading').map(() => this.outline[i++])
      this.nameHeadings(m)
    }
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-toc]')) this.fillToc(el.parentElement!)
  }

  /** 给一个单元里的标题加上锚点。还没填好的，填的时候再加。 */
  private nameHeadings(m: Mounted): void {
    if (!m.ready || !m.heads.length) return
    const found = m.el.querySelectorAll<HTMLElement>('[data-heading]')
    m.unit.blocks.filter((b) => b.node.type === 'heading').forEach((b, k) => {
      const h = m.unit.blocks.length === 1 ? found[0] : [...found].find((x) => x.textContent?.trim() === headingText(b.node as Heading))
      if (h && m.heads[k]) h.id = 'u-' + m.heads[k].id
    })
  }

  private fillToc(scope: HTMLElement): void {
    for (const nav of scope.querySelectorAll<HTMLElement>('[data-toc]')) {
      const min = Math.min(6, ...this.outline.map((o) => o.level))
      nav.innerHTML = this.outline.map((o) => `<a href="#${escapeHtml(o.id)}" style="padding-left:${(o.level - min) * 1.2}em">${escapeHtml(o.text)}</a>`).join('')
    }
  }

  private loadImages(scope: ParentNode): void {
    for (const img of scope.querySelectorAll<HTMLImageElement>('img[data-src]')) {
      const src = img.dataset.src!
      img.removeAttribute('data-src')
      img.loading = 'lazy'
      img.decoding = 'async'
      img.referrerPolicy = 'no-referrer'
      const fail = (why: string, action?: 'remote' | 'folder') => {
        const box = document.createElement(action ? 'button' : 'span')
        box.className = 'img-blocked'
        box.dataset.src = src
        box.dataset.alt = img.alt
        if (action) {
          box.dataset.allow = action
          ;(box as HTMLButtonElement).type = 'button'
        }
        box.textContent = `${img.alt || src.split('/').pop()?.slice(0, 60) || msg('图片')} · ${why}`
        img.replaceWith(box)
      }
      img.onerror = () => fail(msg('图片没有载入'))
      this.host.resolveImage(src).then(
        (r) => ('url' in r ? (img.src = r.url) : fail(r.blocked, r.action)),
        () => fail(msg('图片没有载入')),
      )
    }
  }

  /** Mermaid 代码块换成图。源码留在里面，出错或者要看源码时还能显示。 */
  private loadDiagrams(scope: ParentNode): void {
    for (const block of scope.querySelectorAll<HTMLElement>('[data-diagram]')) {
      const code = block.querySelector('code')?.textContent?.replace(/\n$/, '') ?? ''
      const theme = this.dark ? 'dark' : 'light'
      block.dataset.diagram = theme
      let view = block.querySelector<HTMLElement>('.diagram-view')
      if (!view) {
        view = document.createElement('div')
        view.className = 'diagram-view'
        if (this.stale) view.append(this.stale)
        const size = document.createElement('button')
        size.type = 'button'
        size.className = 'code-copy'
        size.dataset.diagramSize = ''
        size.textContent = msg('原始大小')
        const toggle = document.createElement('button')
        toggle.type = 'button'
        toggle.className = 'code-copy'
        toggle.dataset.diagramSource = ''
        toggle.textContent = msg('源码')
        block.querySelector('.code-bar')?.prepend(size, toggle)
        block.prepend(view)
      }
      const box = view
      void renderDiagram(code, theme).then(
        (r) => {
          // 等待期间又换了主题，以后一次为准。
          if (block.dataset.diagram !== theme) return
          const svg = 'svg' in r ? sanitizeSvg(r.svg) : null
          const why = 'error' in r ? r : null
          block.querySelector('.diagram-error')?.remove()
          block.classList.toggle('diagram-ok', !!svg)
          if (svg && 'width' in r) {
            svg.setAttribute('width', String(r.width))
            svg.setAttribute('height', String(r.height))
            box.replaceChildren(svg)
          } else {
            box.replaceChildren()
            const p = document.createElement('p')
            p.className = 'diagram-error'
            p.textContent = msg`这个图表没有画出来：${why?.error ?? msg('内容不受支持')}`
            block.append(p)
          }
        },
        () => {
          block.classList.remove('diagram-ok')
          box.replaceChildren()
        },
      )
    }
  }

  private cancelIdle() {
    if (this.idle) (window.cancelIdleCallback ?? clearTimeout)(this.idle)
    this.idle = 0
  }

  /** 空闲时把剩下的块补齐，页内查找才能搜到全文。 */
  private schedule(): void {
    this.cancelIdle()
    let next = 0
    let ended = performance.now()
    const step = (deadline?: IdleDeadline) => {
      this.idle = 0
      const now = performance.now()
      // 文档很长时，每批之后浏览器排版的时间比这一批本身还长；批量随之加大，总时间才不会成倍增加。
      const until = now + Math.max(Math.min(12, deadline?.timeRemaining() ?? 8), Math.min(40, (now - ended) / 3))
      let worked = false
      // 补齐视口上方的块会改变高度；浏览器的滚动锚定会保持当前位置。
      while (next < this.mounted.length) {
        const m = this.mounted[next++]
        if (m.ready) continue
        this.fill(m)
        worked = true
        if (performance.now() > until) break
      }
      if (worked) this.reportErrors()
      ended = performance.now()
      if (next < this.mounted.length) this.idle = request(step)
    }
    const request = (f: (d?: IdleDeadline) => void): number => (window.requestIdleCallback ? window.requestIdleCallback(f, { timeout: 200 }) : (setTimeout(f, 16) as unknown as number))
    if (this.mounted.some((m) => !m.ready)) this.idle = request(step)
  }

  /** 立即生成全部内容（打印、测试用）。 */
  flush(): void {
    for (const m of this.mounted) this.fill(m)
    this.reportErrors()
  }

  private click = (e: Event) => {
    const target = e.target as Element
    const block = target.closest<HTMLElement>('.block')
    const m = block && this.byEl.get(block)
    const base = m ? m.unit.blocks[0].baseOffset : 0

    const copy = target.closest<HTMLElement>('[data-copy]')
    if (copy) {
      const code = copy.closest('.code-block')?.querySelector('code')?.textContent?.replace(/\n$/, '') ?? ''
      void navigator.clipboard.writeText(code).then(
        () => flash(copy, msg('已复制')),
        () => flash(copy, msg('复制失败')),
      )
      return
    }
    const source = target.closest<HTMLElement>('[data-diagram-source]')
    if (source) {
      const on = source.closest('.code-block')!.classList.toggle('show-source')
      source.textContent = on ? msg('图表') : msg('源码')
      return
    }
    const size = target.closest<HTMLElement>('[data-diagram-size]')
    if (size) {
      const on = size.closest('.code-block')!.classList.toggle('full-size')
      size.textContent = on ? msg('适合宽度') : msg('原始大小')
      return
    }
    const wrong = target.closest('.diagram-error')
    if (wrong && m) return this.host.jumpToSource(base + Number(wrong.closest<HTMLElement>('[data-offset]')?.dataset.offset ?? 0))
    const task = target.closest<HTMLInputElement>('input[data-task]')
    if (task) {
      if (m) this.host.toggleTask(base + Number(task.dataset.task), task.checked)
      return
    }
    const allow = target.closest<HTMLElement>('[data-allow]')
    if (allow) return this.host.allowImages(allow.dataset.allow as 'remote' | 'folder')
    const bad = target.closest('.math-error')
    if (bad && m) {
      const at = bad.closest<HTMLElement>('[data-offset]')
      return this.host.jumpToSource(base + Number(at?.dataset.offset ?? blockStart(m.unit.blocks[0]) - base))
    }
    const a = target.closest('a')
    if (!a) return
    const href = a.getAttribute('href') ?? a.getAttribute('xlink:href')
    if (!href) return
    e.preventDefault()
    if (a.dataset.fn) return this.reveal(this.root.querySelector(`#fn-${a.dataset.fn}`))
    if (a.dataset.back) return this.reveal(this.root.querySelector(`[data-fn="${a.dataset.back}"]`))
    if (href.startsWith('#')) return void this.gotoAnchor(href.slice(1))
    const me = e as MouseEvent
    this.host.openLink(href, me.metaKey || me.ctrlKey || me.button === 1)
  }

  private reveal(el: Element | null): void {
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1200)
  }

  gotoAnchor(id: string): boolean {
    this.later = null
    let name = id
    try {
      name = decodeURIComponent(id)
    } catch { /* 原样使用 */ }
    const item = this.outline.find((o) => o.id === name) ?? this.outline.find((o) => o.id === name.toLowerCase())
    if (item) this.scrollToLine(item.line)
    const el = this.root.querySelector(`[id="${CSS.escape('u-' + (item?.id ?? name))}"], [name="${CSS.escape('u-' + name)}"]`)
    if (el) el.scrollIntoView({ block: 'start' })
    if (!item && !el && this.doc?.partial) this.later = () => this.gotoAnchor(id)
    return !!(item || el)
  }

  // ---- 位置换算 ----

  private top(el: Element): number {
    return el.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop
  }

  /** 视口顶部对应的源码行（带小数），用于同步滚动和切换模式时保持位置。 */
  topLine(): number {
    const y = this.scroller.scrollTop + 1
    const list = this.mounted
    if (!list.length) return 0
    let lo = 0
    let hi = list.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.top(list[mid].el) <= y) lo = mid
      else hi = mid - 1
    }
    const m = list[lo]
    const start = this.top(m.el)
    const height = m.el.getBoundingClientRect().height || 1
    const span = (list[lo + 1]?.line ?? m.endLine + 1) - m.line
    return m.line + Math.min(1, Math.max(0, (y - start) / height)) * Math.max(span, 0.01)
  }

  scrollToLine(line: number): void {
    const list = this.mounted
    this.later = null
    if (!list.length) return
    if (this.doc?.partial && line > list[list.length - 1].endLine) this.later = () => this.scrollToLine(line)
    let i = list.findIndex((m) => m.line > line) - 1
    if (i === -2) i = list.length - 1
    if (i < 0) {
      this.scroller.scrollTop = 0
      return
    }
    // 目标附近先填好内容，高度才准确。
    for (let k = Math.max(0, i - 3); k <= Math.min(list.length - 1, i + 6); k++) this.fill(list[k])
    const m = list[i]
    const span = (list[i + 1]?.line ?? m.endLine + 1) - m.line
    const part = Math.min(1, Math.max(0, (line - m.line) / Math.max(1, span)))
    this.scroller.scrollTop = line <= 0 ? 0 : this.top(m.el) + part * m.el.getBoundingClientRect().height
  }

  /** 当前所在章节在目录里的下标。 */
  activeHeading(): number {
    const line = this.topLine() + 1.5
    let hit = -1
    this.outline.forEach((o, i) => {
      if (o.line <= line) hit = i
    })
    return hit
  }
}

function flash(el: HTMLElement, text: string): void {
  const old = el.dataset.label ?? el.textContent ?? ''
  el.dataset.label = old
  el.textContent = text
  setTimeout(() => (el.textContent = old), 1400)
}
