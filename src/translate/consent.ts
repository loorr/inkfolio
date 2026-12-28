/**
 * 正文第一次发给某个在线服务之前，先说明发给谁，用户点了同意才发。
 * 按接收方记录：换了服务或接口地址要重新问。本机翻译和本机运行的模型不用问。
 */
import { effective, GOOGLE_URL, SERVICE_NAMES, YOUDAO_URL, type TranslateConfig } from './config'
import { msg } from '../platform/i18n'

const KEY = 'sendConsent'

export interface Receiver {
  origin: string
  /** 给用户看的名称和网址 */
  name: string
  llm: boolean
}

export function receiverOf(input: TranslateConfig): Receiver | null {
  const c = effective(input)
  if (c.service === 'chrome') return null
  if (c.service === 'google') return { origin: new URL(GOOGLE_URL).origin, name: `${SERVICE_NAMES.google} (${new URL(GOOGLE_URL).host})`, llm: false }
  if (c.service === 'youdao') return { origin: YOUDAO_URL, name: `${SERVICE_NAMES.youdao} (${new URL(YOUDAO_URL).host})`, llm: false }
  if (!URL.canParse(c.llm.baseUrl)) return null
  const u = new URL(c.llm.baseUrl)
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return null
  return { origin: u.origin, name: u.host, llm: true }
}

async function agreed(): Promise<string[]> {
  const v: unknown = (await chrome.storage.local.get(KEY))[KEY]
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
}

export async function needsConsent(c: TranslateConfig): Promise<boolean> {
  const to = receiverOf(c)
  return !!to && !(await agreed()).includes(to.origin)
}

export async function setConsent(to: Receiver, yes: boolean): Promise<void> {
  const rest = (await agreed()).filter((o) => o !== to.origin)
  await chrome.storage.local.set({ [KEY]: yes ? [...rest, to.origin] : rest })
}

export const consentText = (to: Receiver): string =>
  to.llm
    ? msg`要翻译的文字会直接发送给 ${to.name}，为了保持前后一致，还会附上标题、目录、前后文和部分节选。`
    : msg`要翻译的文字会直接发送给${to.name}。`
