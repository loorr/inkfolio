/**
 * KaTeX 语法树 → Typst 数学代码。
 *
 * 为什么从 KaTeX 的语法树出发，而不是另找一个 LaTeX→Typst 转换器：
 * 阅读模式和 PDF 用同一个解析器，宏展开、错误判定、支持的命令完全一致；
 * 遇到没有处理的节点会抛出 UnsupportedMath，不会悄悄排错公式。
 */
import katex from 'katex'
import symbols from './katex-symbols.json'
import { cssColorToHex } from './css-colors'
import { katexOptions } from './katex'
import { msg } from '../platform/i18n'

// KaTeX 的 __parse 没有公开类型；节点形状见 katex/src/types/nodes.ts。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any

export class UnsupportedMath extends Error {}

export interface TypstMath {
  /** 公式主体，不含两侧的 `$`。 */
  body: string
  /** 整个公式的编号内容（\tag 或 equation 环境的自动编号）。 */
  tag: string | null
  /** 顶层是多行对齐，允许跨页断开。 */
  multiline: boolean
  /** 可以改成行内断行来处理超宽的单行公式。 */
  breakable: boolean
}

export interface ConvertOptions {
  display: boolean
  /** 前置的宏定义 */
  prefix?: string
  /** 取下一个自动编号；equation / align 等环境使用。 */
  nextNumber?: () => number
}

const mathTable = symbols.math as Record<string, string>
const textTable = symbols.text as Record<string, string>

/** KaTeX 自带字体里的私有区字形，换成最接近的标准字符。 */
const PRIVATE: Record<string, string> = {
  '\ue010': '⩽\u0338', '\ue011': '≦\u0338', '\ue00c': '≨\ufe00', '\ue006': '∤', '\ue01a': '⊊\ufe00',
  '\ue017': '⫋\ufe00', '\ue00f': '⩾\u0338', '\ue00e': '≧\u0338', '\ue00d': '≩\ufe00', '\ue007': '∦',
  '\ue018': '⫆\u0338', '\ue01b': '⊋\ufe00', '\ue019': '⫌\ufe00', '\ue016': '⫅\u0338', '\ue020': '\u0338',
  '\ue131': 'ı', '\ue237': 'ȷ',
}

const CLASS: Record<string, string> = {
  mord: 'normal', mbin: 'binary', mrel: 'relation', mopen: 'opening', mclose: 'closing',
  mpunct: 'punctuation', minner: 'normal', mop: 'large',
}

const FAMILY: Record<string, string> = {
  bin: 'binary', rel: 'relation', open: 'opening', close: 'closing', punct: 'punctuation', inner: 'normal',
}

const ACCENT: Record<string, string> = {
  '\\hat': '\u0302', '\\widehat': '\u0302', '\\tilde': '\u0303', '\\widetilde': '\u0303', '\\bar': '\u0304',
  '\\breve': '\u0306', '\\dot': '\u0307', '\\ddot': '\u0308', '\\acute': '\u0301', '\\grave': '\u0300',
  '\\check': '\u030c', '\\widecheck': '\u030c', '\\vec': '\u20d7', '\\mathring': '\u030a',
  '\\overrightarrow': '\u20d7', '\\overleftarrow': '\u20d6', '\\overleftrightarrow': '\u20e1',
  '\\overleftharpoon': '\u20d0', '\\overrightharpoon': '\u20d1',
}

const TEXT_ACCENT: Record<string, string> = {
  "\\'": '\u0301', '\\`': '\u0300', '\\^': '\u0302', '\\~': '\u0303', '\\=': '\u0304', '\\u': '\u0306',
  '\\.': '\u0307', '\\"': '\u0308', '\\c': '\u0327', '\\r': '\u030a', '\\H': '\u030b', '\\v': '\u030c',
}

