/**
 * 界面语言跟随浏览器：中文浏览器显示中文，其他一律英文。
 * 源码里直接写中文，用 msg 包起来；英文在 en.ts 里，以中文原文为键。漏译由 tests/i18n.test.ts 检查。
 * 同一个中文要译成不同的英文时，在后面加 ## 和说明，显示时会去掉。
 * 导出的 PDF、发给翻译服务的提示词跟着文档走，不用这里的语言。
 */
import { EN } from './en'

/** Worker 里没有 chrome.i18n，那里的 navigator.language 与界面语言一致。 */
const locale = () => globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'en'
export const LANG: 'zh' | 'en' = /^zh\b/i.test(locale()) ? 'zh' : 'en'
export const LOCALE = LANG === 'zh' ? 'zh-CN' : 'en'
/** 两句完整的话连着显示时放在中间：英文要空格，中文不要。 */
export const GAP = LANG === 'zh' ? '' : ' '

type Text = string | TemplateStringsArray
export const keyOf = (text: Text): string => (typeof text === 'string' ? text : text.reduce((a, s, i) => `${a}{${i - 1}}${s}`))
/** 当前语言的句子，里面的 {0}、{1} 还没有换成实际内容 */
export const pattern = (text: Text): string => {
  const key = keyOf(text)
  return LANG === 'en' ? (EN[key] ?? key) : key.replace(/##.*$/, '')
}
/** 英文的单复数写成 {0|page|pages}：第 0 项是 1 时用前一个词。 */
export const fill = (text: string, args: unknown[]): string =>
  args.length ? text.replace(/\{(\d+)(?:\|([^|}]*)\|([^|}]*))?\}/g, (_, i, one, many) => (one === undefined ? String(args[+i]) : String(args[+i]) === '1' ? one : many)) : text

/** msg('打开文件')，或者 msg`已另存为 ${name}` */
export const msg = (text: Text, ...args: unknown[]): string => fill(pattern(text), args)
