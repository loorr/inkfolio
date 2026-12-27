/**
 * micromark 数学语法扩展。
 *
 * 行内：$…$、$$…$$、\(…\)
 * 独立：$$…$$、\[…\]、裸写的 \begin{align}…\end{align}
 *
 * 与 remark-math 的差别：区分货币符号；支持反斜线定界符；开头行可以带内容；
 * 没有闭合的 $$ 不会吞掉后文（由调用方先扫描出合法的开头行）。
 */
import type { Code, Construct, Extension, State, TokenizeContext, Effects, Previous } from 'micromark-util-types'
import type { Extension as FromMarkdown } from 'mdast-util-from-markdown'

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    mathFlow: 'mathFlow'
    mathFlowValue: 'mathFlowValue'
    mathText: 'mathText'
    mathTextValue: 'mathTextValue'
    mathTextMark: 'mathTextMark'
  }
}

export interface Math {
  type: 'math'
  value: string
  data?: Record<string, unknown>
  position?: import('mdast').Node['position']
}
export interface InlineMath {
  type: 'inlineMath'
  value: string
  display: boolean
  data?: Record<string, unknown>
  position?: import('mdast').Node['position']
}
declare module 'mdast' {
  interface RootContentMap {
    math: Math
    inlineMath: InlineMath
  }
  interface PhrasingContentMap {
    inlineMath: InlineMath
  }
  interface BlockContentMap {
    math: Math
  }
}

const DOLLAR = 36
const BACKSLASH = 92
const eol = (c: Code) => c !== null && c < -2

export const MATH_ENV = /^\\begin\{(equation|align|gather|alignat|eqnarray|multline|CD)(\*?)\}/

/** $…$ 的内容是否像公式而不是金额。 */
export function looksLikeMath(content: string): boolean {
  if (!content.trim()) return false
  const padded = /^\s/.test(content) || /\s$/.test(content)
  if (padded) return /^\s[\s\S]*\s$/.test(content) && /[\\^_={}]/.test(content) && !/^\s*[\d,.]+\s/.test(content)
  // “$5涨到”“$100 和 ” 这类：数字开头、随后直接是中文，按金额处理。
  if (/^[\d,.]+\s*[\u4e00-\u9fff]/.test(content)) return false
  return true
}

const dollarText: Construct = {
  name: 'mathDollarText',
  previous: function (this: TokenizeContext, code: Code) {
    return code !== DOLLAR || this.events[this.events.length - 1]?.[1].type === 'characterEscape'
  } as Previous,
  tokenize(effects: Effects, ok: State, nok: State): State {
    let open = 0
    let close = 0
    let content = ''
    return start

    function start(code: Code) {
      effects.enter('mathText')
      return opening(code)
    }
    function opening(code: Code): State | undefined {
      if (code === DOLLAR) {
        effects.consume(code)
        open++
        return open > 2 ? nok : opening
      }
      if (code === null) return nok(code)
      effects.enter('mathTextValue')
      return inside(code)
    }
    function inside(code: Code): State | undefined {
      if (code === null) return nok(code)
      if (eol(code)) {
        effects.exit('mathTextValue')
        effects.enter('lineEnding')
        effects.consume(code)
        effects.exit('lineEnding')
        content += '\n'
        return afterEol
      }
      if (code === DOLLAR) {
        close = 0
        effects.exit('mathTextValue')
        effects.enter('mathTextMark')
        return closing(code)
      }
      content += code < 0 ? ' ' : String.fromCharCode(code)
      effects.consume(code)
      return code === BACKSLASH ? escaped : inside
    }
    function afterEol(code: Code): State | undefined {
      effects.enter('mathTextValue')
      return inside(code)
    }
    function escaped(code: Code): State | undefined {
      if (code === null || eol(code)) return inside(code)
      content += code < 0 ? ' ' : String.fromCharCode(code)
      effects.consume(code)
      return inside
    }
    function closing(code: Code): State | undefined {
      if (code === DOLLAR && close < open) {
        effects.consume(code)
        close++
        return closing
      }
      if (close !== open || code === DOLLAR) return nok(code)
      if (open === 1) {
        if (code !== null && code >= 48 && code <= 57) return nok(code)
        if (!looksLikeMath(content)) return nok(code)
      } else if (!content.trim()) return nok(code)
      effects.exit('mathTextMark')
      effects.exit('mathText')
      return ok(code)
    }
  },
}

