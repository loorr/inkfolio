import type { Lang } from '../core/language'
import { msg } from '../platform/i18n'

export type Paper = 'a4' | 'a5' | 'b5' | 'letter' | 'legal'

/** 单位毫米。 */
export const PAPERS: Record<Paper, { label: string; width: number; height: number }> = {
  a4: { label: msg('A4（210 × 297）'), width: 210, height: 297 },
  a5: { label: msg('A5（148 × 210）'), width: 148, height: 210 },
  b5: { label: msg('B5（176 × 250）'), width: 176, height: 250 },
  letter: { label: msg('Letter（216 × 279）'), width: 215.9, height: 279.4 },
  legal: { label: msg('Legal（216 × 356）'), width: 215.9, height: 355.6 },
}

export interface PdfOptions {
  /** auto：按正文自动判断 */
  template: 'auto' | Lang
  paper: Paper
  landscape: boolean
  /** 毫米 */
  margin: { top: number; bottom: number; left: number; right: number }
  /** 磅；0 表示用模板默认值 */
  fontSize: number
  /** 行距倍数；0 表示用模板默认值 */
  lineHeight: number
  /** 段落样式：auto 跟随模板（中文首行缩进，英文段间留白） */
  paragraph: 'auto' | 'indent' | 'spaced'
  justify: boolean
  toc: boolean
  tocDepth: number
  header: boolean
  pageNumber: 'none' | 'plain' | 'total'
  /** 链接用颜色标出；关掉更适合黑白打印 */
  coloredLinks: boolean
  /** 单个换行也当作换行 */
  breaks: boolean
}

export const DEFAULT_PDF_OPTIONS: PdfOptions = {
  template: 'auto',
  paper: 'a4',
  landscape: false,
  margin: { top: 25, bottom: 23, left: 26, right: 26 },
  fontSize: 0,
  lineHeight: 0,
  paragraph: 'auto',
  justify: true,
  toc: false,
  tocDepth: 3,
  header: true,
  pageNumber: 'total',
  coloredLinks: true,
  breaks: false,
}

export const TEMPLATE_DEFAULTS: Record<Lang, { fontSize: number; lineHeight: number }> = {
  zh: { fontSize: 10.5, lineHeight: 1.72 },
  en: { fontSize: 11, lineHeight: 1.42 },
}

/** 补全缺失或越界的设置，旧版本存下来的偏好也能用。 */
export function normalizeOptions(input: Partial<PdfOptions> | undefined): PdfOptions {
  const o = { ...DEFAULT_PDF_OPTIONS, ...input, margin: { ...DEFAULT_PDF_OPTIONS.margin, ...input?.margin } }
  const clamp = (v: number, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
  if (!(o.paper in PAPERS)) o.paper = 'a4'
  for (const k of ['top', 'bottom', 'left', 'right'] as const) o.margin[k] = clamp(+o.margin[k], 8, 60, DEFAULT_PDF_OPTIONS.margin[k])
  o.fontSize = o.fontSize ? clamp(+o.fontSize, 7, 20, 0) : 0
  o.lineHeight = o.lineHeight ? clamp(+o.lineHeight, 1.1, 2.6, 0) : 0
  o.tocDepth = Math.round(clamp(+o.tocDepth, 1, 6, 3))
  return o
}
