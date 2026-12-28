/**
 * 段落 ⇄ 带记号的文字。
 *
 * 送去翻译的只有读者会读到的文字；公式、代码、网址、脚注编号等换成记号，强调和链接换成成对的记号。
 * 译文回来以后按记号还原，再重新解析一遍，确认结构和原文完全对应，才算翻译成功。
 */
import type { Nodes } from 'mdast'
import { softBreak } from '../core/softbreak'
import { msg } from '../platform/i18n'

export interface Token {
  /** 不成对的记号：整段原样保留 */
  void: boolean
  /** 原文里的写法；成对记号只有开头的部分 */
  open: string
  close: string
  /** 给翻译引擎看的内容提示 */
  label: string
  /** 行内 HTML 标签，前后顺序不能变 */
  html?: boolean
  /** 图片的替代文字单独翻译 */
  altId?: number
}

export type Piece = string | { t: number; k: 'open' | 'close' | 'void' }

export interface Encoded {
  pieces: Piece[]
  tokens: Token[]
}

const flat = (s: string) => s.replace(/\r?\n[ \t>]*/g, ' ')

/** slice 用来取节点在原文里的写法（位置相对于所在分段）。 */
export function encodeInline(nodes: Nodes[], slice: (from: number, to: number) => string): Encoded {
  const pieces: Piece[] = []
  const tokens: Token[] = []
  const text = (s: string) => {
    if (typeof pieces[pieces.length - 1] === 'string') pieces[pieces.length - 1] += s
    else pieces.push(s)
  }
  const raw = (n: Nodes) => flat(slice(n.position!.start.offset!, n.position!.end.offset!))
  const single = (source: string, label: string, extra: Partial<Token> = {}) => {
    pieces.push({ t: tokens.length, k: 'void' })
    tokens.push({ void: true, open: source, close: '', label, ...extra })
  }
  const pair = (n: Nodes & { children: Nodes[] }, open: string, close: string) => {
    const t = tokens.length
    tokens.push({ void: false, open, close, label: '' })
    pieces.push({ t, k: 'open' })
    walk(n.children)
    pieces.push({ t, k: 'close' })
  }
  const walk = (list: Nodes[]) => {
    for (const n of list) {
      switch (n.type) {
        case 'text':
          text(n.value)
          break
        case 'break':
          single('<br>', '')
          break
        case 'emphasis':
        case 'strong':
        case 'delete': {
          const kids = n.children
          if (!kids.length) single(raw(n), '')
          else pair(n, slice(n.position!.start.offset!, kids[0].position!.start.offset!), slice(kids[kids.length - 1].position!.end.offset!, n.position!.end.offset!))
          break
        }
        case 'link': {
          const loose = (n.data as { loose?: boolean } | undefined)?.loose
          const kids = n.children
          const only = kids.length === 1 && kids[0].type === 'text' ? kids[0].value : null
          // 网址本身就是文字时整体保留。
          if (!kids.length || (only !== null && !loose && !raw(n).startsWith('['))) single(raw(n), only ?? n.url)
          else if (loose) pair(n, '[', `](${n.url})`)
          else pair(n, '[', flat(slice(kids[kids.length - 1].position!.end.offset!, n.position!.end.offset!)))
          break
        }
        case 'linkReference':
          pair(n, '[', `][${n.label ?? n.identifier}]`)
          break
        case 'image': {
          const loose = (n.data as { loose?: boolean } | undefined)?.loose
          single(loose ? `![${n.alt ?? ''}](${n.url})` : raw(n), n.alt ?? '')
          break
        }
        case 'inlineCode':
          single(raw(n), n.value)
          break
        case 'inlineMath':
          single(raw(n), n.value)
          break
        case 'html':
          single(raw(n), '', { html: true })
          break
        default:
          single(raw(n), '')
      }
    }
  }
  walk(nodes)
  return { pieces: pieces.map((p) => (typeof p === 'string' ? softBreak(p, false)[0] : p)), tokens }
}

/** 供语言判断和计数用的纯文字。 */
export const plainOf = (pieces: Piece[]) => pieces.map((p) => (typeof p === 'string' ? p : p.k === 'void' ? ' ' : '')).join('').replace(/\s+/g, ' ').trim()

