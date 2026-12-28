/**
 * Chrome 自带的本机翻译（Translator API，桌面版 Chrome 138 起，扩展页面可用）。
 * 不需要密钥，不收费，语言包下载后在本机运行，正文不会发送出去。
 */
import type { Lang } from '../core/language'
import { BROWSER } from '../platform/browser'
import { msg } from '../platform/i18n'

interface NativeTranslator {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>
  destroy?(): void
}
interface Monitor {
  addEventListener(type: 'downloadprogress', f: (e: { loaded: number }) => void): void
}
interface Pair {
  sourceLanguage: string
  targetLanguage: string
}
interface TranslatorStatic {
  availability(pair: Pair): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>
  create(options: Pair & { monitor?: (m: Monitor) => void }): Promise<NativeTranslator>
}

const api = () => (globalThis as { Translator?: TranslatorStatic }).Translator
const pairTo = (target: Lang): Pair => ({ sourceLanguage: target === 'zh' ? 'en' : 'zh', targetLanguage: target })

export type BuiltinStatus = 'missing' | 'unavailable' | 'downloadable' | 'downloading' | 'available'

export async function builtinStatus(target: Lang): Promise<BuiltinStatus> {
  const t = api()
  if (!t) return 'missing'
  try {
    return await t.availability(pairTo(target))
  } catch {
    return 'unavailable'
  }
}

/** 语言包的下载进度，0 到 1；没有在下载时为 null。 */
let progress: number | null = null
const listeners = new Set<() => void>()
export const onDownload = (f: () => void) => (listeners.add(f), () => void listeners.delete(f))
export const downloadProgress = () => progress
const report = (v: number | null) => {
  progress = v
  listeners.forEach((f) => f())
}

export class BuiltinError extends Error {}

const ready = new Map<Lang, Promise<NativeTranslator>>()

/** 取得翻译器。第一次使用要下载语言包，必须由点击或按键触发。 */
export function builtinTranslator(target: Lang): Promise<NativeTranslator> {
  const old = ready.get(target)
  if (old) return old
  const t = api()
  if (!t) return Promise.reject(new BuiltinError(msg`这个浏览器没有自带翻译，需要桌面版 ${BROWSER.name} ${BROWSER.translator} 或更新的版本。也可以在翻译设置里填写谷歌云或有道的密钥`))
  let downloading = false
  const made = t
    .create({
      ...pairTo(target),
      monitor: (m) =>
        m.addEventListener('downloadprogress', (e) => {
          downloading = true
          report(Math.min(1, Math.max(0, e.loaded)))
        }),
    })
    .catch((e: DOMException) => {
      ready.delete(target)
      const why =
        e.name === 'NotAllowedError'
          ? msg('第一次使用要下载语言包，请再点一次翻译')
          : e.name === 'NotSupportedError'
            ? msg`这台电脑不支持 ${BROWSER.name} 自带的翻译（可能是硬件、磁盘空间或管理员的限制）。可以在翻译设置里改用谷歌云或有道`
            : msg`${BROWSER.name} 自带的翻译没有准备好：${e.message}`
      throw new BuiltinError(why)
    })
    .finally(() => downloading && report(null))
  ready.set(target, made)
  return made
}
