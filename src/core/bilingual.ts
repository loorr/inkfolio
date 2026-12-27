/** 双语对照：把译文的块插到对应原文块之后，得到一篇新文档，阅读和导出 PDF 都能直接用。 */
import type { Nodes, RootContent } from 'mdast'
import { captionOf, soleImages } from './outline'
import type { Block, ParsedDoc } from './parse'

const SHARED = new Set(['code', 'math', 'thematicBreak', 'html'])
const content = (d: ParsedDoc) => d.blocks.filter((b) => b.node.type !== 'definition' && b.node.type !== 'footnoteDefinition')

const cache = new WeakMap<RootContent, RootContent>()

/** 译文节点做标记：标题降为加粗段落（目录里不重复出现），其余保持原类型。 */
function mark(node: RootContent): RootContent {
  let out = cache.get(node)
  if (!out) {
    out = (node.type === 'heading'
      ? { type: 'paragraph', children: [{ type: 'strong', children: node.children }], position: node.position, data: { translation: 'heading' } }
      : { ...node, data: { ...node.data, translation: 'block' } }) as RootContent
    cache.set(node, out)
  }
  return out
}

/** 单独成段的图片不重复出现，只在图注里并列两种文字。 */
function sharedFigure(a: RootContent, b: RootContent): RootContent | null {
  const x = soleImages(a)
  const y = soleImages(b)
  if (x?.length !== 1 || y?.length !== 1 || x[0].type !== 'image' || y[0].type !== 'image' || x[0].url !== y[0].url) return null
  const [p, q] = [captionOf(x[0]), captionOf(y[0])]
  return { ...a, children: [{ ...x[0], title: p && q && p !== q ? `${p}\u2003${q}` : p || q || null }] } as RootContent
}

const same = (a: RootContent, b: RootContent, ta: string, tb: string) => a.type === b.type && (SHARED.has(a.type) || ta.trim() === tb.trim())

const sourceOf = (d: ParsedDoc, b: Block) => d.text.slice(b.baseOffset + (b.node.position?.start.offset ?? 0), b.baseOffset + (b.node.position?.end.offset ?? 0))

/**
 * 按顺序配对；译文被手工增删过段落时，用标题重新对齐，
 * 某一节里对不上的块按原样依次放出，不会丢内容。
 */
export function interleave(source: ParsedDoc, target: ParsedDoc): ParsedDoc {
  const a = content(source)
  const b = content(target)
  const out: Block[] = []
  const place = (x: Block | undefined, y: Block | undefined) => {
    const figure = x && y && sharedFigure(x.node, y.node)
    if (figure) return void out.push({ ...x, node: figure })
    if (x) out.push(x)
    if (y && !(x && same(x.node, y.node, sourceOf(source, x), sourceOf(target, y)))) out.push({ ...y, node: mark(y.node), baseLine: x ? x.baseLine + (x.node.position?.end.line ?? 1) - (y.node.position?.start.line ?? 1) : y.baseLine })
  }
  const sections = (list: Block[]) => {
    const parts: Block[][] = [[]]
    for (const x of list) {
      if (x.node.type === 'heading') parts.push([])
      parts[parts.length - 1].push(x)
    }
    return parts
  }
  const sa = sections(a)
  const sb = sections(b)
  const pairs: [Block[], Block[]][] = sa.length === sb.length ? sa.map((s, i) => [s, sb[i]]) : [[a, b]]
  for (const [x, y] of pairs) for (let i = 0; i < Math.max(x.length, y.length); i++) place(x[i], y[i])

  return {
    ...source,
    blocks: [...out, ...source.blocks.filter((x) => x.node.type === 'footnoteDefinition')],
    definitions: new Map([...target.definitions, ...source.definitions]),
    footnotes: source.footnotes,
  }
}

export const isTranslation = (n: Nodes): boolean => !!(n.data as { translation?: string } | undefined)?.translation
