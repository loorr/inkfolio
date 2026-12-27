import { useCallback, useEffect, useRef, useState } from 'react'
import { classify, countText } from '../core/language'
import { loadConfig, missing } from '../translate/config'
import { translateText } from '../translate/run'
import { session } from './session'
import { translation } from './translation'
import { Icon, Tool } from './ui'

interface Box {
  text: string
  x: number
  y: number
  /** 只有按钮，还没有开始 */
  idle: boolean
  busy: boolean
  result: string
  error: string
}

/** 选中内容的文字；公式取它的 LaTeX 源码，而不是屏幕上重复的两份。 */
export function selectedText(sel: Selection): string {
  const box = document.createElement('div')
  for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents())
  box.querySelectorAll('.katex').forEach((k) => k.replaceWith(`$${k.querySelector('annotation')?.textContent?.trim() ?? ''}$`))
  box.querySelectorAll('button, .code-lang').forEach((b) => b.remove())
  box.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, tr, pre, blockquote, div').forEach((b) => b.append('\n'))
  box.querySelectorAll('td, th').forEach((b) => b.append(' '))
  return (box.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim()
}

let trigger: (() => boolean) | null = null
/** 快捷键用：有选中文字就翻译它，返回 false 表示没有选中。 */
export const translateSelection = () => trigger?.() ?? false

export function SelectionTranslator({ scope }: { scope: React.RefObject<HTMLElement | null> }) {
  const [box, setBox] = useState<Box | null>(null)
  const abort = useRef<AbortController | null>(null)
  const self = useRef<HTMLDivElement>(null)

  const read = useCallback((): Box | null => {
    const sel = getSelection()
    if (!sel || sel.isCollapsed || !scope.current?.contains(sel.anchorNode) || !scope.current.contains(sel.focusNode)) return null
    const text = selectedText(sel)
    if (!/\p{L}/u.test(text) || text.length > 20_000) return null
    const r = sel.getRangeAt(sel.rangeCount - 1).getBoundingClientRect()
    return { text, x: Math.min(innerWidth - 60, Math.max(12, r.left + r.width / 2)), y: Math.min(innerHeight - 60, r.bottom + 8), idle: true, busy: false, result: '', error: '' }
  }, [scope])

  const run = useCallback(async (b: Box) => {
    abort.current?.abort()
    const config = await loadConfig()
    if (missing(config)) {
      setBox(null)
      session.set({ dialog: 'translate' })
      return session.toast('先设置一个翻译服务')
    }
    const { han, words } = countText(b.text)
    const target = config.target === 'auto' ? (classify(han, words).lang === 'zh' ? 'en' : 'zh') : config.target
    const mine = new AbortController()
    abort.current = mine
    setBox({ ...b, idle: false, busy: true })
    try {
      if (!(await translation.allow(config))) throw new Error('没有得到访问翻译服务的许可')
      const result = await translateText(b.text, config, target, mine.signal, { title: session.state.doc?.name ?? '' })
      if (abort.current === mine) setBox((x) => x && { ...x, busy: false, result })
    } catch (e) {
      if (abort.current === mine && (e as Error).name !== 'AbortError') setBox((x) => x && { ...x, busy: false, error: (e as Error).message })
    }
  }, [])

  const close = useCallback(() => {
    abort.current?.abort()
    abort.current = null
    setBox(null)
  }, [])

  useEffect(() => {
    trigger = () => {
      const b = read()
      if (b) void run(b)
      return !!b
    }
    const up = (e: PointerEvent) => {
      if (self.current?.contains(e.target as Node)) return
      // 等浏览器更新完选区再读。
      setTimeout(() => {
        const b = read()
        setBox((old) => b ?? (old?.idle ? null : old))
      })
    }
    const down = (e: PointerEvent) => !self.current?.contains(e.target as Node) && close()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close()
    addEventListener('pointerup', up)
    addEventListener('pointerdown', down)
    addEventListener('keydown', key)
    return () => {
      trigger = null
      removeEventListener('pointerup', up)
      removeEventListener('pointerdown', down)
      removeEventListener('keydown', key)
      abort.current?.abort()
    }
  }, [read, run, close])

  if (!box) return null
  if (box.idle)
    return (
      <div ref={self} className="sel-button" style={{ left: box.x, top: box.y }}>
        <button type="button" onClick={() => void run(box)}><Icon name="translate" size={15} /> 翻译</button>
      </div>
    )
  return (
    <div ref={self} className="sel-box" role="dialog" aria-label="翻译选中的文字" style={{ left: Math.min(box.x, innerWidth - 220), top: Math.min(box.y, innerHeight * 0.62) }}>
      {box.busy && <p className="hint">翻译中…</p>}
      {box.error && <p className="bad">{box.error}</p>}
      {box.result && <div className="sel-result">{box.result}</div>}
      <footer>
        {box.result && <button type="button" onClick={() => void navigator.clipboard.writeText(box.result).then(() => session.toast('已复制译文'))}>复制</button>}
        {box.error && <button type="button" onClick={() => session.set({ dialog: 'translate' })}>翻译设置</button>}
        <Tool icon="close" label="关闭" onClick={close} />
      </footer>
    </div>
  )
}
