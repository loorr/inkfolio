import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { Annotation, Compartment, EditorSelection, EditorState, type ChangeSpec } from '@codemirror/state'
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { mathMarkdown } from './math-highlight'
import { msg } from '../platform/i18n'

const PHRASES = {
  Find: msg('查找'), Replace: msg('替换为'), next: msg('下一个'), previous: msg('上一个'), all: msg('全选'), 'match case': msg('区分大小写'), regexp: msg('正则'), 'by word': msg('整词'),
  replace: msg('替换'), 'replace all': msg('全部替换'), close: msg('关闭'), 'current match': msg('当前匹配'), 'replaced $ matches': msg('已替换 $ 处'), 'replaced match on line $': msg('已替换第 $ 行'), 'on line': msg('在第'),
  'Go to line': msg('跳到行'), go: msg('跳转'),
}

const colors = HighlightStyle.define([
  { tag: t.heading, color: 'var(--ed-heading)', fontWeight: '600' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--ed-link)' },
  { tag: t.monospace, color: 'var(--ed-code)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: 'var(--ed-mark)' },
  { tag: t.quote, color: 'var(--ed-quote)' },
  { tag: t.special(t.content), color: 'var(--ed-math)' },
  { tag: [t.keyword, t.tagName, t.modifier, t.controlKeyword], color: 'var(--tk-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--tk-string)' },
  { tag: [t.number, t.bool, t.atom, t.null], color: 'var(--tk-number)' },
  { tag: t.comment, color: 'var(--tk-comment)' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: 'var(--tk-title)' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--tk-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--tk-attr)' },
  { tag: t.invalid, color: 'var(--danger)' },
])

/** 由程序整体替换内容（打开文件、恢复草稿），不算用户编辑。 */
const External = Annotation.define<boolean>()

export interface EditorEvents {
  onChange(text: string): void
  onScroll(): void
  onCursor?(line: number, column: number, selected: number): void
}

export class Editor {
  readonly view: EditorView
  private gutter = new Compartment()
  private lock = new Compartment()
  private locked = false

  constructor(parent: HTMLElement, text: string, private events: EditorEvents, options: { lineNumbers: boolean }) {
    this.view = new EditorView({ parent, state: this.makeState(text, options.lineNumbers) })
    this.view.scrollDOM.addEventListener('scroll', () => this.events.onScroll(), { passive: true })
  }

  private numbers = false
  private makeState(text: string, numbers: boolean): EditorState {
    this.numbers = numbers
    return EditorState.create({
      doc: text,
      extensions: [
        this.gutter.of(numbers ? lineNumbers() : []),
        this.lock.of(EditorState.readOnly.of(this.locked)),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        closeBrackets(),
        EditorView.lineWrapping,
        EditorState.allowMultipleSelections.of(true),
        EditorState.phrases.of(PHRASES),
        search({ top: true }),
        markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [mathMarkdown] }),
        syntaxHighlighting(colors),
        EditorView.contentAttributes.of({ 'aria-label': msg('Markdown 源码'), spellcheck: 'false' }),
        keymap.of([
          { key: 'Mod-b', run: (v) => wrap(v, '**') },
          { key: 'Mod-i', run: (v) => wrap(v, '*') },
          { key: 'Mod-Shift-m', run: (v) => wrap(v, '$') },
          { key: 'Mod-k', run: link },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) this.events.onChange(u.state.doc.toString())
          if (u.selectionSet || u.docChanged) {
            const main = u.state.selection.main
            const line = u.state.doc.lineAt(main.head)
            this.events.onCursor?.(line.number, main.head - line.from + 1, main.to - main.from)
          }
        }),
      ],
    })
  }

  get text(): string {
    return this.view.state.doc.toString()
  }

  private states = new Map<string, EditorState>()
  private current = ''

  /**
   * 切换到某一份内容（原文或译文）。各自保留撤销历史和光标。
   * fresh 表示重新打开了文件：旧历史作废，免得撤销到上一个文件的内容。
   */
  show(key: string, text: string, fresh = false): void {
    if (this.current) this.states.set(this.current, this.view.state)
    if (fresh) this.states.clear()
    const kept = this.states.get(key)
    this.current = key
    this.view.setState(kept && kept.doc.toString() === text ? kept : this.makeState(text, this.numbers))
    this.view.dispatch({ effects: this.lock.reconfigure(EditorState.readOnly.of(this.locked)) })
  }

  /** 译文正在生成时不让手工修改，免得被下一批结果冲掉。 */
  setLocked(locked: boolean): void {
    if (this.locked === locked) return
    this.locked = locked
    this.view.dispatch({ effects: this.lock.reconfigure(EditorState.readOnly.of(locked)) })
  }

  /** 替换内容但保留撤销历史，例如载入磁盘上的新版本。只提交差异部分，光标尽量不动。 */
  replace(text: string): void {
    const old = this.text
    if (old === text) return
    let a = 0
    while (a < old.length && a < text.length && old[a] === text[a]) a++
    let b = 0
    while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++
    this.view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, annotations: External.of(true) })
  }

  /** 由预览区发起的小改动（勾选任务），进入撤销历史。 */
  edit(changes: ChangeSpec): void {
    this.view.dispatch({ changes, userEvent: 'input' })
  }

  setLineNumbers(on: boolean): void {
    if (on === this.numbers) return
    this.numbers = on
    this.view.dispatch({ effects: this.gutter.reconfigure(on ? lineNumbers() : []) })
  }

  undo = () => undo(this.view)
  redo = () => redo(this.view)
  find = () => {
    this.view.focus()
    openSearchPanel(this.view)
  }
  focus = () => this.view.focus()

  selectAt(offset: number): void {
    const pos = Math.min(offset, this.view.state.doc.length)
    this.view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
    this.view.focus()
  }

  /** 视口顶部的源码行（从 0 开始，带小数）。 */
  topLine(): number {
    const v = this.view
    const y = v.scrollDOM.scrollTop - v.documentPadding.top
    const block = v.lineBlockAtHeight(Math.max(0, y))
    return v.state.doc.lineAt(block.from).number - 1 + Math.min(1, Math.max(0, (y - block.top) / Math.max(1, block.height)))
  }

  scrollToLine(line: number): void {
    const v = this.view
    const n = Math.min(v.state.doc.lines, Math.max(1, Math.floor(line) + 1))
    const block = v.lineBlockAt(v.state.doc.line(n).from)
    v.scrollDOM.scrollTop = line <= 0 ? 0 : block.top + v.documentPadding.top + (line - Math.floor(line)) * block.height
  }
}

function wrap(view: EditorView, mark: string): boolean {
  const { state } = view
  view.dispatch(
    state.changeByRange((r) => {
      const before = state.sliceDoc(r.from - mark.length, r.from)
      const after = state.sliceDoc(r.to, r.to + mark.length)
      if (before === mark && after === mark)
        return {
          changes: [{ from: r.from - mark.length, to: r.from }, { from: r.to, to: r.to + mark.length }],
          range: EditorSelection.range(r.from - mark.length, r.to - mark.length),
        }
      return {
        changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }],
        range: EditorSelection.range(r.from + mark.length, r.to + mark.length),
      }
    }),
    { userEvent: 'input', scrollIntoView: true },
  )
  return true
}

function link(view: EditorView): boolean {
  const r = view.state.selection.main
  const text = view.state.sliceDoc(r.from, r.to)
  const url = /^https?:\/\/\S+$/.test(text)
  const insert = url ? `[](${text})` : `[${text}]()`
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: EditorSelection.cursor(r.from + (url ? 1 : insert.length - 1)), userEvent: 'input' })
  return true
}
