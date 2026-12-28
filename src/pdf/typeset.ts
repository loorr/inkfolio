/** 从语法树到 PDF 的完整流程，与运行环境无关：浏览器里引擎在 Worker 中，测试时直接在 Node 里。 */
import type { Nodes } from 'mdast'
import { isTranslation } from '../core/bilingual'
import { detectLanguage, type Lang } from '../core/language'
import { titleOf } from '../core/outline'
import type { ParsedDoc } from '../core/parse'
import { MATH_PRELUDE } from '../math/katexToTypst'
import { imageSize, sniffImage } from './image-info'
import { normalizeOptions, type PdfOptions } from './options'
import { buildTemplate, metricsOf } from './template'
import { collectDiagrams, collectImages, toTypst, type ImageAsset, type Issue } from './to-typst'
import { msg } from '../platform/i18n'

export interface Diagnostic {
  severity: 'error' | 'warning'
  message: string
  hints: string[]
  start: number | null
  end: number | null
}

export interface EngineClient {
  /** 告诉引擎需要哪些字体；已加载的会跳过。 */
  fonts(names: string[]): Promise<void>
  files(files: { path: string; data: Uint8Array }[]): Promise<void>
  check(prelude: string, items: string[]): Promise<[number, string][]>
  compile(main: string, pages: string): Promise<{ ok: boolean; pages: number; pdf: Uint8Array | null; diagnostics: Diagnostic[] }>
}

export type LoadImage = (url: string) => Promise<Uint8Array | null>

export interface TypesetInput {
  doc: ParsedDoc
  fileName: string
  options: Partial<PdfOptions>
  loadImage: LoadImage
  onProgress?: (stage: string) => void
  signal?: AbortSignal
}

export interface TypesetResult {
  pdf: Uint8Array
  pages: number
  lang: Lang
  title: string
  issues: Issue[]
  /** 生成 PDF 用的 Typst 源码，便于排查和二次排版 */
  source: string
}

export class TypesetError extends Error {
  constructor(message: string, public diagnostics: Diagnostic[] = []) {
    super(message)
  }
}

/** 按文档内容挑字体：纯英文文档不必载入二十多兆的中文字体。 */
export function fontsFor(lang: Lang, text: string): string[] {
  const han = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(text)
  const out = ['NewCMMath-Regular.otf', 'JetBrainsMono-Regular.ttf']
  if (lang === 'zh') out.push('SourceSerif4-Regular.ttf', 'SourceSerif4-Italic.ttf', 'SourceSerif4-SemiBold.ttf', 'SourceSerif4-SemiBoldItalic.ttf')
  else out.push('LibertinusSerif-Regular.otf', 'LibertinusSerif-Italic.otf', 'LibertinusSerif-Bold.otf', 'LibertinusSerif-BoldItalic.otf')
  if (han || lang === 'zh') out.push('NotoSerifSC-Regular.ttf', 'NotoSansSC-Regular.ttf', 'NotoSansSC-Bold.ttf', 'LXGWWenKaiGB-Regular.ttf')
  if (/[\p{Extended_Pictographic}\u2600-\u27bf]/u.test(text)) out.push('NotoEmoji-Regular.ttf')
  return out
}

const FAMILY: Record<string, string> = {
  NewCMMath: 'New Computer Modern Math', JetBrainsMono: 'JetBrains Mono', SourceSerif4: 'Source Serif 4', LibertinusSerif: 'Libertinus Serif',
  NotoSerifSC: 'Noto Serif SC', NotoSansSC: 'Noto Sans SC', LXGWWenKaiGB: 'LXGW WenKai GB', NotoEmoji: 'Noto Emoji',
}

/** 从模板的字体列表里去掉没有载入的字体，否则引擎会为每处用法报一条警告。 */
function pruneFonts(template: string, files: string[]): string {
  const have = new Set(files.map((f) => FAMILY[f.split('-')[0]]))
  for (const name of Object.values(FAMILY)) if (!have.has(name)) template = template.replaceAll(`, "${name}"`, '').replaceAll(`("${name}", `, '(')
  return template
}

