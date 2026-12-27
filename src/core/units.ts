/**
 * 把语法块合成显示单元。
 *
 * 大多数块自成一个单元；跨块的原始 HTML（例如 <details> 包住几段 Markdown）
 * 必须整体插入页面，否则浏览器会提前把标签闭合。
 */
import type { Block } from './parse'

export interface Unit {
  blocks: Block[]
}

const PAIRED = /<(\/?)(details|div|section|article|center|table|thead|tbody|tr|td|th|ul|ol|li|dl|dd|blockquote|figure|p|span|a|picture)\b[^>]*?(\/?)>/gi

function balance(html: string, depth: Map<string, number>): void {
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(PAIRED)) {
    const name = m[2].toLowerCase()
    if (m[3]) continue
    // <p>、<li> 等的结束标签可以省略，不拿它们判断是否闭合。
    if (['p', 'li', 'tr', 'td', 'th', 'dd', 'thead', 'tbody'].includes(name)) continue
    depth.set(name, Math.max(0, (depth.get(name) ?? 0) + (m[1] ? -1 : 1)))
  }
}

export function toUnits(blocks: Block[]): Unit[] {
  const out: Unit[] = []
  let open: { unit: Unit; depth: Map<string, number>; from: number } | null = null
  for (const b of blocks) {
    if (open) {
      open.unit.blocks.push(b)
      if (b.node.type === 'html') balance(b.node.value, open.depth)
      if ([...open.depth.values()].every((n) => !n)) open = null
      continue
    }
    const unit: Unit = { blocks: [b] }
    out.push(unit)
    if (b.node.type === 'html') {
      const depth = new Map<string, number>()
      balance(b.node.value, depth)
      if ([...depth.values()].some((n) => n)) open = { unit, depth, from: out.length }
    }
  }
  // 一直没有闭合：放弃合并，免得一个漏写的标签让全文挤进同一个单元。
  if (open) {
    const rest = open.unit.blocks.splice(1)
    out.push(...toUnits(rest))
  }
  return out
}
