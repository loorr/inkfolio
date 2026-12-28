import { useCallback, useEffect, useRef, useState } from 'react'
import { classify, countText } from '../core/language'
import { parseDocument } from '../core/parse'
import { isWord, sentenceAt } from '../core/sentence'
import type { Editor } from '../editor/view'
import { getPrefs } from '../platform/prefs'
import { downloadProgress, onDownload } from '../translate/builtin'
import { effective, loadConfig, missing, SERVICE_NAMES } from '../translate/config'
import { consentText, needsConsent, receiverOf, setConsent, type Receiver } from '../translate/consent'
import { translateDocument, translateText } from '../translate/run'
import { shell } from './shell'
import { allowService } from './translation'
import { Icon, Tool } from './ui'
import { GAP, msg } from '../platform/i18n'

interface Pick {
  text: string
  /** 选中的是一个词时，它所在的整句 */
  sentence: Pick | null
  /** 在编辑区里的位置；预览区里选中的没有 */
  range: { from: number; to: number } | null
}
interface Box {
  pick: Pick
  x: number
  y: number
  /** idle：只有按钮，还没有开始；ask：等用户同意把文字发给 ask 里的服务 */
  phase: 'idle' | 'ask' | 'busy' | 'done'
  ask?: Receiver
  result: string
  error: string
  service: string
}

const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, figcaption, blockquote, summary'

/** 选中内容的文字；公式取它的 LaTeX 源码，而不是屏幕上重复的两份。 */
function textOf(ranges: Range[]): string {
  const box = document.createElement('div')
  for (const r of ranges) box.append(r.cloneContents())
  box.querySelectorAll('.katex').forEach((k) => k.replaceWith(`$${k.querySelector('annotation')?.textContent?.trim() ?? ''}$`))
  box.querySelectorAll('button, .code-lang, svg').forEach((b) => b.remove())
  box.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, tr, pre, blockquote, div').forEach((b) => b.append('\n'))
  box.querySelectorAll('td, th').forEach((b) => b.append(' '))
  return (box.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/ ?\n[\s]*/g, '\n')
}
export const selectedText = (sel: Selection): string => textOf(Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i))).trim()

/** 预览区：选中的词所在的整句。 */
function sentenceAround(sel: Selection): Pick | null {
  const range = sel.getRangeAt(0)
  const start = range.startContainer
  const block = (start instanceof Element ? start : start.parentElement)?.closest(BLOCKS)
  if (!block) return null
  const all = document.createRange()
  all.selectNodeContents(block)
  const before = document.createRange()
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  const s = sentenceAt(textOf([all]), textOf([before]).length)
  return s && { text: s.text, sentence: null, range: null }
}

let trigger: (() => boolean) | null = null
/** 快捷键用：有选中文字就翻译它，返回 false 表示没有选中。 */
export const translateSelection = () => trigger?.() ?? false

