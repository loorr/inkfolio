/** 英文排版用的标点：直引号换成弯引号，--- 换成破折号。只用于 PDF，不改动源文件。 */
export function smartPunctuation(text: string, before = ''): string {
  let prev = before
  let out = ''
  const src = text.replace(/(?<!-)---(?!-)/g, '—').replace(/(?<=\d)--(?=\d)|(?<=\s)--(?=\s)/g, '–').replace(/\.\.\.(?!\.)/g, '…')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    const opening = !prev || /[\s([{—–/“‘]/.test(prev)
    if (ch === '"') out += opening ? '“' : '”'
    else if (ch === "'") out += opening && !/^\d0s\b/.test(src.slice(i + 1)) ? '‘' : '’'
    else out += ch
    prev = out[out.length - 1]
  }
  return out
}