/** 记号齐全、成对、嵌套正确才返回 null，否则说明问题。 */
export function checkPieces(got: Piece[], tokens: Token[]): string | null {
  const seen = new Map<string, number>()
  const stack: number[] = []
  let html = -1
  for (const p of got) {
    if (typeof p === 'string') continue
    const token = tokens[p.t]
    if (!token || token.void !== (p.k === 'void')) return msg`多出不认识的记号 ${p.t + 1}`
    const key = p.k + p.t
    if (seen.has(key)) return msg`记号 ${p.t + 1} 重复出现`
    seen.set(key, 1)
    if (token.html) {
      if (p.t < html) return msg('HTML 标签的顺序变了')
      html = p.t
    }
    if (p.k === 'open') stack.push(p.t)
    else if (p.k === 'close' && stack.pop() !== p.t) return msg`记号 ${p.t + 1} 没有正确配对`
  }
  if (stack.length) return msg`记号 ${stack[0] + 1} 没有结束`
  const need = tokens.reduce((n, t) => n + (t.void ? 1 : 2), 0)
  return seen.size === need ? null : msg`少了 ${need - seen.size} 个记号`
}

/** 强调记号里侧不能有空格，挪到外面去；连续的文字合并。 */
export function tidy(pieces: Piece[]): Piece[] {
  const out: Piece[] = []
  const push = (p: Piece) => {
    if (typeof p === 'string') {
      if (!p) return
      if (typeof out[out.length - 1] === 'string') {
        out[out.length - 1] = (out[out.length - 1] as string) + p
        return
      }
    }
    out.push(p)
  }
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]
    if (typeof p === 'string') {
      const prev = out[out.length - 1]
      const next = pieces[i + 1]
      let s = p
      if (typeof prev === 'object' && prev.k === 'open') {
        const lead = /^\s+/.exec(s)?.[0]
        if (lead) {
          s = s.slice(lead.length)
          out.pop()
          push(' ')
          out.push(prev)
        }
      }
      if (typeof next === 'object' && next.k === 'close') {
        const tail = /\s+$/.exec(s)?.[0]
        if (tail) {
          push(s.slice(0, -tail.length))
          out.push(next)
          push(' ')
          i++
          continue
        }
      }
      push(s)
    } else push(p)
  }
  return out
}

const canonicalText = (s: string) => s.replace(/\s+/g, ' ')
/** 用于比较两段内容是否相同，与记号编号无关。 */
export const canonical = (e: Encoded) =>
  e.pieces
    .map((p) => (typeof p === 'string' ? canonicalText(p) : p.k === 'void' ? `\u0001${canonicalText(e.tokens[p.t].open)}\u0002` : p.k === 'open' ? '\u0003' + e.tokens[p.t].open.replace(/_/g, '*') : '\u0004' + e.tokens[p.t].close.replace(/_/g, '*')))
    .join('')
    .replace(/ +/g, ' ')
    .trim()