export function SelectionTranslator({ preview, editor, title }: { preview: React.RefObject<HTMLElement | null>; editor: React.RefObject<Editor | null>; title: string }) {
  const [box, setBox] = useState<Box | null>(null)
  const [download, setDownload] = useState<number | null>(null)
  const abort = useRef<AbortController | null>(null)
  const self = useRef<HTMLDivElement>(null)

  useEffect(() => onDownload(() => setDownload(downloadProgress())), [])

  const read = useCallback((): Box | null => {
    const make = (pick: Pick, r: { left: number; right: number; bottom: number }): Box | null =>
      /\p{L}/u.test(pick.text) && pick.text.length <= 20_000
        ? { pick, x: Math.min(innerWidth - 60, Math.max(12, (r.left + r.right) / 2)), y: Math.min(innerHeight - 60, r.bottom + 8), phase: 'idle', result: '', error: '', service: '' }
        : null
    const e = editor.current
    if (e?.view.hasFocus) {
      const { from, to } = e.view.state.selection.main
      if (from === to) return null
      const doc = e.view.state.doc
      const text = doc.sliceString(from, to)
      let sentence: Pick | null = null
      const line = doc.lineAt(from)
      if (isWord(text) && to <= line.to) {
        const s = sentenceAt(line.text, from - line.from)
        if (s && s.text.length > text.length) sentence = { text: s.text, sentence: null, range: { from: line.from + s.from, to: line.from + s.to } }
      }
      const at = e.view.coordsAtPos(to) ?? { left: innerWidth / 2, right: innerWidth / 2, bottom: innerHeight / 3 }
      return make({ text, sentence, range: { from, to } }, at)
    }
    const sel = getSelection()
    if (!sel || sel.isCollapsed || !preview.current?.contains(sel.anchorNode) || !preview.current.contains(sel.focusNode)) return null
    const text = selectedText(sel)
    const around = isWord(text) ? sentenceAround(sel) : null
    return make({ text, sentence: around && around.text.length > text.length ? around : null, range: null }, sel.getRangeAt(sel.rangeCount - 1).getBoundingClientRect())
  }, [preview, editor])

  const run = useCallback(async (b: Box, agree?: Receiver) => {
    abort.current?.abort()
    const mine = new AbortController()
    abort.current = mine
    setBox({ ...b, phase: 'busy', result: '', error: '', ask: undefined })
    const finish = (patch: Partial<Box>) => abort.current === mine && setBox((x) => x && { ...x, phase: 'done', ...patch })
    try {
      const config = effective(await loadConfig())
      const lack = missing(config)
      if (lack) throw new Error(msg`${lack}。`)
      if (agree) await setConsent(agree, true)
      if (await needsConsent(config)) return finish({ phase: 'ask', ask: receiverOf(config)! })
      const { han, words } = countText(b.pick.text)
      const own = classify(han, words).lang
      // 选中的文字已经是目标语言时，译成另一种。
      const target = config.target === 'auto' || config.target === own ? (own === 'zh' ? 'en' : 'zh') : config.target
      if (!(await allowService(config))) throw new Error(msg('没有得到访问翻译服务的许可'))
      const { text, range } = b.pick
      let result: string
      if (range && /[*_`$[\]<>#|\\]|\n/.test(text)) {
        // 编辑区里带记号的源码：公式、链接和格式都要原样留着。
        const r = await translateDocument({ doc: parseDocument(text), fileName: title, config: { ...config, survey: false }, target, signal: mine.signal })
        if (r.stopped) throw r.stopped
        if (r.failures.length) throw new Error(r.failures[0].message)
        result = r.text
      } else result = await translateText(text, config, target, mine.signal, { title })
      finish({ result, service: SERVICE_NAMES[config.service] })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') finish({ error: (e as Error).message })
    }
  }, [title])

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
      const at = e.target as Node
      if (self.current?.contains(at)) return
      const inside = preview.current?.contains(at) || editor.current?.view.dom.contains(at)
      // 等浏览器更新完选区再读。
      setTimeout(() => {
        const how = getPrefs().pickTranslate
        const b = inside && how !== 'off' ? read() : null
        if (b && how === 'instant') void run(b)
        else setBox((old) => b ?? (old?.phase === 'idle' ? null : old))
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
  }, [read, run, close, preview, editor])

  if (!box) return null
  if (box.phase === 'idle')
    return (
      <div ref={self} className="sel-button" style={{ left: box.x, top: box.y }}>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void run(box)}><Icon name="translate" size={15} /> {msg('翻译')}</button>
      </div>
    )
  const { pick } = box
  const replace = () => {
    const e = editor.current
    if (!e || !pick.range || e.view.state.sliceDoc(pick.range.from, pick.range.to) !== pick.text) return shell.toast(msg('原文已经变了，没有替换'), 'error')
    e.edit({ ...pick.range, insert: box.result })
    close()
  }
  return (
    <div ref={self} className="sel-box" role="dialog" aria-label={msg('翻译选中的文字')} style={{ left: Math.max(222, Math.min(box.x, innerWidth - 222)), top: Math.min(box.y, innerHeight * 0.62) }}>
      {pick.text.length <= 300 && <p className="sel-source">{pick.text}</p>}
      {box.phase === 'busy' && <p className="hint">{download === null ? msg('翻译中…') : msg`第一次使用，正在下载语言包 ${Math.round(download * 100)}%`}</p>}
      {box.phase === 'ask' && box.ask && <p className="hint">{consentText(box.ask)}{GAP}{msg('同意后，以后发给它不再询问。')}</p>}
      {box.error && <p className="bad">{box.error}</p>}
      {box.result && <div className="sel-result">{box.result}</div>}
      <footer>
        {box.service && <small>{box.service}</small>}
        {box.phase === 'ask' && <button type="button" className="primary" onClick={() => void run(box, box.ask)}>{msg('同意并翻译')}</button>}
        {box.phase === 'done' && pick.sentence && <button type="button" onClick={() => void run({ ...box, pick: pick.sentence! })}>{msg('翻译整句')}</button>}
        {box.result && pick.range && <button type="button" onClick={replace}>{msg('替换原文')}</button>}
        {box.result && <button type="button" onClick={() => void navigator.clipboard.writeText(box.result).then(() => shell.toast(msg('已复制译文')))}>{msg('复制')}</button>}
        {box.error && <button type="button" onClick={() => shell.open('translate')}>{msg('翻译设置')}</button>}
        <Tool icon="close" label={msg('关闭')} onClick={close} />
      </footer>
    </div>
  )
}
