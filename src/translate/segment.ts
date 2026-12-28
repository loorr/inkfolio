/** 从语法树里取出要翻译的段落，并把译文放回原来的位置。原文的结构、公式、代码和网址始终来自原文。 */
import type { Heading, Nodes, RootContent, Table } from 'mdast'
import { countText, type Lang } from '../core/language'
import { alertOf, captionOf, headingText } from '../core/outline'
import { blockEnd, blockStart, parseDocument, type Block, type ParsedDoc } from '../core/parse'
import { canonical, checkPieces, encodeInline, plainOf, tidy, writeInline, type Encoded, type Piece } from './pieces'
import { msg } from '../platform/i18n'

export type SegmentKind = 'paragraph' | 'heading' | 'cell' | 'alt' | 'title'

export interface Segment extends Encoded {
  id: number
  kind: SegmentKind
  /** 在全文中的范围 */
  start: number
  end: number
  /** 去掉记号的文字 */
  text: string
  /** 所在章节的标题，由外到内 */
  path: string[]
  /** 章节序号：分批时尽量不跨章节 */
  section: number
  /** 图片替代文字所属的段落 */
  parent?: number
}

const LETTER = /\p{L}/u

/** 这段文字要不要翻译成目标语言：已经是目标语言的、没有文字的都不用。 */
export function needsTranslation(text: string, target: Lang): boolean {
  if (!LETTER.test(text)) return false
  const { han, words } = countText(text)
  if (target === 'en') return han > 0
  if (!words) return false
  // 中文里夹着英文术语不算；整段英文夹几个汉字要翻。
  if (han) return words > han * 1.5 && words >= 4
  // 单独一个大写缩写或带数字的型号（“CPU”“P99”）本来就不翻。
  return !/^[\s\d\p{P}\p{S}]*[A-Z][A-Z\d./+-]*[\s\d\p{P}\p{S}]*$/u.test(text)
}

export function collectSegments(doc: ParsedDoc, target: Lang): Segment[] {
  const out: Segment[] = []
  const path: { depth: number; text: string }[] = []
  let section = 0
  const push = (s: Omit<Segment, 'id' | 'path' | 'section' | 'text'>) => {
    const seg: Segment = { ...s, id: out.length, path: path.map((p) => p.text), section, text: plainOf(s.pieces) }
    out.push(seg)
    return seg
  }

  if (doc.frontmatter.title) {
    const m = /^(title[ \t]*:[ \t]*)(.*?)[ \t]*$/im.exec(doc.text.slice(0, doc.bodyStart))
    if (m && m[2] && needsTranslation(doc.frontmatter.title, target)) {
      const start = m.index + m[1].length
      push({ kind: 'title', start, end: start + m[2].length, pieces: [doc.frontmatter.title], tokens: [] })
    }
  }

  /** skip：开头有多少个字符不属于正文（提示块的 [!NOTE] 一行） */
  const inline = (nodes: Nodes[], kind: SegmentKind, b: Block, skip = 0) => {
    const placed = nodes.filter((n) => n.position)
    if (!placed.length) return
    const base = b.baseOffset
    const slice = (from: number, to: number) => doc.text.slice(base + from, base + to)
    const start = base + placed[0].position!.start.offset! + skip
    const end = base + placed[placed.length - 1].position!.end.offset!
    const encoded = encodeInline(nodes, slice)
    const whole = needsTranslation(plainOf(encoded.pieces), target)
    const seg = whole ? push({ kind, start, end, ...encoded }) : null
    // 图片的替代文字会作为图注显示，单独翻译。
    const alts = (list: Nodes[]) => {
      for (const n of list) {
        if (n.type === 'image' && !(n.data as { loose?: boolean } | undefined)?.loose && !n.title && captionOf(n) && needsTranslation(captionOf(n), target)) {
          const at = base + n.position!.start.offset!
          if (!doc.text.startsWith(`![${n.alt}]`, at)) continue
          const alt = push({ kind: 'alt', start: at + 2, end: at + 2 + n.alt!.length, pieces: [n.alt!], tokens: [], parent: seg?.id })
          const token = seg?.tokens.find((t) => t.void && t.altId === undefined && t.open.startsWith(`![${n.alt}]`))
          if (token) token.altId = alt.id
        } else if ('children' in n) alts(n.children as Nodes[])
      }
    }
    alts(nodes)
  }

  const walk = (n: Nodes, b: Block) => {
    switch (n.type) {
      case 'heading':
        inline(n.children, 'heading', b)
        return
      case 'paragraph':
        inline(n.children, 'paragraph', b)
        return
      case 'table':
        for (const row of (n as Table).children) for (const c of row.children) inline(c.children, 'cell', b)
        return
      case 'blockquote': {
        // [!NOTE] 必须独占一行，不能和正文并到一起。
        const alert = alertOf(n)
        const first = n.children[0]
        const kids = (alert?.children ?? n.children) as Nodes[]
        kids.forEach((c, i) => {
          const at = first.type === 'paragraph' ? b.baseOffset + first.children[0].position!.start.offset! : 0
          const mark = alert && i === 0 && c.type === 'paragraph' && c.position === first.position ? /^\[!\w+\][^\S\n]*\r?\n[ \t>]*/.exec(doc.text.slice(at, at + 200)) : null
          if (mark && c.type === 'paragraph' && first.type === 'paragraph' && c.children[0].position === first.children[0].position) inline(c.children, 'paragraph', b, mark[0].length)
          else walk(c, b)
        })
        return
      }
      case 'list':
      case 'listItem':
      case 'footnoteDefinition':
        for (const c of n.children) walk(c as Nodes, b)
    }
  }
  for (const b of doc.blocks) {
    if (b.node.type === 'heading') {
      const { depth } = b.node
      while (path.length && path[path.length - 1].depth >= depth) path.pop()
      section++
      walk(b.node, b)
      path.push({ depth, text: headingText(b.node as Heading) })
    } else walk(b.node as Nodes, b)
  }
  return out
}

