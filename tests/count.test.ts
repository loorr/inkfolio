import { expect, test } from 'vitest'
import { countChars } from '../src/core/count'

const slow = (t: string) => (t.match(/\p{Script=Han}/gu)?.length ?? 0) + (t.match(/[A-Za-z0-9]+/g)?.length ?? 0)

test('字数与按正则统计的结果相同', () => {
  for (const t of ['', '汉字 and words 123abc，标点。', '々〇〡㐀𠮷𠮷野家 a𠮷b', '한글 かな カナ é b', '\ud842 单独的代理 \udfb7']) expect(countChars(t)).toBe(slow(t))
  // 全部字符逐个核对，跳过快速判断的区间也不能漏。
  for (let c = 0; c < 0x32000; c++) {
    const s = String.fromCodePoint(c)
    if (countChars(s) !== slow(s)) throw new Error('U+' + c.toString(16))
  }
})
