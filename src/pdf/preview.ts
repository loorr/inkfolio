/** 用 pdf.js 显示将要导出的那份 PDF。只画可视区附近的页，几百页的文档也不会占满内存。 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { msg } from '../platform/i18n'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

interface Page {
  el: HTMLElement
  width: number
  height: number
  task: { cancel(): void } | null
  /** 已画好的缩放比例 */
  drawn: number
}

export class PdfPreview {
  private doc: pdfjs.PDFDocumentProxy | null = null
  private pages: Page[] = []
  private fit: 'width' | 'page' = 'width'
  private token = 0
  private resize: ResizeObserver
  private frame = 0

  constructor(private host: HTMLElement, private onPage: (n: number) => void) {
    host.addEventListener('scroll', this.queue, { passive: true })
    this.resize = new ResizeObserver(() => this.layout())
    this.resize.observe(host)
  }

  destroy(): void {
    this.token++
    this.resize.disconnect()
    this.host.removeEventListener('scroll', this.queue)
    void this.doc?.loadingTask.destroy()
  }

  async show(data: Uint8Array): Promise<void> {
    const token = ++this.token
    const doc = await pdfjs.getDocument({ data, disableFontFace: false, useSystemFonts: false }).promise
    if (token !== this.token) return void doc.loadingTask.destroy()
    const sizes = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
      const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 })
      return { width: v.width, height: v.height }
    }))
    if (token !== this.token) return void doc.loadingTask.destroy()
    void this.doc?.loadingTask.destroy()
    this.doc = doc
    const top = this.host.scrollTop
    this.pages = sizes.map((s, i) => {
      const el = document.createElement('div')
      el.className = 'pdf-page'
      el.setAttribute('aria-label', msg`第 ${i + 1} 页`)
      return { ...s, el, task: null, drawn: 0 }
    })
    this.host.replaceChildren(...this.pages.map((p) => p.el))
    this.layout()
    this.host.scrollTop = top
  }

  setFit(fit: 'width' | 'page'): void {
    this.fit = fit
    this.layout()
  }

  private scaleOf(p: Page): number {
    const w = (this.host.clientWidth - 48) / p.width
    return Math.max(0.2, this.fit === 'page' ? Math.min(w, (this.host.clientHeight - 32) / p.height) : Math.min(w, 1.7))
  }

  private layout(): void {
    for (const p of this.pages) {
      const k = this.scaleOf(p)
      p.el.style.width = `${Math.floor(p.width * k)}px`
      p.el.style.height = `${Math.floor(p.height * k)}px`
    }
    this.queue()
  }

  private queue = () => {
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => this.paint())
  }

  private paint(): void {
    const top = this.host.scrollTop
    const view = this.host.clientHeight
    let current = 1
    this.pages.forEach((p, i) => {
      const y = p.el.offsetTop - this.host.offsetTop
      const h = p.el.offsetHeight
      if (y <= top + view / 2) current = i + 1
      const near = y < top + view * 2 && y + h > top - view
      if (near) void this.draw(p, i + 1)
      else if (p.drawn) {
        p.task?.cancel()
        p.task = null
        p.drawn = 0
        p.el.replaceChildren()
      }
    })
    this.onPage(current)
  }

  private async draw(p: Page, n: number): Promise<void> {
    const scale = this.scaleOf(p) * Math.min(3, window.devicePixelRatio || 1)
    if (p.drawn === scale || !this.doc) return
    p.drawn = scale
    p.task?.cancel()
    const page = await this.doc.getPage(n)
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const task = page.render({ canvas, viewport })
    p.task = task
    try {
      await task.promise
      if (p.drawn === scale) p.el.replaceChildren(canvas)
    } catch (e) {
      if ((e as Error).name !== 'RenderingCancelledException') console.error(e)
    }
  }
}