/** 译文放进 Markdown 后重新解析，必须得到完全相同的记号和文字。 */
function reparses(source: string, want: Encoded, kind: SegmentKind): boolean {
  // 引用式链接和脚注要有定义才成立，补上占位。
  const stubs = want.tokens.map((t) => /^\]\[(.+)\]$/.exec(t.close)?.[1]).filter(Boolean).map((l) => `[${l}]: <x>`)
  for (const t of want.tokens) {
    const f = /^\[\^(.+)\]$/.exec(t.open)
    if (f) stubs.push(`[^${f[1]}]: .`)
    const i = /^!\[[^\]]*\](?:\[([^\]]*)\])?$/.exec(t.open)
    if (i) stubs.push(`[${i[1] || t.open.slice(2, t.open.indexOf(']'))}]: <x>`)
  }
  const body = kind === 'cell' ? `| ${source} |\n|---|` : kind === 'heading' ? `# ${source}` : source
  const doc = parseDocument(`${body}\n\n${stubs.join('\n\n')}`)
  const b = doc.blocks[0]
  if (!b || doc.blocks.filter((x) => x.node.type !== 'definition' && x.node.type !== 'footnoteDefinition').length !== 1) return false
  const node = b.node as Nodes
  const inner = node.type === 'table' && node.children.length === 1 && node.children[0].children.length === 1 ? node.children[0].children[0].children : node.type === (kind === 'heading' ? 'heading' : 'paragraph') && 'children' in node ? node.children : null
  if (!inner) return false
  return canonical(encodeInline(inner as Nodes[], (f, t) => doc.text.slice(b.baseOffset + f, b.baseOffset + t))) === canonical(want)
}

