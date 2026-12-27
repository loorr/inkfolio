/**
 * 把 TTF / OTF 无损装进 WOFF 1.0：字体数据原样保留，只是逐表压缩。
 * 用 WOFF 而不是 WOFF2：前者解开后和原文件逐字节相同，也不算改动字体（Source Serif 4 的许可证要求原样分发）。
 * 运行时的解包在 src/pdf/woff.ts。
 */
import { deflateSync } from 'node:zlib'

const pad = (n: number) => (n + 3) & ~3

export function toWoff(font: Buffer): Buffer {
  const count = font.readUInt16BE(4)
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 12 + 16 * i
    return { i, tag: font.subarray(at, at + 4), sum: font.readUInt32BE(at + 4), offset: font.readUInt32BE(at + 8), length: font.readUInt32BE(at + 12) }
  })
  const head = Buffer.alloc(44 + 20 * count)
  const parts: Uint8Array[] = [head]
  let size = head.length
  // 目录按原来的顺序，数据按原来的先后，解开才能一模一样。
  for (const t of [...tables].sort((a, b) => a.offset - b.offset)) {
    const raw = font.subarray(t.offset, t.offset + t.length)
    const packed = deflateSync(raw, { level: 9 })
    const data = packed.length < raw.length ? packed : raw
    const at = 44 + 20 * t.i
    t.tag.copy(head, at)
    ;[size, data.length, t.length, t.sum].forEach((v, k) => head.writeUInt32BE(v, at + 4 + 4 * k))
    parts.push(data, Buffer.alloc(pad(data.length) - data.length))
    size += pad(data.length)
  }
  head.write('wOFF', 0, 'latin1')
  font.copy(head, 4, 0, 4)
  head.writeUInt32BE(size, 8)
  head.writeUInt16BE(count, 12)
  head.writeUInt32BE(12 + 16 * count + tables.reduce((n, t) => n + pad(t.length), 0), 16)
  head.writeUInt16BE(1, 20)
  return Buffer.concat(parts)
}
