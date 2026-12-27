/**
 * Markdown → 语法树（mdast），按“可安全切开的位置”分段并缓存。
 *
 * 编辑长文档时，只有改动所在的一段会重新解析，其余段落直接复用上次的节点对象；
 * 渲染层据此判断哪些块需要更新。
 */
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfm } from 'micromark-extension-gfm'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfmStrikethroughCjkFriendly } from 'micromark-extension-cjk-friendly-gfm-strikethrough'
import type { Definition, FootnoteDefinition, Nodes, Root, RootContent } from 'mdast'
import { MATH_ENV, mathFromMarkdown, mathSyntax } from './math-syntax'

export interface Block {
  /** 节点里的位置相对于所在分段；加上 base 才是全文位置。 */
  node: RootContent
  baseOffset: number
  baseLine: number
}

export interface ParsedDoc {
  text: string
  frontmatter: Record<string, string>
  /** 正文起点（跳过 front matter）。 */
  bodyStart: number
  blocks: Block[]
  definitions: Map<string, Definition>
  footnotes: Map<string, FootnoteDefinition>
}

export const blockStart = (b: Block) => b.baseOffset + (b.node.position?.start.offset ?? 0)
export const blockEnd = (b: Block) => b.baseOffset + (b.node.position?.end.offset ?? 0)
/** 从 0 开始的行号。 */
export const blockLine = (b: Block) => b.baseLine + (b.node.position?.start.line ?? 1) - 1
export const blockEndLine = (b: Block) => b.baseLine + (b.node.position?.end.line ?? 1) - 1

interface Chunk {
  start: number
  end: number
  line: number
  /** 分段内的独立公式：起始行 → 结束行，相对分段、从 1 开始。 */
  math: Map<number, number>
  /** 分段末尾停在未闭合的代码块或 HTML 块里，后面不能再追加内容。 */
  open: boolean
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const CONTAINER = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/
const HTML_OPEN: [RegExp, RegExp][] = [
  [/^ {0,3}<(script|pre|style|textarea)(?:\s|>|$)/i, /<\/(script|pre|style|textarea)>/i],
  [/^ {0,3}<!--/, /-->/],
  [/^ {0,3}<\?/, /\?>/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
]

export function parseFrontmatter(text: string): { data: Record<string, string>; end: number } {
  const m = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text)
  // 正文以分割线开头也会长这样，至少要有一行 “键: 值” 才算元数据。
  if (!m || !/^[\w\u4e00-\u9fff-]+[ \t]*:/m.test(m[1])) return { data: {}, end: 0 }
  const data: Record<string, string> = {}
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w\u4e00-\u9fff-]+)[ \t]*:[ \t]*(.*)$/.exec(line)
    if (kv) data[kv[1].toLowerCase()] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2').replace(/^\[(.*)\]$/, '$1')
  }
  return { data, end: m[0].length }
}

