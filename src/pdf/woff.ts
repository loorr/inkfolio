/** 解开扩展包里压缩存放的文件。压缩在构建时完成，见 vite.config.ts 和 scripts/woff.ts。 */
import { msg } from '../platform/i18n'

/** gzip 过的 WASM → 可以边解压边编译的响应 */
export async function gunzipWasm(url: string): Promise<Response> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(msg('排版引擎读取失败'))
  return new Response(res.body!.pipeThrough(new DecompressionStream('gzip')), { headers: { 'content-type': 'application/wasm' } })
}

/** WOFF 1.0 → 原来的 TTF / OTF，逐字节相同。排版引擎只认后者。 */
export async function fromWoff(woff: Uint8Array): Promise<Uint8Array> {
  const src = new DataView(woff.buffer, woff.byteOffset, woff.byteLength)
  if (src.getUint32(0) !== 0x774f4646) throw new Error(msg('不是 WOFF 字体'))
  const count = src.getUint16(12)
  const out = new Uint8Array(src.getUint32(16))
  const dst = new DataView(out.buffer)
  dst.setUint32(0, src.getUint32(4))
  dst.setUint16(4, count)
  const log = Math.floor(Math.log2(count))
  dst.setUint16(6, 16 << log)
  dst.setUint16(8, log)
  dst.setUint16(10, (count - (1 << log)) * 16)
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 44 + 20 * i
    const [tag, from, packed, length, sum] = [0, 4, 8, 12, 16].map((k) => src.getUint32(at + k))
    return { i, tag, from, packed, length, sum }
  }).sort((a, b) => a.from - b.from)
  let end = 12 + 16 * count
  await Promise.all(
    tables.map(async (t) => {
      const offset = end
      end += (t.length + 3) & ~3
      ;[t.tag, t.sum, offset, t.length].forEach((v, k) => dst.setUint32(12 + 16 * t.i + 4 * k, v))
      const data = woff.subarray(t.from, t.from + t.packed) as Uint8Array<ArrayBuffer>
      out.set(t.packed < t.length ? new Uint8Array(await new Response(new Response(data).body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()) : data, offset)
    }),
  )
  return out
}
