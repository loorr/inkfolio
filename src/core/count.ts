const HAN = /\p{Script=Han}/u

/** 字数：汉字逐个算，连续的字母或数字算一个。每次按键都要数一遍全文，所以逐字符扫描，不生成匹配结果的数组。 */
export function countChars(text: string): number {
  let n = 0
  let word = false
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) {
      const w = (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57)
      if (w && !word) n++
      word = w
      continue
    }
    word = false
    if (c >= 0x4e00 && c <= 0x9fff) n++
    // 其余汉字在部首、扩展区等处，少见，交给正则判断。
    else if (c >= 0x2e80 && !(c >= 0xff00 && c <= 0xffef) && !(c >= 0x3008 && c <= 0x3020) && !(c >= 0x3000 && c <= 0x3004)) {
      const code = text.codePointAt(i)!
      if (HAN.test(String.fromCodePoint(code))) n++
      if (code > 0xffff) i++
    }
  }
  return n
}