/** \( … \)，以及出现在段落中间的 \[ … \]。 */
const backslashText: Construct = {
  name: 'mathBackslashText',
  tokenize(effects: Effects, ok: State, nok: State): State {
    let end = 0
    return start
    function start(code: Code) {
      effects.enter('mathText')
      effects.consume(code)
      return opener
    }
    function opener(code: Code): State | undefined {
      if (code === 40) end = 41
      else if (code === 91) end = 93
      else return nok(code)
      effects.consume(code)
      return begin
    }
    function begin(code: Code): State | undefined {
      if (code === null) return nok(code)
      effects.enter('mathTextValue')
      return inside(code)
    }
    function inside(code: Code): State | undefined {
      if (code === null) return nok(code)
      if (eol(code)) {
        effects.exit('mathTextValue')
        effects.enter('lineEnding')
        effects.consume(code)
        effects.exit('lineEnding')
        return begin
      }
      effects.consume(code)
      return code === BACKSLASH ? maybeEnd : inside
    }
    function maybeEnd(code: Code): State | undefined {
      if (code === null || eol(code)) return inside(code)
      effects.consume(code)
      if (code !== end) return inside
      effects.exit('mathTextValue')
      effects.exit('mathText')
      return ok
    }
  },
}

/**
 * 独立公式。`spans` 是预扫描得到的「起始行 → 结束行」，行号从 1 开始；
 * 不在表里的行一律不当公式开头，因此未闭合的 $$ 只影响它自己。
 */
function flow(spans: ReadonlyMap<number, number>): Construct {
  return {
    name: 'mathFlow',
    concrete: true,
    tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const self = this
      let last = 0
      return start
      function start(code: Code): State | undefined {
        const line = self.now().line
        const end = spans.get(line)
        if (end === undefined) return nok(code)
        last = end
        effects.enter('mathFlow')
        effects.enter('mathFlowValue')
        effects.consume(code)
        return self.interrupt ? probe : inside
      }
      // 打断段落时只需要确认“这里确实是公式开头”。
      function probe(code: Code): State | undefined {
        effects.exit('mathFlowValue')
        effects.exit('mathFlow')
        return ok(code)
      }
      function inside(code: Code): State | undefined {
        if (code === null || eol(code)) {
          effects.exit('mathFlowValue')
          return lineEnd(code)
        }
        effects.consume(code)
        return inside
      }
      function lineEnd(code: Code): State | undefined {
        if (code === null || self.now().line >= last) {
          effects.exit('mathFlow')
          return ok(code)
        }
        return effects.attempt(continuation, next, done)(code)
      }
      function next(code: Code): State | undefined {
        if (code === null || eol(code)) return lineEnd(code)
        effects.enter('mathFlowValue')
        return inside(code)
      }
      function done(code: Code): State | undefined {
        effects.exit('mathFlow')
        return ok(code)
      }
    },
  }
}

/** 换行后仍在同一个容器（引用、列表）里才继续。 */
const continuation: Construct = {
  partial: true,
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    return (code) => {
      if (code === null) return nok(code)
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      return (after) => (self.parser.lazy[self.now().line] ? nok(after) : ok(after))
    }
  },
}

export function mathSyntax(spans: ReadonlyMap<number, number>): Extension {
  const f = flow(spans)
  return { flow: { [DOLLAR]: f, [BACKSLASH]: f }, text: { [DOLLAR]: dollarText, [BACKSLASH]: backslashText } }
}

/** 去掉定界符，得到交给 KaTeX 的内容。 */
export function stripMath(raw: string): { value: string; display: boolean } {
  const t = raw.trim()
  if (t.startsWith('$$') && t.endsWith('$$') && t.length >= 4) return { value: t.slice(2, -2).trim(), display: true }
  if (t.startsWith('\\[')) return { value: t.slice(2, t.endsWith('\\]') ? -2 : undefined).trim(), display: true }
  if (t.startsWith('\\(')) return { value: t.slice(2, -2).trim(), display: false }
  if (t.startsWith('$')) return { value: t.slice(1, -1).trim(), display: false }
  return { value: t, display: true }
}

export function mathFromMarkdown(): FromMarkdown {
  return {
    enter: {
      mathFlow(token) {
        this.enter({ type: 'math', value: '' } as never, token)
      },
      mathText(token) {
        this.enter({ type: 'inlineMath', value: '', display: false } as never, token)
      },
    },
    exit: {
      mathFlow(token) {
        const node = this.stack[this.stack.length - 1] as unknown as Math
        node.value = stripMath(this.sliceSerialize(token)).value
        this.exit(token)
      },
      mathText(token) {
        const node = this.stack[this.stack.length - 1] as unknown as InlineMath
        Object.assign(node, stripMath(this.sliceSerialize(token)))
        this.exit(token)
      },
    },
  }
}
