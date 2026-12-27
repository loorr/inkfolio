import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { toWoff } from '../scripts/woff'
import { fromWoff } from '../src/pdf/woff'

const dir = join(import.meta.dirname, '../public/fonts')
const fonts = readdirSync(dir).filter((f) => /\.[to]tf$/.test(f))

test('有字体可测', () => expect(fonts.length).toBeGreaterThan(10))
test.each(fonts)('%s 压缩后能还原，逐字节相同', async (name) => {
  const font = readFileSync(join(dir, name))
  const woff = toWoff(font)
  expect(woff.length).toBeLessThan(font.length)
  expect(font.equals(await fromWoff(woff))).toBe(true)
})
