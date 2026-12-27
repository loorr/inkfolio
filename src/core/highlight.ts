/** 语法高亮：输出与界面无关的「文字 + 类别」片段，阅读页和 PDF 共用。 */
import { common, createLowlight } from 'lowlight'
import type { RootContent } from 'hast'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import latex from 'highlight.js/lib/languages/latex'
import nginx from 'highlight.js/lib/languages/nginx'
import haskell from 'highlight.js/lib/languages/haskell'
import scala from 'highlight.js/lib/languages/scala'
import powershell from 'highlight.js/lib/languages/powershell'
import protobuf from 'highlight.js/lib/languages/protobuf'
import cmake from 'highlight.js/lib/languages/cmake'
import julia from 'highlight.js/lib/languages/julia'
import matlab from 'highlight.js/lib/languages/matlab'
import elixir from 'highlight.js/lib/languages/elixir'
import dart from 'highlight.js/lib/languages/dart'
import x86asm from 'highlight.js/lib/languages/x86asm'

const low = createLowlight(common)
low.register({ dockerfile, latex, nginx, haskell, scala, powershell, protobuf, cmake, julia, matlab, elixir, dart, x86asm })
low.registerAlias({ ini: ['toml'], latex: ['tex'], bash: ['shell', 'zsh'], protobuf: ['proto'], x86asm: ['asm'], javascript: ['jsonc'], xml: ['vue', 'svelte'] })

/** 归并后的类别；主题只需要给这几类配色。 */
export type TokenKind = 'keyword' | 'string' | 'number' | 'comment' | 'title' | 'type' | 'attr' | 'meta' | 'addition' | 'deletion' | 'variable' | ''

export interface Token {
  text: string
  kind: TokenKind
}

const KIND: Record<string, TokenKind> = {
  keyword: 'keyword', literal: 'keyword', operator: '', 'selector-tag': 'keyword', 'template-tag': 'keyword', name: 'keyword',
  string: 'string', regexp: 'string', char: 'string', link: 'string', 'meta-string': 'string', 'template-variable': 'variable',
  number: 'number', symbol: 'number', bullet: 'number',
  comment: 'comment', quote: 'comment', doctag: 'comment',
  title: 'title', section: 'title', 'selector-id': 'title', 'selector-class': 'title',
  type: 'type', built_in: 'type', class: 'type',
  attr: 'attr', attribute: 'attr', property: 'attr', 'selector-attr': 'attr', 'selector-pseudo': 'attr', tag: '',
  meta: 'meta', variable: 'variable', params: '', addition: 'addition', deletion: 'deletion',
}

function kindOf(classes: unknown): TokenKind | null {
  if (!Array.isArray(classes)) return null
  for (const c of classes) {
    const name = String(c).replace(/^hljs-/, '').replace(/_$/, '')
    if (name in KIND) return KIND[name]
  }
  return null
}

const cache = new Map<string, Token[]>()
const LIMIT = 200

export function languageName(lang: string | null | undefined): string {
  return (lang ?? '').trim().split(/[\s,{:]/)[0].toLowerCase()
}

export function highlight(code: string, lang: string | null | undefined): Token[] {
  const name = languageName(lang)
  // 超长代码高亮收益低、代价高，直接原样输出。
  if (!name || code.length > 200_000 || !low.registered(name)) return [{ text: code, kind: '' }]
  const key = name + '\u0000' + code
  const hit = cache.get(key)
  if (hit) return hit
  const out: Token[] = []
  const walk = (nodes: RootContent[], kind: TokenKind) => {
    for (const n of nodes) {
      if (n.type === 'text') {
        const last = out[out.length - 1]
        if (last && last.kind === kind) last.text += n.value
        else out.push({ text: n.value, kind })
      } else if (n.type === 'element') walk(n.children, kindOf(n.properties?.className) ?? kind)
    }
  }
  walk(low.highlight(name, code).children, '')
  if (cache.size >= LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(key, out)
  return out
}

/** 按行切开，供 PDF 逐行排版。 */
export function tokenLines(tokens: Token[]): Token[][] {
  const lines: Token[][] = [[]]
  for (const t of tokens) {
    const parts = t.text.split('\n')
    parts.forEach((text, i) => {
      if (i) lines.push([])
      if (text) lines[lines.length - 1].push({ text, kind: t.kind })
    })
  }
  return lines
}
