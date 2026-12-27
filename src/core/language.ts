/** 正文语言判断。只看读者会读到的文字：代码、公式、网址、HTML 都不参与。 */
import type { Nodes } from 'mdast'
import type { ParsedDoc } from './parse'

export type Lang = 'zh' | 'en'

export interface LangStats {
  lang: Lang
  /** 汉字数 */
  han: number
  /** 英文单词数 */
  words: number
  mixed: boolean
}

export function proseOf(node: Nodes): string {
  let out = ''
  const walk = (n: Nodes) => {
    switch (n.type) {
      case 'text':
        out += n.value
        return
      case 'code':
      case 'inlineCode':
      case 'math':
      case 'inlineMath':
      case 'html':
      case 'definition':
      case 'yaml':
      case 'image':
        out += ' '
        return
    }
    if ('children' in n) for (const c of n.children) walk(c as Nodes)
    out += ' '
  }
  walk(node)
  return out.replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\w+/g, ' ')
}

export function countText(text: string): { han: number; words: number } {
  const han = (text.match(/\p{Script=Han}/gu) ?? []).length
  const words = (text.match(/[A-Za-z][A-Za-z'’-]*/g) ?? []).filter((w) => w.length > 1 || /^[AaI]$/.test(w)).length
  return { han, words }
}

/** 一个英文词约当 1.7 个汉字的信息量，按此折算后比较哪种文字占多数。 */
export function classify(han: number, words: number): LangStats {
  const weighted = words * 1.7
  const total = han + weighted
  const share = total ? han / total : 0
  // 中文技术文档常夹大量英文术语，骨架仍是中文，因此门槛低于一半。
  const lang: Lang = share >= 0.3 ? 'zh' : 'en'
  return { lang, han, words, mixed: total > 0 && share > 0.05 && share < 0.95 }
}

export function detectLanguage(doc: ParsedDoc): LangStats {
  let han = 0
  let words = 0
  for (const b of doc.blocks) {
    const c = countText(proseOf(b.node as Nodes))
    han += c.han
    words += c.words
  }
  if (!han && !words) return { ...classify(0, 0), lang: /[\u4e00-\u9fff]/.test(doc.text) ? 'zh' : 'en' }
  return classify(han, words)
}