const ARROW: Record<string, string> = {
  xrightarrow: '→', xleftarrow: '←', xleftrightarrow: '↔', xRightarrow: '⇒', xLeftarrow: '⇐', xLeftrightarrow: '⇔',
  xhookrightarrow: '↪', xhookleftarrow: '↩', xmapsto: '↦', xrightharpoonup: '⇀', xrightharpoondown: '⇁',
  xleftharpoonup: '↼', xleftharpoondown: '↽', xrightleftharpoons: '⇌', xleftrightharpoons: '⇋',
  xtwoheadrightarrow: '↠', xtwoheadleftarrow: '↞', xlongequal: '=', xtofrom: '⇄',
  underrightarrow: '→', underleftarrow: '←', underleftrightarrow: '↔', Overrightarrow: '⇒',
  cdrightarrow: '→', cdleftarrow: '←', cdlongequal: '=',
}

const SIZES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.44, 1.728, 2.074, 2.488]
const BIG = [0, 1.2, 1.8, 2.4, 3]

const FONT: Record<string, (x: string) => string> = {
  mathrm: (x) => `upright(${x})`,
  textrm: (x) => `upright(${x})`,
  mathbf: (x) => `upright(bold(${x}))`,
  boldsymbol: (x) => `bold(${x})`,
  mathit: (x) => `italic(${x})`,
  mathnormal: (x) => x,
  mathbb: (x) => `bb(${x})`,
  mathcal: (x) => `cal(${x})`,
  mathscr: (x) => `scr(${x})`,
  mathfrak: (x) => `frak(${x})`,
  mathsf: (x) => `sans(upright(${x}))`,
  mathsfit: (x) => `sans(italic(${x}))`,
  mathtt: (x) => `mono(${x})`,
  main: (x) => `upright(${x})`,
}

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\u{20000}-\u{3ffff}]/u