export async function typeset(engine: EngineClient, input: TypesetInput): Promise<TypesetResult> {
  const { doc, onProgress, signal } = input
  const stop = () => {
    if (signal?.aborted) throw new DOMException(msg('已取消'), 'AbortError')
  }
  const options = normalizeOptions(input.options)
  // 双语对照时，版式跟随原文。
  const original = { ...doc, blocks: doc.blocks.filter((b) => !isTranslation(b.node as Nodes)) }
  const lang = options.template === 'auto' ? detectLanguage(original).lang : options.template
  const title = titleOf(doc, input.fileName.replace(/\.(md|markdown|mdown|mkd)$/i, ''))
  const author = doc.frontmatter.author ?? doc.frontmatter.authors ?? doc.frontmatter['作者'] ?? ''
  const date = doc.frontmatter.date ?? doc.frontmatter['日期'] ?? ''
  const keywords = (doc.frontmatter.keywords ?? doc.frontmatter.tags ?? '').split(/[,，]/).map((k) => k.trim()).filter(Boolean)

  onProgress?.(msg('载入字体'))
  const charts = collectDiagrams(doc)
  const fonts = fontsFor(lang, doc.text)
  // 图表统一用思源黑体，字宽表也是按它算的。
  if (charts.length) for (const f of ['NotoSansSC-Regular.ttf', 'NotoSansSC-Bold.ttf']) if (!fonts.includes(f)) fonts.push(f)
  await engine.fonts(fonts)
  stop()

  onProgress?.(msg('读取图片'))
  const images = new Map<string, ImageAsset | null>()
  const files: { path: string; data: Uint8Array }[] = []
  await Promise.all(
    collectImages(doc).map(async (url, i) => {
      const data = await input.loadImage(url).catch(() => null)
      const kind = data && sniffImage(data)
      if (!data || !kind) return void images.set(url, null)
      const path = `/img/${i}.${kind}`
      files.push({ path, data })
      images.set(url, { path, ...imageSize(data, kind) })
    }),
  )
  const diagrams = new Map<string, ImageAsset | string>()
  if (charts.length) {
    onProgress?.(msg('绘制图表'))
    const { renderDiagram } = await import('../diagram/mermaid')
    for (const [i, code] of charts.entries()) {
      stop()
      const r = await renderDiagram(code, 'light').catch((e: Error) => ({ error: e.message, line: null }))
      if ('error' in r) {
        diagrams.set(code, r.error)
        continue
      }
      const path = `/img/diagram-${i}.svg`
      files.push({ path, data: new TextEncoder().encode(r.svg) })
      diagrams.set(code, { path, width: r.width, height: r.height })
    }
  }
  await engine.files(files)
  stop()

  const metrics = metricsOf(options, lang)
  const template = pruneFonts(buildTemplate({ options, lang, title, author, keywords }), fonts)
  const badMath = new Set<number>()
  const badImages = new Set<string>()
  const convert = () => toTypst({ doc, lang, metrics, images, title, author, date, toc: options.toc, tocDepth: options.tocDepth, breaks: options.breaks, badMath, badImages, diagrams })

  onProgress?.(msg('检查公式'))
  let out = convert()
  const items = out.math.map((code, i) => [i, code] as const).filter(([, code]) => code)
  if (items.length) {
    const unique = [...new Set(items.map(([, c]) => c))]
    const bad = await engine.check(`#set page(width: 100cm, height: auto)\n${MATH_PRELUDE}\n`, unique)
    const failed = new Set(bad.map(([i]) => unique[i]))
    for (const [i, c] of items) if (failed.has(c)) badMath.add(i)
    if (badMath.size) out = convert()
  }

  onProgress?.(msg('排版'))
  const helpers = '#let gap = h(0.2em, weak: true)\n// 零宽断行点：不在复制出来的文字里留下痕迹\n#let zb = h(0.01pt)\n'
  for (let round = 0; ; round++) {
    stop()
    const head = template + helpers
    const main = head + '\n' + out.code + '\n'
    const result = await engine.compile(main, '')
    if (result.ok && result.pdf) return { pdf: result.pdf, pages: result.pages, lang, title, issues: out.issues, source: main }
    // 错误落在哪个公式或图片上，就只替换那一个，再排一次。
    const before = badMath.size + badImages.size
    for (const d of result.diagnostics) {
      if (d.severity !== 'error' || d.start == null) continue
      const marks = [...main.slice(0, d.start + 1).matchAll(/\/\*([mi])(\d+)\*\//g)]
      const last = marks[marks.length - 1]
      if (!last) continue
      if (last[1] === 'm') badMath.add(+last[2])
      else badImages.add(out.imagePaths[+last[2]])
    }
    if (badMath.size + badImages.size === before || round >= 12) {
      const first = result.diagnostics.find((d) => d.severity === 'error')
      throw new TypesetError(msg`排版失败：${first?.message ?? msg('未知错误')}`, result.diagnostics)
    }
    out = convert()
  }
}
