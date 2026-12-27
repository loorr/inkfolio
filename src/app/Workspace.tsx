import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { OutlineItem } from '../core/outline'
import { DocumentParser, parseDocument, type ParsedDoc } from '../core/parse'
import { interleave } from '../core/bilingual'
import { Editor } from '../editor/view'
import { readUrl } from '../platform/files'
import { setPrefs, usePrefs, type Mode } from '../platform/prefs'
import { Preview, type PreviewHost } from '../preview/view'
import { appUrl, session, useSession } from './session'
import { translation, useTranslation } from './translation'
import { SelectionTranslator } from './SelectionTranslator'
import { Outline } from './Outline'
import { Icon } from './ui'

/** 供工具栏和对话框调用的句柄。 */
export interface WorkspaceApi {
  editor(): Editor | null
  preview(): Preview | null
  parsed(): ParsedDoc
  jumpToSource(offset: number): void
  /** 切换模式，并停在同一处 */
  setMode(mode: Mode): void
}

const blobs = new Map<string, string>()

/** 图片地址 → 能显示的地址。读不到时说明原因，并给出可行的下一步。 */
export async function resolveImage(src: string, remote: boolean): ReturnType<PreviewHost['resolveImage']> {
  if (/^(data:|blob:)/i.test(src)) return { url: src }
  if (/^https?:/i.test(src)) return remote ? { url: src } : { blocked: '已关闭网络图片，点击允许', action: 'remote' }
  const { doc } = session.state
  if (/^file:/i.test(src)) return { url: src }
  if (doc?.url) return { url: new URL(src.replace(/\\/g, '/'), doc.url).href }
  if (!src) return { blocked: '图片地址为空' }
  const key = `${doc?.id}\n${src}`
  if (!blobs.has(key)) {
    const file = await session.sibling(src)
    if (!file) return session.hasFolder ? { blocked: '图片没有找到' } : { blocked: '点击授权文档所在的文件夹', action: 'folder' }
    blobs.set(key, URL.createObjectURL(file))
  }
  return { url: blobs.get(key)! }
}

/** 导出 PDF 时取图片的原始字节。 */
export async function loadImageBytes(src: string): Promise<Uint8Array | null> {
  const r = await resolveImage(src, true)
  if (!('url' in r)) return null
  let bytes: Uint8Array | null = null
  try {
    bytes = await readUrl(r.url)
  } catch {
    // 没有跨域许可的网络图片拿不到字节。
    return null
  }
  const { sniffImage } = await import('../pdf/image-info')
  if (sniffImage(bytes)) return bytes
  // AVIF、BMP、ICO 等排版引擎不认识的格式，转成 PNG。
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  } catch {
    return null
  }
}

