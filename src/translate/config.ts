/** 翻译服务的设置。密钥加密后只存在本机的扩展存储里，不进入源码、日志和导出文件。 */
import type { Lang } from '../core/language'
import { BROWSER } from '../platform/browser'
import { seal, unseal, type Sealed } from '../platform/secrets'
import { msg } from '../platform/i18n'

export type ServiceId = 'chrome' | 'google' | 'youdao' | 'llm'
export type DocStyle = 'auto' | 'technical' | 'academic' | 'business' | 'literary' | 'general'

export interface LlmConfig {
  baseUrl: string
  key: string
  model: string
  /** 空字符串表示不传，使用服务的默认值 */
  temperature: string
  /** 要求返回 JSON；服务不支持时自动改为普通文本 */
  json: boolean
  /** 附加到请求里的 JSON 字段 */
  extra: string
  concurrency: number
}

export interface TranslateConfig {
  service: ServiceId
  /** auto：中文译成英文，其他译成中文 */
  target: 'auto' | Lang
  style: DocStyle
  /** 每行一条：原文 = 译文 */
  glossary: string
  /** 大模型翻译前先通读全文，统一术语和语气 */
  survey: boolean
  google: { key: string }
  youdao: { appKey: string; secret: string; vocabId: string }
  llm: LlmConfig
  /** 关闭浏览器后忘掉密钥 */
  sessionOnly: boolean
}

export const DEFAULT_CONFIG: TranslateConfig = {
  service: 'chrome', target: 'auto', style: 'auto', glossary: '', survey: true,
  google: { key: '' }, youdao: { appKey: '', secret: '', vocabId: '' },
  llm: { baseUrl: '', key: '', model: '', temperature: '', json: true, extra: '', concurrency: 3 },
  sessionOnly: false,
}

/** 常用服务的地址和推荐参数。模型名称会更新，以服务商控制台为准。 */
export const LLM_PRESETS: { id: string; name: string; baseUrl: string; model: string; extra: string; temperature: string; keyUrl: string }[] = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', extra: '{"thinking":{"type":"disabled"}}', temperature: '1', keyUrl: 'https://platform.deepseek.com' },
  { id: 'minimax', name: msg('MiniMax（国内）'), baseUrl: 'https://api.minimax.cn/v1', model: 'MiniMax-M3.1-Flash', extra: '{"reasoning_effort":"low"}', temperature: '', keyUrl: 'https://platform.minimax.cn' },
  { id: 'minimax-intl', name: msg('MiniMax（国际）'), baseUrl: 'https://api.minimax.io/v1', model: 'MiniMax-M3.1-Flash', extra: '{"reasoning_effort":"low"}', temperature: '', keyUrl: 'https://platform.minimax.io' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: '', extra: '', temperature: '', keyUrl: 'https://platform.openai.com' },
  { id: 'local', name: msg('本机模型（Ollama 等）'), baseUrl: 'http://localhost:11434/v1', model: '', extra: '', temperature: '', keyUrl: '' },
]

export const SERVICE_NAMES: Record<ServiceId, string> = { chrome: msg`${BROWSER.name} 自带`, google: msg('谷歌云翻译'), youdao: msg('有道智云'), llm: msg('大模型接口') }

/** 价格和额度取自各家官网，2026 年 12 月 27 日查看。 */
export const SERVICE_NOTES: Record<ServiceId, { key: string; price: string; limit: string; link: string }> = {
  chrome: {
    key: msg('不需要密钥，也不需要注册。'),
    price: msg('免费，没有字数限制。'),
    limit: msg`用${BROWSER.model}在本机翻译，正文不会发送出去。需要桌面版 ${BROWSER.name} ${BROWSER.translator} 或更新的版本，第一次使用要联网下载语言包。译文质量通常不如大模型。`,
    link: '',
  },
  google: {
    key: msg('需要谷歌云项目和 API 密钥，并启用 Cloud Translation API。建议把密钥限制为只能调用这个 API。'),
    price: msg('每月前 50 万字符免费，之后每 100 万字符 20 美元，记号和空格也计费。'),
    limit: msg('中国大陆的网络通常无法直接访问。'),
    link: 'https://cloud.google.com/translate/pricing',
  },
  youdao: {
    key: msg('需要有道智云的应用 ID 和应用密钥，应用里要绑定“文本翻译”服务。'),
    price: msg('中英互译每 100 万字符 48 元，新用户有 50 元体验金。'),
    limit: msg('单次最多 5000 字符，Quokkadown 会自动分批。'),
    link: 'https://ai.youdao.com/DOCSIRMA/html/trans/price/wbfy/index.html',
  },
  llm: {
    key: msg('兼容 OpenAI 对话接口的服务都可以用，例如 DeepSeek、MiniMax，或者本机运行的模型。'),
    price: msg('按服务商的 token 价格计费，费用以对方账单为准。'),
    limit: msg('质量和速度取决于模型。'),
    link: '',
  },
}

const KEY = 'translate'
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function mergeConfig(stored: unknown): TranslateConfig {
  const fill = <T,>(base: T, v: unknown): T => {
    if (!isObject(base)) return typeof v === typeof base ? (v as T) : base
    return Object.fromEntries(Object.entries(base).map(([k, d]) => [k, fill(d, isObject(v) ? v[k] : undefined)])) as T
  }
  const c = fill(DEFAULT_CONFIG, stored)
  if (!Object.hasOwn(SERVICE_NAMES, c.service)) c.service = 'chrome'
  if (!['auto', 'zh', 'en'].includes(c.target)) c.target = 'auto'
  c.llm.concurrency = Math.min(8, Math.max(1, Math.round(c.llm.concurrency) || 3))
  return c
}