/** 找出独立公式的范围。lines 从 i 开始；返回结束行下标，找不到返回 -1。 */
function mathSpan(lines: string[], i: number, body: string): number {
  let closer: (s: string, from: number) => number
  let from: number
  const env = MATH_ENV.exec(body)
  if (body.startsWith('$$') && !body.startsWith('$$$')) {
    from = 2
    closer = (s, k) => {
      for (let p = s.indexOf('$$', k); p >= 0; p = s.indexOf('$$', p + 1)) if (s[p - 1] !== '\\') return p + 2
      return -1
    }
  } else if (body.startsWith('\\[')) {
    from = 2
    closer = (s, k) => {
      for (let p = s.indexOf('\\]', k); p >= 0; p = s.indexOf('\\]', p + 2)) {
        let n = 0
        while (s[p - 1 - n] === '\\') n++
        if (n % 2 === 0) return p + 2
      }
      return -1
    }
  } else if (env) {
    const tail = `\\end{${env[1]}${env[2]}}`
    from = env[0].length
    closer = (s, k) => {
      const p = s.indexOf(tail, k)
      return p < 0 ? -1 : p + tail.length
    }
  } else return -1

  const limit = Math.min(lines.length, i + 400)
  let blanks = 0
  for (let j = i; j < limit; j++) {
    const s = j === i ? body : lines[j].trimEnd()
    if (!s.trim()) {
      if (++blanks > 2) return -1
      continue
    }
    if (j > i && (FENCE.test(s) || /^ {0,3}#{1,6}\s/.test(s))) return -1
    const e = closer(s, j === i ? from : 0)
    if (e >= 0) return s.slice(e).trim() ? -1 : j
  }
  return -1
}

export interface Scan {
  chunks: Chunk[]
  definitionIds: Map<string, string>
  footnoteIds: Map<string, string>
}

/** 逐行扫描：切段、找公式范围、收集引用定义。 */
export function scan(text: string, from: number, split = true): Scan {
  const lines: string[] = []
  const starts: number[] = []
  let p = from
  while (p <= text.length) {
    let q = text.indexOf('\n', p)
    if (q < 0) q = text.length
    lines.push(text.slice(p, q).replace(/\r$/, ''))
    starts.push(p)
    p = q + 1
  }
  const chunks: Chunk[] = []
  const definitionIds = new Map<string, string>()
  const footnoteIds = new Map<string, string>()
  let begin = 0
  let math = new Map<number, number>()
  let blank = true
  let fence: string | null = null
  let html: RegExp | null = null
  // 列表里的围栏代码：列表一旦结束，围栏也随之结束。
  let nested: { mark: string; indent: number } | null = null

  const cut = (i: number, open: boolean) => {
    if (i > begin) chunks.push({ start: starts[begin], end: i < starts.length ? starts[i] : text.length, line: begin, math, open })
    begin = i
    math = new Map()
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (fence) {
      const m = FENCE.exec(line)
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null
      blank = false
      continue
    }
    if (html) {
      if (html.test(line)) html = null
      blank = false
      continue
    }
    if (!line.trim()) {
      blank = true
      continue
    }
    if (split && blank && i > begin && !/^[\s\-*+0-9]/.test(line)) {
      nested = null
      cut(i, false)
    }
    const m = FENCE.exec(line)
    if (m && !(m[1][0] === '`' && m[2].includes('`')) && !nested) {
      fence = m[1]
      blank = false
      continue
    }
    const prefix = CONTAINER.exec(line)![0]
    const body = line.slice(prefix.length)
    if (nested) {
      const inner = /^(`{3,}|~{3,})[ \t]*$/.exec(body.trimEnd())
      const indent = /^[ \t]*/.exec(line)![0].length
      if ((inner && inner[1][0] === nested.mark[0] && inner[1].length >= nested.mark.length) || (indent < nested.indent && !line.startsWith('>'))) nested = null
      blank = false
      continue
    }
    if (prefix) {
      const inner = /^(`{3,}|~{3,})(.*)$/.exec(body)
      if (inner && !(inner[1][0] === '`' && inner[2].includes('`'))) {
        nested = { mark: inner[1], indent: Math.min(2, prefix.length) }
        blank = false
        continue
      }
    }
    if (!prefix.trim()) {
      const open = HTML_OPEN.find(([a]) => a.test(line))
      if (open) {
        if (!open[1].test(line.replace(open[0], ''))) html = open[1]
        blank = false
        continue
      }
      const def = /^ {0,3}\[(\^?)((?:[^[\]\\]|\\.)+)\]:/.exec(line)
      if (def) {
        const id = def[2].trim().replace(/\s+/g, ' ').toLowerCase()
        const map = def[1] ? footnoteIds : definitionIds
        if (!map.has(id)) map.set(id, def[1] ? `[^${def[2]}]: .` : `[${def[2]}]: <x>`)
      }
    }
    const end = mathSpan(lines, i, body)
    if (end >= 0 && !/^ {4,}/.test(line.slice(0, prefix.trim() ? 0 : undefined))) {
      math.set(i - begin + 1, end - begin + 1)
      i = end
    }
    blank = false
  }
  cut(lines.length, !!fence || !!html || !!nested)
  return { chunks, definitionIds, footnoteIds }
}

// 路径里直接写空格不符合 CommonMark，但在本地笔记里很常见：![图](图片/图 1.png)
const LOOSE_LINK = /(!?)\[([^\]\n]*)\]\(([^()\n<>"]*[^()\n<>"\s][ \u3000][^()\n<>"]*\.(?:png|jpe?g|gif|svg|webp|avif|bmp|md|markdown|pdf|txt)(?:#[^()\s]*)?)\)/gi

/** 把含空格的图片和链接补成正常节点（data.loose，位置是整段文字的位置）。只看文字节点，代码和公式不受影响。 */
function looseLinks(node: Nodes): void {
  if (!('children' in node)) return
  const kids = node.children as Nodes[]
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i]
    if (n.type !== 'text') {
      if (n.type !== 'link') looseLinks(n)
      continue
    }
    if (!n.value.includes('](')) continue
    const out: Nodes[] = []
    let last = 0
    for (const m of n.value.matchAll(LOOSE_LINK)) {
      if (m.index > last) out.push({ type: 'text', value: n.value.slice(last, m.index), position: n.position })
      out.push(
        m[1]
          ? { type: 'image', url: m[3].trim(), alt: m[2], title: null, position: n.position, data: { loose: true } as object }
          : { type: 'link', url: m[3].trim(), title: null, children: [{ type: 'text', value: m[2] }], position: n.position, data: { loose: true } as object },
      )
      last = m.index + m[0].length
    }
    if (!last) continue
    if (last < n.value.length) out.push({ type: 'text', value: n.value.slice(last), position: n.position })
    kids.splice(i, 1, ...out)
    i += out.length - 1
  }
}

function parseChunk(source: string, stubs: string, math: Map<number, number>): Root {
  const root = fromMarkdown(stubs ? source + '\n\n' + stubs : source, {
    extensions: [gfm({ singleTilde: false }), cjkFriendlyExtension(), gfmStrikethroughCjkFriendly({ singleTilde: false }), mathSyntax(math)],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  })
  if (source.includes('](')) looseLinks(root)
  return root
}

export class DocumentParser {
  private cache = new Map<string, RootContent[]>()

  /** split=false 时整篇一次解析，只用于测试分段结果是否一致。 */
  parse(text: string, split = true): ParsedDoc {
    const { data, end } = parseFrontmatter(text)
    const headLines = text.slice(0, end).split('\n').length - 1
    const { chunks, definitionIds, footnoteIds } = scan(text, end, split)
    const next = new Map<string, RootContent[]>()
    const blocks: Block[] = []
    const definitions = new Map<string, Definition>()
    const footnotes = new Map<string, FootnoteDefinition>()
    const allStubs = [...definitionIds, ...footnoteIds]
    for (const chunk of chunks) {
      const source = text.slice(chunk.start, chunk.end)
      // 只补上这一段真正提到、但定义在别处的引用。
      const lower = source.toLowerCase()
      const stubs = chunk.open ? '' : allStubs.filter(([id]) => lower.includes(id)).map(([, s]) => s).join('\n\n')
      const key = `${stubs}\u0000${source}`
      const nodes = this.cache.get(key) ?? parseChunk(source, stubs, chunk.math).children.filter((n) => (n.position?.start.offset ?? 0) < source.length)
      // 完全相同的两段共用节点没有问题：位置都是相对的。
      next.set(key, nodes)
      for (const node of nodes) {
        if (node.type === 'definition') {
          if (!definitions.has(node.identifier)) definitions.set(node.identifier, node)
        } else if (node.type === 'footnoteDefinition') {
          if (!footnotes.has(node.identifier)) footnotes.set(node.identifier, node)
        }
        blocks.push({ node, baseOffset: chunk.start, baseLine: chunk.line + headLines })
      }
    }
    this.cache = next
    return { text, frontmatter: data, bodyStart: end, blocks, definitions, footnotes }
  }
}

export const parseDocument = (text: string): ParsedDoc => new DocumentParser().parse(text)
