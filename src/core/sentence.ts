/** 选中文字的判断：是不是一个词，以及它所在的整句。 */

/** 一个词或很短的词组，翻译时顺便给出“整句”。 */
export function isWord(text: string): boolean {
  const t = text.trim()
  if (!t || /[\n。！？；：，.!?;:,]/.test(t)) return false
  return /\p{Script=Han}/u.test(t) ? t.length <= 8 : t.length <= 40 && t.split(/\s+/).length <= 3
}

/** 某个位置所在的句子。 */
export function sentenceAt(text: string, offset: number): { text: string; from: number; to: number } | null {
  if (!text.trim()) return null
  const at = Math.min(Math.max(0, offset), text.length - 1)
  let from = 0
  let to = text.length
  for (const s of new Intl.Segmenter(/\p{Script=Han}/u.test(text) ? 'zh' : 'en', { granularity: 'sentence' }).segment(text)) {
    if (at < s.index || at >= s.index + s.segment.length) continue
    from = s.index
    to = s.index + s.segment.length
    break
  }
  while (from < to && /\s/.test(text[from])) from++
  while (to > from && /\s/.test(text[to - 1])) to--
  return to > from ? { text: text.slice(from, to), from, to } : null
}