const withoutSecrets = (c: TranslateConfig): TranslateConfig => ({ ...c, google: { key: '' }, youdao: { ...c.youdao, appKey: '', secret: '' }, llm: { ...c.llm, key: '' } })

const secretsOf = (c: TranslateConfig) => ({ google: { key: c.google.key }, youdao: { appKey: c.youdao.appKey, secret: c.youdao.secret }, llm: { key: c.llm.key } })
const hasSecrets = (c: TranslateConfig) => !!(c.google.key || c.youdao.appKey || c.youdao.secret || c.llm.key)

function withSecrets(c: TranslateConfig, secrets: unknown): TranslateConfig {
  const s = isObject(secrets) ? secrets : {}
  const part = (k: 'google' | 'youdao' | 'llm') => (isObject(s[k]) ? s[k] : {})
  return mergeConfig({ ...c, google: { ...c.google, ...part('google') }, youdao: { ...c.youdao, ...part('youdao') }, llm: { ...c.llm, ...part('llm') } })
}

/** 加密要等，读写排队进行，先改的不会盖掉后改的。 */
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
  const mine = queue.then(run)
  queue = mine.catch(() => undefined)
  return mine
}

export const loadConfig = (): Promise<TranslateConfig> => inTurn(async () => {
  const stored: unknown = (await chrome.storage.local.get(KEY))[KEY]
  const local = mergeConfig(stored)
  if (local.sessionOnly) {
    const session = (await chrome.storage.session.get(KEY))[KEY]
    return session ? { ...mergeConfig(session), sessionOnly: true } : local
  }
  if (hasSecrets(local)) {
    // 1.2.0 及更早的版本没有加密，读到就换成加密的。
    await write(local)
    return local
  }
  const sealed = isObject(stored) ? stored.sealed : null
  return sealed ? withSecrets(local, await unseal(sealed as Sealed)) : local
})

export const saveConfig = (c: TranslateConfig): Promise<void> => inTurn(() => write(c))

async function write(c: TranslateConfig): Promise<void> {
  if (!c.sessionOnly) {
    try {
      const sealed = hasSecrets(c) ? { sealed: await seal(secretsOf(c)) } : {}
      await chrome.storage.local.set({ [KEY]: { ...withoutSecrets(c), ...sealed } })
      await chrome.storage.session?.remove(KEY)
      return
    } catch (e) {
      // 宁可关闭浏览器后要重填，也不把密钥明文写进磁盘。
      console.warn('密钥没有加密成功，只保留到浏览器关闭', e)
      c = { ...c, sessionOnly: true }
    }
  }
  await chrome.storage.session.set({ [KEY]: c })
  await chrome.storage.local.set({ [KEY]: withoutSecrets(c) })
}

/** 还差什么才能用；都齐了返回 null。 */
export function missing(c: TranslateConfig): string | null {
  if (c.service === 'chrome') return null
  if (c.service === 'google') return c.google.key.trim() ? null : msg('还没有填写谷歌云的 API 密钥')
  if (c.service === 'youdao') return c.youdao.appKey.trim() && c.youdao.secret.trim() ? null : msg('还没有填写有道智云的应用 ID 和应用密钥')
  if (!c.llm.baseUrl.trim()) return msg('还没有填写接口地址')
  try {
    const u = new URL(c.llm.baseUrl)
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(u.hostname)
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return msg('接口地址要用 https，只有本机和内网地址可以用 http')
  } catch {
    return msg('接口地址格式不对，应当类似 https://api.deepseek.com')
  }
  if (!c.llm.model.trim()) return msg('还没有填写模型名称')
  if (c.llm.extra.trim()) {
    try {
      if (!isObject(JSON.parse(c.llm.extra))) throw 0
    } catch {
      return msg('附加参数不是合法的 JSON 对象')
    }
  }
  return null
}

/** 实际使用的设置：谷歌云或有道还没填密钥时，先用 Chrome 自带的免费翻译。 */
export function effective(c: TranslateConfig): TranslateConfig {
  return (c.service === 'google' || c.service === 'youdao') && missing(c) ? { ...c, service: 'chrome' } : c
}

export const GOOGLE_URL = 'https://translation.googleapis.com/language/translate/v2'
export const YOUDAO_URL = 'https://openapi.youdao.com'

/** 需要向 Chrome 申请访问权限的网址。只申请所选服务的那一个；本机翻译不需要。 */
export function originOf(c: TranslateConfig): string | null {
  if (c.service === 'chrome') return null
  if (c.service === 'google') return new URL(GOOGLE_URL).origin + '/*'
  if (c.service === 'youdao') return YOUDAO_URL + '/*'
  // 匹配规则里不能带端口。
  const u = new URL(c.llm.baseUrl)
  return `${u.protocol}//${u.hostname}/*`
}

export interface Term {
  from: string
  to: string
}

/** 术语表：每行“原文 = 译文”，也接受制表符、箭头和冒号。 */
export function parseGlossary(text: string): Term[] {
  const out: Term[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const m = /^(.+?)\s*(?:=>|->|→|=|\t|：|:)\s*(.+)$/.exec(line.trim())
    if (m) out.push({ from: m[1].trim(), to: m[2].trim() })
  }
  return out
}

/** 只挑出这段文字里真正出现的术语；两个方向都认。 */
export function termsIn(terms: Term[], text: string, target: Lang): Term[] {
  const low = text.toLowerCase()
  const isTarget = (s: string) => (target === 'zh') === /\p{Script=Han}/u.test(s)
  return terms
    .map((t) => (isTarget(t.from) && !isTarget(t.to) ? { from: t.to, to: t.from } : t))
    .filter((t) => low.includes(t.from.toLowerCase()))
}
