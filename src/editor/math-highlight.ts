/** 让 CodeMirror 的 Markdown 语法认识公式，并把公式内容按 LaTeX 着色。 */
import { StreamLanguage } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { parseMixed } from '@lezer/common'
import { styleTags, tags as t } from '@lezer/highlight'
import type { BlockContext, InlineContext, Line, MarkdownConfig } from '@lezer/markdown'
import { looksLikeMath, MATH_ENV } from '../core/math-syntax'

const latex = StreamLanguage.define(stex)

const DOLLAR = 36
const BACKSLASH = 92

function inlineEnd(cx: InlineContext, from: number, close: string): number {
  const text = cx.slice(from, cx.end)
  for (let i = 0; i <= text.length - close.length; i++) {
    if (text.startsWith(close, i)) return from + i
    if (text[i] === '\\') i++
  }
  return -1
}

export const mathMarkdown: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath' },
    { name: 'BlockMath', block: true },
    { name: 'MathContent' },
    { name: 'MathMark', style: t.processingInstruction },
  ],
  props: [styleTags({ 'MathContent/...': t.special(t.content) })],
  parseInline: [
    {
      name: 'InlineMath',
      before: 'Escape',
      parse(cx, next, pos) {
        let open = ''
        let close = ''
        if (next === DOLLAR) open = close = cx.char(pos + 1) === DOLLAR ? '$$' : '$'
        else if (next === BACKSLASH && cx.char(pos + 1) === 40) [open, close] = ['\\(', '\\)']
        else if (next === BACKSLASH && cx.char(pos + 1) === 91) [open, close] = ['\\[', '\\]']
        else return -1
        const from = pos + open.length
        const end = inlineEnd(cx, from, close)
        if (end < 0 || end === from) return -1
        const body = cx.slice(from, end)
        if (open === '$' && (!looksLikeMath(body) || /[0-9]/.test(cx.slice(end + 1, end + 2)))) return -1
        return cx.addElement(
          cx.elt('InlineMath', pos, end + close.length, [cx.elt('MathMark', pos, from), cx.elt('MathContent', from, end), cx.elt('MathMark', end, end + close.length)]),
        )
      },
    },
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      before: 'LinkReference',
      parse(cx: BlockContext, line: Line) {
        const rest = line.text.slice(line.pos)
        const env = MATH_ENV.exec(rest)
        const open = rest.startsWith('$$') ? '$$' : rest.startsWith('\\[') ? '\\[' : ''
        if (!open && !env) return false
        const close = open === '$$' ? '$$' : open ? '\\]' : `\\end{${env![1]}${env![2]}}`
        const start = cx.lineStart + line.pos
        const from = start + open.length
        // 同一行内闭合
        const same = rest.indexOf(close, open.length)
        if (same >= 0) {
          if (rest.slice(same + close.length).trim()) return false
          const end = cx.lineStart + line.pos + same
          cx.addElement(cx.elt('BlockMath', start, end + close.length, blockParts(cx, start, from, env ? end + close.length : end, end + close.length, !env)))
          cx.nextLine()
          return true
        }
        let last = cx.lineStart + line.text.length
        while (cx.nextLine()) {
          const k = line.text.indexOf(close)
          last = cx.lineStart + line.text.length
          if (k >= 0) {
            const end = cx.lineStart + k
            cx.addElement(cx.elt('BlockMath', start, end + close.length, blockParts(cx, start, from, env ? end + close.length : end, end + close.length, !env)))
            cx.nextLine()
            return true
          }
        }
        cx.addElement(cx.elt('BlockMath', start, last, blockParts(cx, start, from, last, last, !env)))
        return true
      },
    },
  ],
  wrap: parseMixed((node) => (node.name === 'MathContent' ? { parser: latex.parser } : null)),
}

function blockParts(cx: BlockContext, start: number, from: number, to: number, end: number, marks: boolean) {
  const out = []
  if (marks && from > start) out.push(cx.elt('MathMark', start, from))
  if (to > from) out.push(cx.elt('MathContent', from, to))
  if (marks && end > to) out.push(cx.elt('MathMark', to, end))
  return out
}
