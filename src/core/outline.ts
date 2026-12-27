import { toString } from 'mdast-util-to-string'
import type { Heading, Image, Paragraph, RootContent } from 'mdast'
import { blockLine, type ParsedDoc } from './parse'

export interface OutlineItem {
  level: number
  text: string
  id: string
  line: number
}

/** 与 GitHub 相同的锚点规则，文档里写好的 #链接 才对得上。 */
export function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-')
}

export class Slugger {
  private seen = new Map<string, number>()
  next(text: string): string {
    const base = slug(text) || 'section'
    const n = this.seen.get(base)
    if (n === undefined) {
      this.seen.set(base, 0)
      return base
    }
    let i = n + 1
    while (this.seen.has(`${base}-${i}`)) i++
    this.seen.set(base, i)
    this.seen.set(`${base}-${i}`, 0)
    return `${base}-${i}`
  }
}

export const headingText = (node: Heading) => toString(node).replace(/\s+/g, ' ').trim()

export function outlineOf(doc: ParsedDoc): OutlineItem[] {
  const slugger = new Slugger()
  const out: OutlineItem[] = []
  for (const b of doc.blocks) {
    if (b.node.type !== 'heading') continue
    const text = headingText(b.node)
    out.push({ level: b.node.depth, text, id: slugger.next(text), line: blockLine(b) })
  }
  return out
}

/** 文档标题：元数据优先，其次第一个一级标题，再次文件名。 */
export function titleOf(doc: ParsedDoc, fallback: string): string {
  if (doc.frontmatter.title) return doc.frontmatter.title
  const h1 = doc.blocks.find((b) => b.node.type === 'heading' && b.node.depth === 1)
  return h1 ? headingText(h1.node as Heading) : fallback
}

/** 图注：优先用标题，其次用替代文字；看起来只是文件名的替代文字不算。 */
export function captionOf(img: Pick<Image, 'alt' | 'title'>): string {
  if (img.title) return img.title
  const alt = (img.alt ?? '').trim()
  if (!alt || /^(image|img|图片|截图|screenshot|pasted image.*|untitled)[\s\d_-]*$/i.test(alt) || /\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i.test(alt)) return ''
  return alt
}

/** 独占一段的图片按插图处理。 */
export function soleImages(node: RootContent): Paragraph['children'] | null {
  if (node.type !== 'paragraph') return null
  const kids = node.children.filter((c) => !(c.type === 'text' && !c.value.trim()) && c.type !== 'break')
  const isImage = (c: Paragraph['children'][number]): boolean =>
    c.type === 'image' || c.type === 'imageReference' || (c.type === 'link' && c.children.length === 1 && isImage(c.children[0]))
  return kids.length && kids.every(isImage) ? kids : null
}

export function isTocMarker(node: RootContent): boolean {
  return node.type === 'paragraph' && node.children.length === 1 && node.children[0].type === 'text' && /^\[toc\]$/i.test(node.children[0].value.trim())
}

/** GitHub 的提示块：> [!NOTE] */
export const ALERTS: Record<string, string> = { NOTE: '注意', TIP: '提示', IMPORTANT: '重要', WARNING: '警告', CAUTION: '当心' }
export const ALERTS_EN: Record<string, string> = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' }

export function alertOf(node: RootContent): { kind: string; children: RootContent[] } | null {
  if (node.type !== 'blockquote') return null
  const first = node.children[0]
  if (first?.type !== 'paragraph' || first.children[0]?.type !== 'text') return null
  const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(first.children[0].value)
  if (!m) return null
  const rest = first.children[0].value.slice(m[0].length)
  const kids = rest ? [{ ...first.children[0], value: rest }, ...first.children.slice(1)] : first.children.slice(first.children[1]?.type === 'break' ? 2 : 1)
  const body = kids.length ? [{ ...first, children: kids }, ...node.children.slice(1)] : node.children.slice(1)
  return { kind: m[1].toUpperCase(), children: body as RootContent[] }
}