export function typstString(text: string): string {
  return (
    '"' +
    // eslint-disable-next-line no-control-regex
    text.replace(/[\\"\u0000-\u001f\u007f]/g, (c) =>
      c === '\\' || c === '"' ? '\\' + c : `\\u{${c.charCodeAt(0).toString(16)}}`,
    ) +
    '"'
  )
}

function num(n: number): string {
  return String(Math.round(n * 10000) / 10000)
}

const UNIT_EM: Record<string, number> = {
  em: 1, ex: 0.431, mu: 1 / 18, pt: 0.1, bp: 0.1004, pc: 1.2, dd: 0.107, cc: 1.284, nd: 0.1067, nc: 1.28, sp: 0.1 / 65536,
  mm: 0.2845, cm: 2.845, in: 7.227, px: 0.075,
}

function em(m: { number: number; unit: string }): number {
  return m.number * (UNIT_EM[m.unit] ?? 1)
}

function symbolChar(node: Node): string {
  const table = node.mode === 'text' ? textTable : mathTable
  const ch = table[node.text] ?? mathTable[node.text] ?? textTable[node.text] ?? node.text
  if (ch.length > 1 && ch.startsWith('\\')) throw new UnsupportedMath(msg`没有字符对应 ${node.text}`)
  return PRIVATE[ch] ?? ch
}

/** 单个符号写成 Typst 数学模式里的记号。 */
function glyph(ch: string): string {
  switch (ch) {
    case '-': return '−'
    case '*': return '∗'
    case "'": return '′'
    case '`': return '‘'
    case ' ': return '#h(0.25em)'
    case '\u00a0': return '#h(0.25em)'
  }
  if (/^[A-Za-z0-9]$/.test(ch)) return ch
  // 裸写的括号类字符会被 Typst 当成要配对的定界符，一律转义。
  if (/^(?:[\x21-\x7e]|[\p{Ps}\p{Pe}⌊⌋⌈⌉⌜⌝⌞⌟])$/u.test(ch)) return '\\' + ch
  return ch
}

/** 拼接记号；只在两侧会粘成一个标识符时才加空格，避免 Typst 给文字两侧补空格。 */
function join(parts: string[]): string {
  let out = ''
  for (const part of parts) {
    if (!part) continue
    if (out && /[\p{ID_Continue}.\-]$/u.test(out) && /^[\p{ID_Continue}.\-(\[]/u.test(part)) {
      out += /[0-9]$/.test(out) && /^[0-9]$/.test(part) ? part : ' ' + part
    } else out += part
  }
  return out
}

/** 函数参数不能为空，也不能让开头被当成命名参数。 */
const arg = (code: string) => code || '""'

const PRIME = '\\prime'

class Converter {
  constructor(private options: ConvertOptions) {}

  list(nodes: Node[]): string {
    const parts: string[] = []
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      // \not 之类：否定斜线与后一个符号合成一个字符。
      if (this.isNegation(node) && i + 1 < nodes.length) {
        const next = this.bareSymbol(nodes[i + 1])
        if (next) {
          parts.push(`class("relation", ${glyph(next)}\u0338)`.replace(/([^\s(]+)\u0338/u, (_, c: string) => (c + '\u0338').normalize('NFC')))
          i++
          continue
        }
      }
      parts.push(this.node(node))
    }
    return join(parts)
  }

  private isNegation(node: Node): boolean {
    if (!node) return false
    if (node.type === 'htmlmathml') return node.mathml.length === 1 && this.isNegation(node.mathml[0])
    if (node.type === 'mclass' || node.type === 'ordgroup') return node.body.length === 1 && this.isNegation(node.body[0])
    return (node.type === 'textord' || node.type === 'mathord' || node.type === 'atom') && (node.text === '\u0338' || node.text === '\\@not')
  }

  private bareSymbol(node: Node): string | null {
    if (node.type === 'atom' || node.type === 'textord' || node.type === 'mathord') return symbolChar(node)
    if ((node.type === 'ordgroup' || node.type === 'mclass') && node.body.length === 1) return this.bareSymbol(node.body[0])
    return null
  }

  group(node: Node | null | undefined): string {
    if (!node) return ''
    return node.type === 'ordgroup' ? this.list(node.body) : this.node(node)
  }

  node(node: Node): string {
    switch (node.type) {
      case 'mathord':
      case 'textord': {
        const ch = symbolChar(node)
        if (node.mode === 'text') return typstString(ch)
        // KaTeX 的 textord 字母保持直立（例如 \char 或 ℏ 以外的普通字符）。
        if (node.type === 'textord' && /^[A-Za-zΑ-Ωα-ω]$/u.test(ch)) return `upright(${ch})`
        if (CJK.test(ch)) return typstString(ch)
        // 裸写的竖线在 TeX 里是普通原子，两侧不留关系符号的间距。
        if (/^[|∣∥‖]$/.test(ch)) return `class("normal", ${ch === '∣' ? '\\|' : ch === '∥' ? '‖' : glyph(ch)})`
        return glyph(ch)
      }
      case 'atom': {
        const ch = symbolChar(node)
        const cls = FAMILY[node.family]
        const g = glyph(ch)
        // 与 Unicode 默认类别不同的几处，显式写明，间距才会和 TeX 一致。
        if (/^[:!?|/<>[\]().∣∥⋅·⋯…⋮⋱⊥]$/u.test(ch) || (node.family === 'open' || node.family === 'close'))
          return `class(${typstString(cls)}, ${g})`
        return g
      }
      case 'ordgroup': {
        // TeX 的花括号组是一个 Ord 原子。空组常用来让后面的关系符号保留间距。
        if (!node.body.length) return 'zws'
        const inner = this.list(node.body)
        if (node.semisimple || node.body.length === 1) return inner
        return inner
      }
      case 'spacing':
        if (node.text === '\\nobreak' || node.text === '\\allowbreak') return ''
        return node.mode === 'text' ? '" "' : '#h(0.25em)'
      case 'kern':
        return `#h(${num(em(node.dimension))}em)`
      case 'supsub':
        return this.supsub(node)
      case 'genfrac':
        return this.genfrac(node)
      case 'sqrt':
        return node.index
          ? `root(${arg(this.group(node.index))}, ${arg(this.group(node.body))})`
          : `sqrt(${arg(this.group(node.body))})`
      case 'leftright': {
        const l = this.delim(node.left)
        const r = this.delim(node.right)
        const body = this.list(node.body)
        // 没有定界符的一侧放零宽原子，免得正文里的括号被当成定界符拉伸。
        return `lr(${join([l || 'zws', body, r || 'zws'])})`
      }
      case 'middle':
        return `mid(${this.delim(node.delim) || 'zws'})`
      case 'delimsizing': {
        const d = this.delim(node.delim)
        if (!d) return ''
        return `class(${typstString(CLASS[node.mclass])}, lr(size: #${BIG[node.size]}em, ${d}))`
      }
      case 'array':
        return this.array(node)
      case 'accent':
        return this.accent(node)
      case 'accentUnder': {
        const name = node.label.slice(1)
        if (name === 'undergroup') return `underparen(${arg(this.group(node.base))})`
        if (name === 'underlinesegment') return `underbracket(${arg(this.group(node.base))})`
        const mark = name === 'utilde' ? '~' : ARROW[name]
        if (!mark) throw new UnsupportedMath(node.label)
        const m = name === 'utilde' ? '∼' : mark
        return `attach(limits(${arg(this.group(node.base))}, inline: #true), b: stretch(${m}, size: #100%))`
      }
      case 'op':
      case 'operatorname':
        return this.op(node, node.limits && !!node.alwaysHandleSupSub)
      case 'text':
        return this.text(node)
      case 'font': {
        const wrap = FONT[node.font]
        if (!wrap) throw new UnsupportedMath(msg`字体 ${node.font}`)
        return wrap(arg(this.group(node.body)))
      }
      case 'styling': {
        const fn = { display: 'display', text: 'inline', script: 'script', scriptscript: 'sscript' }[node.style as string]
        const body = this.list(node.body)
        return body ? `${fn}(${body})` : ''
      }
      case 'sizing':
        return `text(size: #${SIZES[node.size - 1] ?? 1}em, ${arg(this.list(node.body))})`
      case 'color': {
        const hex = cssColorToHex(node.color)
        const body = arg(this.list(node.body))
        return hex ? `text(fill: #rgb("${hex}"), ${body})` : body
      }
      case 'overline':
        return `overline(${arg(this.group(node.body))})`
      case 'underline':
        return `underline(${arg(this.group(node.body))})`
      case 'horizBrace':
        return this.horizBrace(node, '')
      case 'xArrow': {
        const mark = ARROW[node.label.slice(1)] ?? ARROW[node.label.replace(/^\\+/, '')]
        if (!mark) throw new UnsupportedMath(node.label)
        const top = this.group(node.body)
        const below = this.group(node.below)
        const args = [
          `limits(stretch(${mark === '=' ? '\\=' : mark}, size: #(100% + 1.2em)), inline: #true)`,
          top && `t: #h(0.4em)${top}#h(0.4em)`,
          below && `b: #h(0.4em)${below}#h(0.4em)`,
        ].filter(Boolean)
        return top || below ? `class("relation", attach(${args.join(', ')}))` : `class("relation", stretch(${mark === '=' ? '\\=' : mark}, size: #2em))`
      }
      case 'mclass': {
        const body = arg(this.list(node.body))
        const cls = CLASS[node.mclass] ?? 'normal'
        // Typst 的 class 对多字符内容（如 \\bmod 的 mod）不加间距，这里按 TeX 的规则补上。
        if ((cls === 'binary' || cls === 'relation') && this.isWord(node.body))
          return `#h(${cls === 'binary' ? 0.2222 : 0.2778}em)${body}#h(${cls === 'binary' ? 0.2222 : 0.2778}em)`
        return `class(${typstString(cls)}, ${body})`
      }
      case 'htmlmathml':
        return this.list(node.mathml)
      case 'phantom':
        return `#hide($${arg(this.list(node.body))}$)`
      case 'vphantom':
        return `#box(width: 0pt, hide($${arg(this.group(node.body))}$))`
      case 'smash':
        return this.group(node.body)
      case 'lap': {
        const body = `$${arg(this.group(node.body))}$`
        const side = { llap: 'right', rlap: 'left', clap: 'center' }[node.alignment as string] ?? 'left'
        return `#mlap(${side}, ${body})`
      }
      case 'raisebox':
        return `#box(baseline: ${num(-em(node.dy))}em, $${arg(this.group(node.body))}$)`
      case 'vcenter':
      case 'hbox':
        return Array.isArray(node.body) ? this.list(node.body) : this.group(node.body)
      case 'rule': {
        const shift = node.shift ? em(node.shift) : 0
        const w = em(node.width)
        const h = em(node.height)
        if (w <= 0 || h <= 0) return ''
        return `#box(width: ${num(w)}em, height: ${num(h)}em, baseline: ${num(-shift)}em, fill: black)`
      }
      case 'enclose':
        return this.enclose(node)
      case 'pmb':
        return `bold(${arg(this.list(node.body))})`
      case 'mathchoice':
        return this.list(this.options.display ? node.display : node.text)
      case 'verb':
        return `#raw(${typstString(node.body)})`
      case 'href': {
        const body = this.list(node.body)
        return /^(https?|mailto):/i.test(node.href) ? `#link(${typstString(node.href)}, $${arg(body)}$)` : body
      }
      case 'html':
        return this.list(node.body)
      case 'cr':
        return ' \\ '
      case 'internal':
        return ''
      case 'cdlabel':
        return `script(${arg(this.group(node.label))})`
      case 'cdlabelparent':
        return this.group(node.fragment)
      default:
        throw new UnsupportedMath(msg`暂不支持 ${node.type}`)
    }
  }

  private delim(name: string): string {
    if (!name || name === '.') return ''
    if (name === '<' || name === '\\lt') return '\\⟨'
    if (name === '>' || name === '\\gt') return '\\⟩'
    const ch = mathTable[name] ?? name
    if (ch.length > 1 && ch.startsWith('\\')) throw new UnsupportedMath(msg`定界符 ${name}`)
    if (ch === '∣') return '\\|'
    if (ch === '∥') return '‖'
    return glyph(PRIVATE[ch] ?? ch)
  }

  private supsub(node: Node): string {
    const base = node.base
    let sup: string = node.sup ? this.script(node.sup) : ''
    const sub: string = node.sub ? this.script(node.sub) : ''
    if (base?.type === 'horizBrace') {
      const note = base.isOver ? sup : sub
      const code = this.horizBrace(base, note)
      const rest = base.isOver ? sub : sup
      return rest ? `attach(limits(${code}, inline: #true), ${base.isOver ? 'b' : 't'}: ${rest})` : code
    }
    let code: string
    if (!base) code = 'zws'
    else if (base.type === 'operatorname') {
      const wrapped = this.op(base, false)
      code = base.alwaysHandleSupSub || base.limits ? `limits(${wrapped}, inline: #${base.limits ? 'true' : 'false'})` : `scripts(${wrapped})`
    } else if (base.type === 'op') {
      const wrapped = this.op(base, false)
      if (base.limits) code = `limits(${wrapped}, inline: #${base.alwaysHandleSupSub ? 'true' : 'false'})`
      else code = `scripts(${wrapped})`
    } else code = `scripts(${arg(this.group(base))})`
    const args = [code]
    if (sup) {
      const primes = /^#primes\((\d+)\)/.exec(sup)
      if (primes) sup = `#math.primes(${primes[1]})` + sup.slice(primes[0].length)
      args.push(`t: ${sup}`)
    }
    if (sub) args.push(`b: ${sub}`)
    return args.length > 1 ? `attach(${args.join(', ')})` : code
  }

  /** 上下标内容；开头连续的 \prime 合成一个撇号元素。 */
  private script(node: Node): string {
    const nodes: Node[] = node.type === 'ordgroup' ? node.body : [node]
    let n = 0
    while (n < nodes.length && nodes[n].type === 'textord' && nodes[n].text === PRIME) n++
    if (!n) return arg(this.list(nodes))
    return `#primes(${n})` + this.list(nodes.slice(n))
  }

  private genfrac(node: Node): string {
    const a = arg(this.group(node.numer))
    const b = arg(this.group(node.denom))
    const l = node.leftDelim ? this.delim(node.leftDelim) : ''
    const r = node.rightDelim ? this.delim(node.rightDelim) : ''
    if (node.hasBarLine) {
      const f = `frac(${a}, ${b})`
      return l || r ? `lr(${l || 'zws'}${f}${r || 'zws'})` : f
    }
    if (l === '\\(' && r === '\\)') return `binom(${a}, ${b})`
    const stack = `mat(delim: #none, row-gap: #0.35em, ${a}; ${b})`
    return l || r ? `lr(${l || 'zws'}${stack}${r || 'zws'})` : stack
  }

  private op(node: Node, forceLimits: boolean): string {
    let code: string
    if (node.type === 'operatorname') {
      const plain = this.plainText(node.body)
      code = plain != null ? `op(${typstString(plain)})` : `op(upright(${arg(this.list(node.body))}))`
      // \\operatorname* 只在行间样式里把下标放到正下方，\\limits 才总是如此。
    } else if (node.symbol) {
      const ch = mathTable[node.name] ?? node.name
      if (ch.startsWith('\\')) throw new UnsupportedMath(node.name)
      code = ch
    } else if (node.body) {
      code = `op(${arg(this.list(node.body))})`
    } else {
      code = `op(${typstString(node.name.replace(/^\\/, ''))})`
    }
    return forceLimits ? `limits(${code}, inline: #true)` : code
  }

  /** 内容是不是由字母组成的词（例如 mod）。 */
  private isWord(nodes: Node[]): boolean {
    const only = nodes.length === 1 ? nodes[0] : null
    if (only?.type === 'font' || only?.type === 'text') return this.isWord(Array.isArray(only.body) ? only.body : [only.body])
    if (only?.type === 'ordgroup') return this.isWord(only.body)
    return nodes.length > 1 && this.plainText(nodes) != null
  }

  /** 纯字母的算子名合成一个字符串，得到正常的字距。 */
  private plainText(nodes: Node[]): string | null {
    let out = ''
    for (const n of nodes) {
      if ((n.type === 'mathord' || n.type === 'textord') && /^[A-Za-z0-9*\-]$/.test(n.text)) out += n.text
      else if (n.type === 'kern' && n.dimension.number > 0) out += '\u2009'
      else if (n.type === 'spacing') out += ' '
      else if (n.type === 'ordgroup') {
        const inner = this.plainText(n.body)
        if (inner == null) return null
        out += inner
      } else return null
    }
    return out || null
  }

  private horizBrace(node: Node, note: string): string {
    const kind = /brack/.test(node.label) ? 'bracket' : /paren|group/.test(node.label) ? 'paren' : 'brace'
    const fn = (node.isOver ? 'over' : 'under') + kind
    return `${fn}(${arg(this.group(node.base))}${note ? `, ${note}` : ''})`
  }

  private accent(node: Node): string {
    const base = arg(this.group(node.base))
    if (node.mode === 'text') {
      const mark = TEXT_ACCENT[node.label]
      const plain = this.textOf(node.base)
      if (mark && plain) return typstString((plain + mark).normalize('NFC'))
      if (node.label === '\\textcircled') return `#box(stroke: 0.5pt, radius: 50%, inset: 1pt, ${base})`
    }
    const name = node.label.slice(1)
    if (name === 'overgroup') return `overparen(${base})`
    if (name === 'overlinesegment') return `overbracket(${base})`
    if (name === 'Overrightarrow') return `attach(limits(${base}, inline: #true), t: stretch(⇒, size: #100%))`
    const mark = ACCENT[node.label]
    if (!mark) throw new UnsupportedMath(node.label)
    return `accent(${base}, "${mark}"${node.isStretchy ? '' : ', size: #0%'})`
  }

  private textOf(node: Node): string | null {
    if (node.type === 'ordgroup') {
      const parts = node.body.map((n: Node) => this.textOf(n))
      return parts.every((p: string | null) => p != null) ? parts.join('') : null
    }
    if (node.type === 'textord' || node.type === 'mathord') return symbolChar(node)
    return null
  }

  private text(node: Node): string {
    const style = (code: string, plain: string | null): string => {
      switch (node.font) {
        case '\\textbf': return plain && CJK.test(plain) ? `#text(weight: "bold", ${typstString(plain)})` : `bold(${code})`
        case '\\textit':
        case '\\emph': return plain && CJK.test(plain) ? code : `italic(${code})`
        case '\\textsf': return `sans(${code})`
        case '\\texttt': return `mono(${code})`
        default: return code
      }
    }
    const out: string[] = []
    let run = ''
    const flush = () => {
      if (run) out.push(style(typstString(run), run))
      run = ''
    }
    const walk = (nodes: Node[]) => {
      for (const n of nodes) {
        if (n.type === 'textord' || n.type === 'mathord' || n.type === 'atom') {
          if (n.mode === 'text') run += symbolChar(n)
          else { flush(); out.push(this.node(n)) }
        } else if (n.type === 'spacing') run += ' '
        else if (n.type === 'ordgroup') walk(n.body)
        else { flush(); out.push(this.node(n)) }
      }
    }
    walk(node.body)
    flush()
    return join(out)
  }

  private enclose(node: Node): string {
    const body = arg(this.group(node.body))
    const boxed = (extra: string) => `#mbox($${body}$${extra})`
    switch (node.label) {
      case '\\cancel': return `cancel(${body})`
      case '\\bcancel': return `cancel(inverted: #true, ${body})`
      case '\\xcancel': return `cancel(cross: #true, ${body})`
      case '\\sout': return `cancel(angle: #90deg, ${body})`
      case '\\fbox': return boxed('')
      case '\\colorbox':
      case '\\fcolorbox': {
        const bg = cssColorToHex(node.backgroundColor ?? '')
        const line = cssColorToHex(node.borderColor ?? '')
        return boxed(`, fill: ${bg ? `rgb("${bg}")` : 'none'}, stroke: ${line ? `0.5pt + rgb("${line}")` : node.label === '\\fcolorbox' ? '0.5pt' : 'none'}`)
      }
      default: throw new UnsupportedMath(node.label)
    }
  }

  private array(node: Node): string {
    const kind: string | undefined = node.colSeparationType
    const cols: { align: string }[] = (node.cols ?? []).filter((c: Node) => c.type === 'align')
    const width = Math.max(1, ...node.body.map((r: Node[]) => r.length))
    const alignOf = (i: number) => cols[i]?.align ?? (kind === 'align' || kind === 'alignat' ? (i % 2 ? 'l' : 'r') : 'c')
    const pairwise = kind === 'align' || kind === 'alignat'
    // align 类的列两两成对紧贴，对与对之间留空；其余按列间距处理。
    const gapped = pairwise && width > 2
    const rows = node.body.map((row: Node[]) => {
      const cells: string[] = []
      for (let i = 0; i < width; i++) {
        const cell = row[i] ? this.node(row[i]) : ''
        const a = alignOf(i)
        const lead = gapped && kind === 'align' && i > 0 && i % 2 === 0 ? '#h(1.6em)' : ''
        cells.push(a === 'l' ? `&${lead}${cell}` : a === 'r' ? `${lead}${cell}&` : lead + cell || '""')
      }
      return cells.join(', ')
    })
    const args = ['delim: #none']
    args.push(`column-gap: #${pairwise ? '0em' : kind === 'small' ? '0.5em' : '1em'}`)
    args.push(`row-gap: #${kind === 'small' ? '0.25em' : num((node.addJot ? 0.75 : 0.55) * (node.arraystretch || 1)) + 'em'}`)
    const vline: number[] = []
    let seen = 0
    for (const c of node.cols ?? []) {
      if (c.type === 'separator') vline.push(seen)
      else seen++
    }
    const hline = node.hLinesBeforeRow.map((h: boolean[], i: number) => (h.length ? i : -1)).filter((i: number) => i >= 0)
    const n = node.body.length
    const inner = (list: number[], max: number) => list.filter((i) => i > 0 && i < max)
    const v = inner(vline, width)
    const h = inner(hline, n)
    if (v.length || h.length) {
      const tuple = (l: number[]) => `(${l.join(', ')}${l.length ? ',' : ''})`
      args.push(`augment: #(vline: ${tuple(v)}, hline: ${tuple(h)}, stroke: 0.5pt)`)
    }
    const mat = `mat(${args.join(', ')}, ${rows.join('; ')})`
    // 四周的框线 mat 画不了，用外框补上。
    const sides = [
      vline.includes(0) && 'left', vline.includes(width) && 'right',
      hline.includes(0) && 'top', hline.includes(n) && 'bottom',
    ].filter(Boolean)
    if (sides.length) return `#mbox($${mat}$, inset: 0.4em, stroke: (${sides.map((s) => `${s}: 0.5pt`).join(', ')}))`
    return mat
  }

  /** 顶层的 align/gather 用 Typst 原生多行公式，关系符号间距最准，也允许跨页。 */
  topLevelLines(node: Node): { body: string; tag: string | null } | null {
    const kind = node.colSeparationType
    if (!['align', 'alignat', 'gather'].includes(kind)) return null
    if ((node.cols ?? []).some((c: Node) => c.type !== 'align')) return null
    if (node.hLinesBeforeRow.some((h: boolean[]) => h.length)) return null
    const tags: (string | null)[] = node.body.map((_: Node, i: number) => {
      const t = node.tags?.[i]
      if (Array.isArray(t)) return t.length ? this.list(t) : null
      return t === true && this.options.nextNumber ? typstString(`(${this.options.nextNumber()})`) : null
    })
    const single = node.body.length === 1
    const lines = node.body.map((row: Node[], i: number) => {
      const cells = row.map((cell, k) => {
        const code = this.node(cell)
        // Typst 的 & 交替改变对齐方向，第三列起需要多补一个 & 并留出列间距。
        return k > 0 && k % 2 === 0 ? `${code}` : code
      })
      let line = ''
      cells.forEach((c, k) => {
        if (k === 0) line += c
        else if (k % 2 === 1) line += '&' + c
        else line += (kind === 'align' ? '#h(2em)&' : '&') + c
      })
      if (!single && tags[i]) line += `#eqtag($${tags[i]}$)`
      return line
    })
    return { body: lines.join(' \\ '), tag: single ? tags[0] : null }
  }
}

export function katexToTypst(tex: string, options: ConvertOptions): TypstMath {
  const tree: Node[] = (katex as unknown as { __parse(t: string, o: object): Node[] }).__parse((options.prefix ?? '') + tex, katexOptions(tex, options.display))
  const c = new Converter(options)
  let nodes = tree
  let tag: string | null = null
  if (nodes.length === 1 && nodes[0].type === 'tag') {
    tag = c.list(nodes[0].tag)
    nodes = nodes[0].body
  }
  while (nodes.length === 1 && (nodes[0].type === 'ordgroup' || (options.display && nodes[0].type === 'styling' && nodes[0].style === 'display')))
    nodes = nodes[0].body
  if (options.display && nodes.length === 1 && nodes[0].type === 'array') {
    const lines = c.topLevelLines(nodes[0])
    if (lines) {
      const multiline = nodes[0].body.length > 1
      return { body: lines.body, tag: tag ?? lines.tag, multiline, breakable: !multiline }
    }
    // equation 环境：一个单元格的数组，外加自动编号。
    const arr = nodes[0]
    if (arr.tags && arr.body.length === 1 && arr.body[0].length === 1) {
      const t = arr.tags[0]
      const auto = Array.isArray(t) ? (t.length ? c.list(t) : null) : t === true && options.nextNumber ? typstString(`(${options.nextNumber()})`) : null
      return { body: c.node(arr.body[0][0]), tag: tag ?? auto, multiline: false, breakable: true }
    }
  }
  const body = c.list(nodes)
  const multiline = nodes.some((n) => n.type === 'cr')
  return { body: body || 'zws', tag, multiline, breakable: !multiline }
}

/** 所有公式共用的 Typst 辅助函数。 */
export const MATH_PRELUDE = `
#let mbox(body, inset: 0.3em, stroke: 0.5pt, fill: none) = box(inset: inset, outset: 0pt, stroke: stroke, fill: fill, body)
#let mlap(side, body) = box(width: 0pt, place(if side == right { right + bottom } else if side == center { center + bottom } else { left + bottom }, box(body)))
#let eqtag(body) = context {
  let w = measure(body).width
  let right = if type(page.margin) == dictionary { page.margin.at("right", default: 2.5cm) } else { 2.5cm }
  let edge = page.width - if type(right) == relative { right.length } else { right }
  box(width: 0pt, place(left + bottom, dx: edge.to-absolute() - here().position().x - w, box(body)))
}
`
