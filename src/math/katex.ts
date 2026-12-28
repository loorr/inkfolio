import katex from 'katex'
import 'katex/contrib/mhchem'
import { msg } from '../platform/i18n'

/** 常见但 KaTeX 不认识的写法。阅读页和 PDF 共用这一份，两边表现一致。 */
export const MACROS: Record<string, string> = {
  // 网页和 PDF 都不做公式引用，标签直接忽略。
  '\\label': '\\@secondoftwo{#1}{}',
  '\\sideset': '\\mathop{{\\vphantom{#3}}#1\\!{#3}#2}',
  '\\overparen': '\\overgroup',
  '\\underparen': '\\undergroup',
  '\\widebar': '\\overline',
  '\\celsius': '^{\\circ}\\mathrm{C}',
}

/** KaTeX 选项：两处渲染必须一致，都从这里取。 */
export function katexOptions(tex: string, display: boolean) {
  const macros: Record<string, string> = {}
  // 作者自己用 \\newcommand 定义的同名命令优先，否则 KaTeX 会报“重复定义”。
  for (const [name, value] of Object.entries(MACROS)) if (!new RegExp(`(?:newcommand|def)\\s*\\{?\\\\${name.slice(1)}(?![A-Za-z])`).test(tex)) macros[name] = value
  return { displayMode: display, throwOnError: true, trust: false, strict: 'ignore' as const, maxExpand: 1000, maxSize: 50, macros }
}

export interface MathError {
  message: string
  /** 出错字符在公式里的位置（从 0 开始）；-1 表示未知。 */
  position: number
}

const cache = new Map<string, { html: string; error: MathError | null }>()
const LIMIT = 4000

export function explainMathError(e: unknown): MathError {
  const err = e as { rawMessage?: string; message?: string; position?: number }
  const raw = (err.rawMessage ?? err.message ?? String(e)).replace(/^KaTeX parse error:\s*/, '')
  const position = typeof err.position === 'number' ? err.position : -1
  let m: RegExpExecArray | null
  let message = raw
  if ((m = /Undefined control sequence: (\\.+)/.exec(raw))) message = msg`不认识的命令 ${m[1]}`
  else if ((m = /Expected '(.+?)', got '(.+?)'/.exec(raw))) message = m[2] === 'EOF' ? msg`公式提前结束，缺少 ${m[1]}` : msg`这里应为 ${m[1] === 'EOF' ? msg('公式结尾') : m[1]}，却遇到 ${m[2]}`
  else if (/Unexpected end of input/.test(raw)) message = msg('公式提前结束，可能少了右括号')
  else if ((m = /No such environment: (.+)/.exec(raw))) message = msg`不支持的环境 ${m[1]}`
  else if ((m = /Mismatch: Expected end of (.+), got/.exec(raw))) message = msg`环境 ${m[1]} 没有正确结束`
  else if (/Double superscript/.test(raw)) message = msg('连续两个上标，请用花括号分组')
  else if (/Double subscript/.test(raw)) message = msg('连续两个下标，请用花括号分组')
  else if (/Too many expansions/.test(raw)) message = msg('宏展开次数过多，可能有循环定义')
  else if ((m = /Can't use function '(.+?)' in (\w+) mode/.exec(raw))) message = msg`${m[1]} 不能用在${m[2] === 'math' ? msg('公式') : msg('文字##模式')}模式里`
  return { message, position }
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** 渲染一个公式。出错时返回可读的错误标记，不抛异常，也不影响其他公式。 */
export function renderMath(tex: string, display: boolean, prefix = ''): { html: string; error: MathError | null } {
  const key = `${display ? 'D' : 'I'}${prefix}\u0000${tex}`
  const hit = cache.get(key)
  if (hit) return hit
  let result: { html: string; error: MathError | null }
  try {
    result = {
      html: katex.renderToString(prefix + tex, katexOptions(tex, display)),
      error: null,
    }
  } catch (e) {
    const error = explainMathError(e)
    if (error.position >= 0) error.position = Math.max(-1, error.position - prefix.length)
    const at = error.position >= 0 && error.position < tex.length ? error.position : -1
    const src = at < 0 ? escapeHtml(tex) : `${escapeHtml(tex.slice(0, at))}<mark>${escapeHtml(tex.slice(at, at + 12))}</mark>${escapeHtml(tex.slice(at + 12))}`
    const tagName = display ? 'div' : 'span'
    result = {
      html: `<${tagName} class="math-error" role="note" tabindex="0" title="${msg('点击定位到源码')}"><code>${src}</code><span class="math-error-why">${msg`公式有误：${escapeHtml(error.message)}`}</span></${tagName}>`,
      error,
    }
  }
  if (cache.size >= LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(key, result)
  return result
}
