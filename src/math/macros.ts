/** 文档级公式宏：在任何一个公式里写的 \newcommand，全文都能用。 */
import type { Nodes } from 'mdast'
import type { ParsedDoc } from '../core/parse'

export type MacroDefs = ReadonlyMap<string, string>

const START = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*?)\s*\{?\s*(\\[A-Za-z]+)\s*\}?|\\(g?def)\s*(\\[A-Za-z]+)((?:#\d)*)/g

function group(s: string, i: number): number {
  while (/\s/.test(s[i] ?? '')) i++
  if (s[i] !== '{') return -1
  let depth = 0
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') k++
    else if (s[k] === '{') depth++
    else if (s[k] === '}' && --depth === 0) return k + 1
  }
  return -1
}

/** 从一段 TeX 里取出宏定义；defs 以命令名为键，值是可以直接前置的定义语句。 */
export function readMacros(tex: string, defs: Map<string, string>): void {
  if (!/\\(?:(?:re)?newcommand|providecommand|g?def|DeclareMathOperator)/.test(tex)) return
  START.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = START.exec(tex))) {
    let i = START.lastIndex
    if (m[4]) {
      const e = group(tex, i)
      if (e < 0) continue
      defs.set(m[5], `\\def${m[5]}${m[6]}${tex.slice(i, e).trim()}`)
      START.lastIndex = e
      continue
    }
    const args = /^\s*((?:\[[^\]]*\])*)/.exec(tex.slice(i))!
    i += args[0].length
    const e = group(tex, i)
    if (e < 0) continue
    const body = tex.slice(i, e).trim()
    if (m[1] === 'DeclareMathOperator') defs.set(m[3], `\\def${m[3]}{\\operatorname${m[2]}${body}}`)
    // providecommand 不会与已有命令冲突，重复前置也安全；可选参数仍交给 KaTeX 处理。
    else defs.set(m[3], `\\renewcommand{${m[3]}}${args[1]}${body}`)
    START.lastIndex = e
  }
}

export function collectMacros(doc: ParsedDoc): MacroDefs {
  const defs = new Map<string, string>()
  if (!/\\(?:(?:re)?newcommand|providecommand|g?def|DeclareMathOperator)/.test(doc.text)) return defs
  const walk = (n: Nodes) => {
    if (n.type === 'math' || n.type === 'inlineMath') readMacros(n.value, defs)
    else if ('children' in n) for (const c of n.children) walk(c as Nodes)
  }
  for (const b of doc.blocks) walk(b.node as Nodes)
  return defs
}

/** 给公式补上它用到的宏定义，返回前置部分；公式自己定义的不重复补。 */
export function macroPrefix(tex: string, defs: MacroDefs): string {
  if (!defs.size) return ''
  const own = new Map<string, string>()
  readMacros(tex, own)
  const used = new Set<string>()
  const visit = (s: string) => {
    for (const [name] of s.matchAll(/\\[A-Za-z]+/g))
      if (defs.has(name) && !own.has(name) && !used.has(name)) {
        used.add(name)
        visit(defs.get(name)!)
      }
  }
  visit(tex)
  // 按文档里的定义顺序输出。\renewcommand 要求命令已存在，先用 \def 占位。
  return [...defs].filter(([n]) => used.has(n)).map(([n, d]) => (d.startsWith('\\renewcommand') ? `\\def${n}{}${d}` : d)).join('')
}
