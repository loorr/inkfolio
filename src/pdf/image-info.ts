/** 只看文件头判断图片类型和尺寸，不解码。 */
export type ImageKind = 'png' | 'jpg' | 'gif' | 'webp' | 'svg'

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n))

export function sniffImage(b: Uint8Array): ImageKind | null {
  if (b.length < 12) return null
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (ascii(b, 0, 3) === 'GIF') return 'gif'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp'
  const head = new TextDecoder().decode(b.subarray(0, 4096))
  return /<svg[\s>]/i.test(head) ? 'svg' : null
}

export function imageSize(b: Uint8Array, kind: ImageKind): { width: number; height: number } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const none = { width: 0, height: 0 }
  try {
    switch (kind) {
      case 'png':
        return { width: v.getUint32(16), height: v.getUint32(20) }
      case 'gif':
        return { width: v.getUint16(6, true), height: v.getUint16(8, true) }
      case 'jpg': {
        let i = 2
        let rotated = false
        while (i < b.length - 9) {
          if (b[i] !== 0xff) return none
          const marker = b[i + 1]
          const len = v.getUint16(i + 2)
          if (marker === 0xe1 && ascii(b, i + 4, 4) === 'Exif') rotated = exifRotated(v, i + 10, len - 8)
          if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
            const height = v.getUint16(i + 5)
            const width = v.getUint16(i + 7)
            return rotated ? { width: height, height: width } : { width, height }
          }
          i += 2 + len
        }
        return none
      }
      case 'webp': {
        const type = ascii(b, 12, 4)
        if (type === 'VP8X') return { width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + ((v.getUint32(26, true) >> 8) & 0xffffff) }
        if (type === 'VP8 ') return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff }
        if (type === 'VP8L') {
          const bits = v.getUint32(21, true)
          return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
        }
        return none
      }
      case 'svg': {
        const tag = /<svg\b[^>]*>/i.exec(new TextDecoder().decode(b.subarray(0, 8192)))?.[0] ?? ''
        const px = (name: string) => {
          const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)\\s*(px|pt|mm|cm|in|em|ex)?\\s*["']`, 'i').exec(tag)
          const unit: Record<string, number> = { px: 1, pt: 4 / 3, mm: 3.78, cm: 37.8, in: 96, em: 16, ex: 8 }
          return m ? +m[1] * unit[(m[2] ?? 'px').toLowerCase()] : 0
        }
        const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag)
        const w = px('width')
        const h = px('height')
        if (w && h) return { width: w, height: h }
        if (box) return w ? { width: w, height: (w * +box[2]) / +box[1] } : { width: +box[1], height: +box[2] }
        return none
      }
    }
  } catch {
    return none
  }
}

function exifRotated(v: DataView, start: number, len: number): boolean {
  if (start + len > v.byteLength) return false
  const little = v.getUint16(start) === 0x4949
  const dir = start + v.getUint32(start + 4, little)
  const n = v.getUint16(dir, little)
  for (let i = 0; i < n; i++) {
    const e = dir + 2 + i * 12
    if (v.getUint16(e, little) === 0x0112) return v.getUint16(e + 8, little) >= 5
  }
  return false
}