/** level 0：原样写回；1：把可能被当成语法的字符都转义；2：再在强调记号外侧补空格。 */
export function writeInline(pieces: Piece[], tokens: Token[], level: 0 | 1 | 2, cell: boolean): string {
  let out = ''
  pieces.forEach((p) => {
    if (typeof p === 'string') {
      let s = p.replace(/\s+/g, ' ')
      // 不转义 [：\[ 会被当成独立公式的开头，转义 ] 就足以让链接失效。
      if (level) s = s.replace(/[\\`*\]<>$~&#|]/g, '\\$&').replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
      else if (cell) s = s.replace(/\|/g, '\\|')
      out += s
      return
    }
    const t = tokens[p.t]
    if (p.k === 'void') out += t.open
    else if (p.k === 'open') out += (level === 2 && out && !/[\s*_~[(（]$/.test(out) ? ' ' : '') + t.open
    else out += t.close + (level === 2 ? ' ' : '')
  })
  out = out.trim()
  // 段首的列表、标题、引用记号。
  if (level) out = out.replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2').replace(/^([-+=])(?=[\s\-=]|$)/, '\\$1')
  return out
}

// ---- 各服务的写法 ----

export interface Codec {
  encode(e: Encoded): string
  decode(s: string): Piece[]
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#34': '"' }
const unescape = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, k: string) => ENTITIES[k.toLowerCase()] ?? (k[0] === '#' ? String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : +k.slice(1)) : all))

function decodeWith(s: string, pattern: RegExp, read: (m: RegExpMatchArray) => Piece, text: (s: string) => string): Piece[] {
  const out: Piece[] = []
  let last = 0
  for (const m of s.matchAll(pattern)) {
    if (m.index! > last) out.push(text(s.slice(last, m.index)))
    out.push(read(m))
    last = m.index! + m[0].length
  }
  if (last < s.length) out.push(text(s.slice(last)))
  return out.filter((p) => p !== '')
}

/** 大模型：<x1>提示</x1> 是原样保留的内容，<g2>…</g2> 是要翻译的强调或链接。 */
export const xmlCodec: Codec = {
  encode: ({ pieces, tokens }) =>
    pieces.map((p) => (typeof p === 'string' ? escape(p) : p.k === 'void' ? (tokens[p.t].label ? `<x${p.t + 1}>${escape(clip(tokens[p.t].label.replace(/\s+/g, ' '), 90))}</x${p.t + 1}>` : `<x${p.t + 1}/>`) : p.k === 'open' ? `<g${p.t + 1}>` : `</g${p.t + 1}>`)).join(''),
  decode: (s) =>
    decodeWith(s, /<x(\d+)\s*\/>|<x(\d+)>[\s\S]*?<\/x\2>|<g(\d+)>|<\/g(\d+)>/g, (m) => (m[1] || m[2] ? { t: +(m[1] ?? m[2]) - 1, k: 'void' } : m[3] ? { t: +m[3] - 1, k: 'open' } : { t: +m[4] - 1, k: 'close' }), unescape),
}

/** 谷歌云翻译：format=html，保留的内容放在 translate="no" 里。 */
export const htmlCodec: Codec = {
  encode: ({ pieces, tokens }) =>
    pieces.map((p) => (typeof p === 'string' ? escape(p) : p.k === 'void' ? `<span translate="no" id="x${p.t + 1}">${escape(clip(tokens[p.t].label.replace(/\s+/g, ' '), 40)) || '·'}</span>` : p.k === 'open' ? `<a id="g${p.t + 1}">` : '</a>')).join(''),
  decode(s) {
    const open: number[] = []
    return decodeWith(
      s, /<span\b[^>]*\bid\s*=\s*["']?x(\d+)["']?[^>]*>[\s\S]*?<\/span>|<a\b[^>]*\bid\s*=\s*["']?g(\d+)["']?[^>]*>|<\/a>/gi,
      (m) => {
        if (m[1]) return { t: +m[1] - 1, k: 'void' }
        if (m[2]) {
          open.push(+m[2] - 1)
          return { t: +m[2] - 1, k: 'open' }
        }
        return { t: open.pop() ?? -1, k: 'close' }
      },
      unescape,
    )
  },
}

/** 只认纯文字的接口：软件本地化里常见的 {1} 占位符。原文里本来就有类似写法时换一组编号。 */
export function braceCodec(e: Encoded): Codec {
  const used = Math.max(0, ...[...plainOf(e.pieces).matchAll(/\{\/?(\d{1,6})\}/g)].map((m) => +m[1]))
  const base = used ? used + 1 : 1
  return {
    encode: ({ pieces }) => pieces.map((p) => (typeof p === 'string' ? p : p.k === 'close' ? `{/${p.t + base}}` : `{${p.t + base}}`)).join(''),
    decode: (s) =>
      decodeWith(s, /[{｛]\s*([/／]?)\s*(\d{1,6})\s*[}｝]/g, (m) => {
        const t = +m[2] - base
        if (t < 0 || t >= e.tokens.length) return m[0]
        return { t, k: m[1] ? 'close' : e.tokens[t].void ? 'void' : 'open' }
      }, (x) => x),
  }
}