/** 把一段译文写成 Markdown；写不出结构相同的结果时返回原因。 */
export function renderSegment(seg: Segment, got: Piece[]): { markdown: string } | { error: string } {
  const problem = checkPieces(got, seg.tokens)
  if (problem) return { error: problem }
  const pieces = tidy(got)
  const text = plainOf(pieces)
  if (!text) return { error: msg('译文是空的') }
  if (seg.kind === 'title') return { markdown: /[:#"'[\]{}&*!|>%@`]|^[-?]/.test(text) ? (text.includes('"') ? `'${text}'` : `"${text}"`) : text }
  if (seg.kind === 'alt') return { markdown: text.replace(/[\\[\]]/g, '') }
  const want = { pieces, tokens: seg.tokens }
  for (const level of [0, 1, 2] as const) {
    const markdown = writeInline(pieces, seg.tokens, level, seg.kind === 'cell')
    const target = level === 2 ? { pieces: spaced(pieces), tokens: seg.tokens } : want
    if (reparses(markdown, target, seg.kind)) return { markdown }
  }
  return { error: msg('译文放回原文后结构对不上') }
}

/** 与 writeInline 的第 2 级对应：强调记号外侧多出来的空格算正常。 */
function spaced(pieces: Piece[]): Piece[] {
  const out: Piece[] = []
  let before = ''
  for (const p of pieces) {
    if (typeof p === 'object' && p.k === 'open' && before && !/[\s*_~[(（]$/.test(before)) out.push(' ')
    out.push(p)
    if (typeof p === 'object' && p.k === 'close') out.push(' ')
    before = typeof p === 'string' ? p : p.k === 'void' ? 'x' : p.k === 'close' ? ' ' : before
  }
  // 相邻的文字合并后再比较。
  return out.reduce<Piece[]>((a, p) => (typeof p === 'string' && typeof a[a.length - 1] === 'string' ? [...a.slice(0, -1), a[a.length - 1] + p] : [...a, p]), [])
}

/** results：段落编号 → 写成 Markdown 的译文。没有译文的段落保留原文。 */
export function assemble(doc: ParsedDoc, segments: Segment[], results: ReadonlyMap<number, string>): string {
  const edits: { start: number; end: number; text: string }[] = []
  for (const s of segments) {
    let text = results.get(s.id)
    if (text === undefined) continue
    if (s.kind === 'alt') {
      if (s.parent !== undefined && results.has(s.parent)) continue
      edits.push({ start: s.start, end: s.end, text })
      continue
    }
    for (const t of s.tokens) {
      const alt = t.altId === undefined ? undefined : results.get(t.altId)
      if (alt !== undefined) text = text.replace(t.open, () => t.open.replace(/^!\[[^\]]*\]/, () => `![${alt}]`))
    }
    edits.push({ start: s.start, end: s.end, text })
  }
  edits.sort((a, b) => a.start - b.start)
  let out = ''
  let last = 0
  for (const e of edits) {
    out += doc.text.slice(last, e.start) + e.text
    last = e.end
  }
  return out + doc.text.slice(last)
}

/** 文档骨架：块的类型和层级，以及所有必须原样保留的内容。翻译前后应当完全一致。 */
export function skeleton(doc: ParsedDoc): string[] {
  const of = (n: Nodes): string => {
    switch (n.type) {
      case 'text':
        return ''
      case 'break':
        return 'br'
      case 'html':
        return /^<br\s*\/?>$/i.test(n.value) ? 'br' : n.value
      case 'image':
        return `img(${n.url})`
      case 'link':
        return `a(${n.url}|${n.children.map((c) => of(c as Nodes)).filter(Boolean).sort().join(',')})`
      case 'code':
        return `code(${n.lang ?? ''}|${n.value})`
      case 'inlineCode':
      case 'inlineMath':
      case 'math':
        return `${n.type}(${(n as { value: string }).value.replace(/\s+/g, ' ')})`
      case 'footnoteReference':
      case 'footnoteDefinition':
      case 'linkReference':
      case 'imageReference':
      case 'definition':
        if (n.type !== 'footnoteDefinition') return `${n.type}(${n.identifier})`
    }
    const kids = 'children' in n ? (n.children as Nodes[]).map(of).filter(Boolean) : []
    // 同一段里的强调、公式和代码可以换位置，段落之间不可以。
    const inline = ['paragraph', 'heading', 'tableCell', 'emphasis', 'strong', 'delete'].includes(n.type)
    return `${n.type}${n.type === 'heading' ? n.depth : n.type === 'blockquote' ? (alertOf(n)?.kind ?? '') : ''}[${(inline ? kids.sort() : kids).join(',')}]`
  }
  return doc.blocks.map((b) => of(b.node as RootContent as Nodes))
}

/**
 * 整篇复核：骨架对不上时，找出是哪些块，把它们退回原文。
 * 返回最终文字和被退回的段落编号。
 */
export function assembleChecked(doc: ParsedDoc, segments: Segment[], results: ReadonlyMap<number, string>): { text: string; reverted: number[] } {
  const want = skeleton(doc)
  const kept = new Map(results)
  const reverted: number[] = []
  for (let round = 0; round < 4; round++) {
    const text = assemble(doc, segments, kept)
    const got = skeleton(parseDocument(text))
    const bad = want.findIndex((w, i) => w !== got[i])
    if (bad < 0 && got.length === want.length) return { text, reverted }
    const at = doc.blocks[Math.min(Math.max(0, bad), doc.blocks.length - 1)]
    // 错位以后后面的块都对不上，只退回第一处，再查一遍；最后一轮从这里起全部退回。
    const from = blockStart(at)
    const until = round < 3 ? blockEnd(at) : doc.text.length + 1
    for (const s of segments) {
      if (s.start >= from && s.start < until && kept.delete(s.id)) reverted.push(s.id)
    }
  }
  return { text: assemble(doc, segments, kept), reverted }
}
