import { useCallback, useEffect, useRef, useState } from 'react'
import type { ParsedDoc } from '../core/parse'
import { WorkerEngine } from '../pdf/client'
import { PAPERS, TEMPLATE_DEFAULTS, type PdfOptions } from '../pdf/options'
import { PdfPreview } from '../pdf/preview'
import { typeset, TypesetError, type TypesetResult } from '../pdf/typeset'
import { saveAs } from '../platform/files'
import { setPrefs, usePrefs } from '../platform/prefs'
import { shell } from './shell'
import { tabs, useSession } from './tabs'
import { Icon, Segmented, Slider, Switch, Tool } from './ui'
import { loadImageBytes } from './Workspace'
import { msg } from '../platform/i18n'

let engine: WorkerEngine | null = null
export const sharedEngine = () => (engine ??= new WorkerEngine())

type Status = { kind: 'working'; stage: string } | { kind: 'ready' } | { kind: 'failed'; message: string }

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="pdf-field">
    <span>{label}</span>
    {children}
  </div>
)

export function PdfDialog({ parsed, fileName, onClose, onJump }: { parsed(): ParsedDoc; fileName: string; onClose(): void; onJump(offset: number): void }) {
  const { pdf: options } = usePrefs()
  const { text, doc } = useSession()
  const [status, setStatus] = useState<Status>({ kind: 'working', stage: msg('准备排版引擎') })
  const [result, setResult] = useState<TypesetResult | null>(null)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState<'width' | 'page'>('width')
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<PdfPreview | null>(null)
  const box = useRef<HTMLDivElement>(null)

  const set = useCallback((patch: Partial<PdfOptions>) => setPrefs({ pdf: { ...options, ...patch } }), [options])

  useEffect(() => {
    const v = new PdfPreview(host.current!, setPage)
    viewer.current = v
    box.current?.focus()
    return () => {
      v.destroy()
      // 引擎连同字体占用上百 MB 内存，关掉窗口就释放。
      sharedEngine().reset()
    }
  }, [])

  useEffect(() => viewer.current?.setFit(zoom), [zoom])

  // 任何设置变化都重新排版；上一次还没做完就先取消。
  useEffect(() => {
    const abort = new AbortController()
    const id = setTimeout(async () => {
      setStatus({ kind: 'working', stage: msg('准备排版引擎') })
      try {
        const r = await typeset(sharedEngine(), {
          doc: parsed(), fileName, options, loadImage: (src) => loadImageBytes(src, tabs.active!.session), signal: abort.signal,
          onProgress: (stage) => !abort.signal.aborted && setStatus({ kind: 'working', stage }),
        })
        if (abort.signal.aborted) return
        setResult(r)
        // 预览直接读取将要导出的 PDF 字节，两者不可能不一致。
        await viewer.current?.show(r.pdf.slice())
        if (!abort.signal.aborted) setStatus({ kind: 'ready' })
      } catch (e) {
        if (abort.signal.aborted || (e as Error).name === 'AbortError') return
        console.error(e, e instanceof TypesetError ? e.diagnostics : '')
        setStatus({ kind: 'failed', message: (e as Error).message })
      }
    }, 280)
    return () => {
      clearTimeout(id)
      abort.abort()
    }
  }, [options, text, parsed, fileName])

  const save = async () => {
    if (!result) return
    const name = fileName.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '') + '.pdf'
    try {
      const r = await saveAs(result.pdf, name, [{ description: msg('PDF 文档'), accept: { 'application/pdf': ['.pdf'] } }], 'application/pdf')
      if (r) shell.toast(r === 'downloaded' ? msg('PDF 已下载') : msg`已导出 ${r.name}`)
    } catch (e) {
      shell.toast(msg`导出失败：${(e as Error).message}`, 'error')
    }
  }

  const lang = options.template === 'auto' ? (result?.lang ?? 'zh') : options.template
  const defaults = TEMPLATE_DEFAULTS[lang]
  const margin = (k: keyof PdfOptions['margin'], label: string) => (
    <label key={k}>
      {label}
      <input type="number" min={8} max={60} value={options.margin[k]} onChange={(e) => e.target.value && set({ margin: { ...options.margin, [k]: +e.target.value } })} />
    </label>
  )

  return (
    <div className="pdf-dialog" role="dialog" aria-modal="true" aria-label={msg('导出 PDF')} tabIndex={-1} ref={box} onKeyDown={(e) => {
      if (e.key === 'Escape') onClose()
      e.stopPropagation()
    }}>
      <header className="pdf-head">
        <Tool icon="close" label={msg('关闭')} onClick={onClose} />
        <strong>{msg('导出 PDF')}</strong>
        <span className="pdf-state" role="status">
          {status.kind === 'working' && <><i className="spinner" />{status.stage}…</>}
          {status.kind === 'ready' && result && msg`第 ${page} / ${result.pages} 页 · ${(result.pdf.length / 1024).toFixed(0)} KB`}
          {status.kind === 'failed' && <span className="bad">{status.message}</span>}
        </span>
        <Segmented label={msg('预览缩放')} value={zoom} options={[['width', msg('适合宽度')], ['page', msg('整页')]]} onChange={(v) => setZoom(v)} />
        <button type="button" className="primary" disabled={status.kind !== 'ready'} onClick={save}>
          <Icon name="pdf" size={16} /> {msg('导出')}
        </button>
      </header>
      <div className="pdf-main">
        <div className="pdf-pages" ref={host} tabIndex={0} aria-label={msg('分页预览')} />
        <aside className="pdf-options">
          <section>
            <h3>{msg('版式')}</h3>
            <Field label={msg('模板')}>
              <Segmented label={msg('模板')} value={options.template} options={[['auto', msg('自动')], ['zh', msg('中文')], ['en', msg('英文')]]} onChange={(template) => set({ template })} />
            </Field>
            {options.template === 'auto' && result && <p className="hint">{msg`按正文判断为${result.lang === 'zh' ? msg('中文') : msg('英文')}文档`}</p>}
            <Field label={msg('纸张')}>
              <select value={options.paper} onChange={(e) => set({ paper: e.target.value as PdfOptions['paper'] })}>
                {Object.entries(PAPERS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
              </select>
            </Field>
            <Field label={msg('方向')}>
              <Segmented label={msg('方向')} value={options.landscape ? 'l' : 'p'} options={[['p', msg('纵向')], ['l', msg('横向')]]} onChange={(v) => set({ landscape: v === 'l' })} />
            </Field>
            <Field label={msg('页边距（毫米）')}>
              <span className="margins">{margin('top', msg('上'))}{margin('bottom', msg('下'))}{margin('left', msg('左'))}{margin('right', msg('右'))}</span>
            </Field>
          </section>
          <section>
            <h3>{msg('文字')}</h3>
            <Field label={msg('字号')}>
              <Slider label={msg('字号')} value={options.fontSize || defaults.fontSize} min={8} max={16} step={0.5} format={(v) => `${v} pt`} onChange={(fontSize) => set({ fontSize })} />
            </Field>
            <Field label={msg('行距')}>
              <Slider label={msg('行距')} value={options.lineHeight || defaults.lineHeight} min={1.2} max={2.2} step={0.02} format={(v) => v.toFixed(2)} onChange={(lineHeight) => set({ lineHeight })} />
            </Field>
            <Field label={msg('段落')}>
              <Segmented label={msg('段落')} value={options.paragraph} options={[['auto', msg('自动')], ['indent', msg('首行缩进')], ['spaced', msg('段间留白')]]} onChange={(paragraph) => set({ paragraph })} />
            </Field>
            <Field label={msg('两端对齐')}><Switch label={msg('两端对齐')} checked={options.justify} onChange={(justify) => set({ justify })} /></Field>
            <Field label={msg('链接用颜色标出')}><Switch label={msg('链接用颜色标出')} checked={options.coloredLinks} onChange={(coloredLinks) => set({ coloredLinks })} /></Field>
          </section>
          <section>
            <h3>{msg('页面元素')}</h3>
            <Field label={msg('目录##PDF')}><Switch label={msg('目录##PDF')} checked={options.toc} onChange={(toc) => set({ toc })} /></Field>
            {options.toc && (
              <Field label={msg('目录层级')}>
                <Slider label={msg('目录层级')} value={options.tocDepth} min={1} max={6} step={1} format={(v) => msg`${v} 级`} onChange={(tocDepth) => set({ tocDepth })} />
              </Field>
            )}
            <Field label={msg('页眉（从第二页起）')}><Switch label={msg('页眉')} checked={options.header} onChange={(header) => set({ header })} /></Field>
            <Field label={msg('页码')}>
              <Segmented label={msg('页码')} value={options.pageNumber} options={[['total', '1 / 9'], ['plain', '1'], ['none', msg('无')]]} onChange={(pageNumber) => set({ pageNumber })} />
            </Field>
          </section>
          {result && result.issues.length > 0 && (
            <section className="pdf-issues">
              <h3>{msg`需要留意（${result.issues.length}）`}</h3>
              <ul>
                {result.issues.slice(0, 30).map((i, k) => (
                  <li key={k}>
                    <button type="button" onClick={() => { onClose(); onJump(i.offset) }}>
                      {i.kind === 'math' ? msg('公式：') : ''}{i.message}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <button type="button" className="link" onClick={() => set({ fontSize: 0, lineHeight: 0, paragraph: 'auto', margin: { top: 25, bottom: 23, left: 26, right: 26 }, paper: 'a4', landscape: false, justify: true })}>
            {msg('恢复默认版式')}
          </button>
          {doc?.url === null && !tabs.active?.session.hasFolder && <p className="hint">{msg('本地图片需要先授权文档所在的文件夹才会出现在 PDF 里。')}</p>}
        </aside>
      </div>
    </div>
  )
}
