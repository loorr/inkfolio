/**
 * Mermaid 图表 → 静态 SVG。阅读页和 PDF 用同一份字体、同一套字宽表，两边的版面一致。
 * Mermaid 13 不需要浏览器的 DOM，所以测试里跑的就是真实的渲染过程。
 * 整个库按需载入：没有图表的文档不会读取它。
 */
import type { Mermaid } from 'mermaid'
import type { FontTable } from '@mermaid-js/core/text'
import { msg } from '../platform/i18n'

export type DiagramTheme = 'light' | 'dark'

export interface Diagram {
  svg: string
  width: number
  height: number
}
export interface DiagramError {
  error: string
  /** 出错的行，相对图表源码，从 1 开始 */
  line: number | null
}
export type DiagramResult = Diagram | DiagramError

export const isDiagramLang = (lang: string | null | undefined): boolean => /^mermaid$/i.test((lang ?? '').trim().split(/[\s,{:]/)[0])

let lib: Promise<Mermaid> | null = null
const load = () =>
  (lib ??= Promise.all([import('mermaid'), import('./noto-sans-sc.json')]).then(
    ([{ default: mermaid }, { default: table }]) => {
      mermaid.initialize({
        startOnLoad: false,
        // 图表文字里的脚本、回调和危险链接一律不生效，文档也改不了这一项。
        securityLevel: 'strict',
        deterministic: true,
        fontTables: [table as FontTable],
        fontFamily: '"Noto Sans SC", sans-serif',
        // 颜色直接写成数值：PDF 引擎的 SVG 渲染器不认识 CSS 变量和滤镜。
        output: { cssVariables: false },
        themeVariables: { dropShadow: 'none' },
        // 默认的甘特图和报文图比页面宽得多，缩进版心后字太小。文档自己写了宽度时以文档为准。
        gantt: { useWidth: 760 },
        packet: { bitWidth: 22 },
      })
      return mermaid
    },
    (e) => {
      lib = null
      throw e
    },
  ))

const cache = new Map<string, Promise<DiagramResult>>()
const LIMIT = 120
let serial = 0

/** 相同的源码只画一次。语法有误时返回说明，不抛异常。 */
export function renderDiagram(code: string, theme: DiagramTheme): Promise<DiagramResult> {
  const key = theme + '\u0000' + code
  let hit = cache.get(key)
  if (hit) cache.delete(key)
  else hit = draw(code, theme)
  cache.set(key, hit)
  if (cache.size > LIMIT) cache.delete(cache.keys().next().value!)
  return hit
}

async function draw(code: string, theme: DiagramTheme): Promise<DiagramResult> {
  if (!code.trim()) return { error: msg('图表是空的'), line: null }
  const mermaid = await load()
  try {
    const { svg, width, height } = await mermaid.render(`mermaid-${++serial}`, code, { config: { theme: theme === 'dark' ? 'dark' : 'default' } })
    return { svg, width, height }
  } catch (e) {
    const message = (e as Error).message ?? String(e)
    const at = /line (\d+)/.exec(message)
    return { error: message.split('\n')[0].slice(0, 300), line: at ? +at[1] : null }
  }
}