export function Workspace({ api }: { api: React.RefObject<WorkspaceApi | null> }) {
  const prefs = usePrefs()
  const s = useSession()
  const tr = useTranslation()
  const scroller = useRef<HTMLDivElement>(null)
  const editorHost = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const preview = useRef<Preview | null>(null)
  const editor = useRef<Editor | null>(null)
  // 用 useState 的惰性初值：写成 useRef(new …) 会在每次重绘时重新创建，解析缓存就白费了。
  const [parsers] = useState(() => ({ source: new DocumentParser(), target: new DocumentParser() }))
  const parsed = useRef<ParsedDoc | null>(null)
  /** 正在主动滚动的一侧；另一侧只跟随，避免互相推动 */
  const driver = useRef<'editor' | 'preview'>('preview')
  const [outline, setOutline] = useState<OutlineItem[]>([])
  const [active, setActive] = useState(-1)
  const [cursor, setCursor] = useState({ line: 1, column: 1, selected: 0 })
  const [mathErrors, setMathErrors] = useState(0)
  const mode = tr.view === 'both' ? 'read' : prefs.mode
  const live = useRef({ prefs, mode, view: tr.view })
  live.current = { prefs, mode, view: tr.view }

  const activeText = tr.view === 'target' && tr.text !== null ? tr.text : s.text

  const host = useMemo<PreviewHost>(
    () => ({
      resolveImage: (src) => resolveImage(src, live.current.prefs.remoteImages),
      openLink(href, newTab) {
        const { doc } = session.state
        if (/^(https?|mailto|tel):/i.test(href)) return void window.open(href, '_blank', 'noopener,noreferrer')
        const base = doc?.url
        const target = /^file:/i.test(href) ? href : base ? new URL(href.replace(/\\/g, '/'), base).href : null
        if (target) {
          const isDoc = /\.(md|markdown|mdown|mkd)$/i.test(target.split(/[?#]/)[0])
          const url = isDoc ? new URL(appUrl(target), location.href).href : target
          if (newTab || !isDoc) void chrome.tabs.create({ url })
          else if (!session.dirty || confirm('当前文档有未保存的修改，确定要离开吗？（草稿会保留）')) void session.saveDraft().then(() => (location.href = url))
          return
        }
        void session.sibling(href).then((file) => (file ? session.toast('从文件夹里打开的文档暂不支持跳到另一篇，请直接打开它') : session.toast('不知道这篇文档的位置，无法打开相对链接', 'error')))
      },
      toggleTask(offset, checked) {
        const text = editor.current?.text ?? ''
        const m = /^((?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(text.slice(offset, offset + 40))
        if (!m || live.current.view === 'both') return
        const at = offset + m[1].length + 1
        editor.current?.edit({ from: at, to: at + 1, insert: checked ? 'x' : ' ' })
      },
      jumpToSource(offset) {
        if (live.current.mode === 'read') setPrefs({ mode: 'split' })
        requestAnimationFrame(() => editor.current?.selectAt(offset))
      },
      allowImages(action) {
        if (action === 'remote') setPrefs({ remoteImages: true })
        else void session.authorizeFolder(false)
      },
    }),
    [],
  )

  // 切换模式前后停在同一处源码。
  const last = useRef({ mode, line: 0 })
  const remember = useCallback(() => {
    const m = last.current.mode
    if (m === 'edit') last.current.line = editor.current?.topLine() ?? 0
    else last.current.line = driver.current === 'editor' && m === 'split' ? (editor.current?.topLine() ?? 0) : (preview.current?.topLine() ?? 0)
  }, [])
  // 预览区和编辑器各建一次，模式切换只改显示方式，内容、光标、撤销历史都留着。
  // 必须用 layout effect，且排在下面“换内容”之前：第一次载入时编辑器要先存在。
  useLayoutEffect(() => {
    const p = new Preview(scroller.current!, host)
    p.onOutline = setOutline
    p.onErrors = setMathErrors
    preview.current = p
    const e = new Editor(
      editorHost.current!,
      '',
      {
        onChange: (text) => (live.current.view === 'target' ? translation.edit(text) : session.edit(text)),
        onScroll: () => {
          if (driver.current === 'editor' && live.current.mode === 'split' && live.current.prefs.syncScroll) p.scrollToLine(e.topLine())
        },
        onCursor: (line, column, selected) => setCursor({ line, column, selected }),
      },
      { lineNumbers: live.current.prefs.lineNumbers },
    )
    editor.current = e
    // 正在看译文时，编辑器里不是原文，切回去时会重新载入。
    session.onReplace = (text) => { if (live.current.view !== 'target') e.replace(text) }
    api.current = {
      editor: () => editor.current,
      preview: () => preview.current,
      parsed: () => parsed.current ?? parseDocument(''),
      jumpToSource: host.jumpToSource,
      setMode: (mode) => {
        remember()
        setPrefs({ mode })
      },
    }
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        setActive(p.activeHeading())
        if (driver.current === 'preview' && live.current.mode === 'split' && live.current.prefs.syncScroll) e.scrollToLine(p.topLine())
      })
    }
    const sc = scroller.current!
    sc.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      sc.removeEventListener('scroll', onScroll)
      p.destroy()
      e.view.destroy()
      session.onReplace = undefined
      api.current = null
    }
  }, [api, host, remember])

  // 打开新文件或切换原文/译文时，编辑器换内容。
  const shown = useRef('')
  useLayoutEffect(() => {
    const key = `${s.revision}:${tr.view === 'target' ? 'target' : 'source'}`
    if (shown.current === key) return
    const fresh = shown.current.split(':')[0] !== String(s.revision)
    shown.current = key
    editor.current?.show(tr.view === 'target' ? 'target' : 'source', tr.view === 'target' ? (tr.text ?? '') : s.text, fresh)
    if (fresh) {
      scroller.current!.scrollTop = 0
      const hash = location.hash.slice(1)
      if (hash) setTimeout(() => preview.current?.gotoAnchor(hash), 60)
    }
  }, [s.revision, s.text, tr.view, tr.text])

  // 译文由翻译过程更新时，同步到编辑器。
  useEffect(() => {
    if (tr.view === 'target' && tr.text !== null && editor.current && editor.current.text !== tr.text) editor.current.replace(tr.text)
  }, [tr.view, tr.text])

  useEffect(() => editor.current?.setLocked(tr.view === 'target' && tr.running), [tr.view, tr.running, s.revision])

  // 渲染：短文档几乎即时，长文档按上次耗时自动放缓。
  const cost = useRef(0)
  useEffect(() => {
    const run = () => {
      const t = performance.now()
      const { source, target } = parsers
      const doc = tr.view === 'both' && tr.text !== null ? interleave(source.parse(s.text), target.parse(tr.text)) : (tr.view === 'target' ? target : source).parse(activeText)
      parsed.current = doc
      if (mode !== 'edit') preview.current?.update(doc)
      cost.current = performance.now() - t
    }
    const wait = cost.current < 12 ? 0 : Math.min(600, cost.current * 4)
    if (!wait) return run()
    const id = setTimeout(run, wait)
    return () => clearTimeout(id)
  }, [activeText, tr.view, s.text, tr.text, mode, parsers])

  useEffect(() => preview.current?.setBreaks(prefs.breaks), [prefs.breaks])
  useEffect(() => editor.current?.setLineNumbers(prefs.lineNumbers), [prefs.lineNumbers])
  useEffect(() => preview.current?.refreshImages(), [prefs.remoteImages, s.imageEpoch])

  useLayoutEffect(() => {
    if (last.current.mode === mode) return
    const line = last.current.line
    last.current.mode = mode
    editor.current?.view.requestMeasure()
    requestAnimationFrame(() => {
      if (mode !== 'edit') preview.current?.scrollToLine(line)
      if (mode !== 'read') editor.current?.scrollToLine(line)
      if (mode === 'edit') editor.current?.focus()
    })
  }, [mode])

  const drag = (which: 'split' | 'outline') => (e: React.PointerEvent) => {
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const box = body.current!.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      if (which === 'split') setPrefs({ split: Math.min(0.8, Math.max(0.2, (ev.clientX - box.left) / box.width)) })
      else setPrefs({ outlineWidth: Math.min(480, Math.max(160, ev.clientX)) })
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      editor.current?.view.requestMeasure()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const nudge = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0
    if (d) setPrefs({ split: Math.min(0.8, Math.max(0.2, prefs.split + d)) })
  }

  const drive = (side: 'editor' | 'preview') => () => void (driver.current = side)
  const counts = useMemo(() => {
    const t = activeText
    return { chars: (t.match(/\p{Script=Han}/gu)?.length ?? 0) + (t.match(/[A-Za-z0-9]+/g)?.length ?? 0) }
  }, [activeText])

  return (
    <div className={`workspace mode-${mode}`} style={{ '--outline-w': `${prefs.outlineWidth}px`, '--split': `${prefs.split * 100}%` } as React.CSSProperties}>
      {prefs.outline && mode !== 'edit' && (
        <>
          <Outline items={outline} active={active} onPick={(o) => {
            driver.current = 'preview'
            preview.current?.scrollToLine(o.line)
            if (mode === 'split') editor.current?.scrollToLine(o.line)
          }} />
          <div className="grip outline-grip" onPointerDown={drag('outline')} aria-hidden="true" />
        </>
      )}
      <div className="panes" ref={body}>
        <div className="pane pane-editor" ref={editorHost} style={{ fontSize: prefs.editorFontSize }} onWheel={drive('editor')} onPointerDown={drive('editor')} onKeyDown={drive('editor')} onTouchStart={drive('editor')} />
        <div className="grip split-grip" role="separator" aria-orientation="vertical" aria-label="调整左右宽度" aria-valuenow={Math.round(prefs.split * 100)} tabIndex={mode === 'split' ? 0 : -1} onPointerDown={drag('split')} onKeyDown={nudge} onDoubleClick={() => setPrefs({ split: 0.5 })} />
        <div
          className={`pane pane-preview font-${prefs.font}`}
          ref={scroller}
          tabIndex={0}
          onWheel={drive('preview')}
          onPointerDown={drive('preview')}
          onKeyDown={drive('preview')}
          onTouchStart={drive('preview')}
          style={{ '--page-w': `${prefs.pageWidth}px`, '--doc-size': `${prefs.fontSize}px`, '--doc-line': prefs.lineHeight, '--doc-zoom': prefs.zoom } as React.CSSProperties}
        />
      </div>
      <SelectionTranslator scope={scroller} />
      <div className="status" role="status">
        {mathErrors > 0 && (
          <button type="button" className="status-warn" onClick={() => scroller.current?.querySelector('.math-error')?.scrollIntoView({ block: 'center' })}>
            <Icon name="more" size={12} /> {mathErrors} 个公式有误
          </button>
        )}
        <span>{counts.chars.toLocaleString()} 字</span>
        {mode !== 'read' && (
          <span>
            第 {cursor.line} 行，第 {cursor.column} 列{cursor.selected ? `，选中 ${cursor.selected}` : ''}
          </span>
        )}
      </div>
    </div>
  )
}
