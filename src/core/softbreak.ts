/**
 * 源文件里的单个换行。
 * 默认并成一行：中文之间不留空格，其余补一个空格；keep 时每行单独返回。
 */
const TIGHT = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f“”‘’…—'
const TIGHT_END = new RegExp(`[${TIGHT}]$`)
const TIGHT_START = new RegExp(`^[${TIGHT}]`)

export function softBreak(text: string, keep: boolean): string[] {
  if (!text.includes('\n')) return [text]
  const lines = text.split(/[ \t]*\r?\n[ \t]*/)
  if (keep) return lines
  let out = lines[0]
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    // 换行挨着行内标记时看不到对面的字，只凭这一侧判断。
    const tight = out && line ? TIGHT_END.test(out) && TIGHT_START.test(line) : line ? TIGHT_START.test(line) : TIGHT_END.test(out)
    out += tight ? line : ' ' + line
  }
  return [out]
}
