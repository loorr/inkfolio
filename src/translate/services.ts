/** 几类翻译服务的统一接口。只使用官方公开接口，请求直接从本机发往对应服务。 */
import type { Lang } from '../core/language'
import { BuiltinError, builtinTranslator } from './builtin'
import { GOOGLE_URL, SERVICE_NAMES, YOUDAO_URL, type LlmConfig, type TranslateConfig } from './config'
import { braceCodec, htmlCodec, xmlCodec, type Codec, type Encoded } from './pieces'
import { systemPrompt, userPrompt, type BatchContext, type Survey } from './prompt'
import { msg } from '../platform/i18n'

export type ErrorKind = 'auth' | 'quota' | 'rate' | 'network' | 'server' | 'format' | 'toolong' | 'config'

export class TranslateError extends Error {
  constructor(public kind: ErrorKind, message: string, public retryAfter = 0) {
    super(message)
  }
  /** 继续发请求也没有意义 */
  get fatal() {
    return this.kind === 'auth' || this.kind === 'quota' || this.kind === 'config'
  }
}

export interface Item {
  id: number
  text: string
  note?: string
}

export interface Service {
  name: string
  maxItems: number
  /** 每批最多多少字符 */
  maxChars: number
  /** 单段超过这个长度要先按句子切开 */
  maxItemChars: number
  concurrency: number
  /** 会利用上下文、术语和文体提示 */
  contextual: boolean
  codec(e: Encoded): Codec
  send(items: Item[], c: BatchContext, signal: AbortSignal): Promise<Map<number, string>>
}

const TIMEOUT = { mt: 30_000, llm: 240_000 }

/** 统一的请求入口：超时、断网、限流、鉴权失败都换成看得懂的说明；说明里不含密钥。 */
async function request(url: string, init: RequestInit, name: string, signal: AbortSignal, timeout: number): Promise<{ status: number; body: unknown; text: string }> {
  const limit = AbortSignal.timeout(timeout)
  let res: Response
  let text: string
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.any([signal, limit]), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
    text = await res.text()
  } catch (e) {
    if (signal.aborted) throw new DOMException(msg('已取消'), 'AbortError')
    if (limit.aborted) throw new TranslateError('network', msg`${name}超过 ${timeout / 1000} 秒没有响应`)
    throw new TranslateError('network', msg`连不上${name}：请检查网络、接口地址，以及是否允许 Quokkadown 访问这个网址（${(e as Error).message}）`)
  }
  let body: unknown = null
  try {
    body = JSON.parse(text)
  } catch {
    // 留给下面按状态码处理
  }
  if (!res.ok) {
    const e = (body as { error?: { message?: string; status?: string; code?: string | number } | string; message?: string } | null) ?? {}
    const detail = (typeof e.error === 'string' ? e.error : (e.error?.message ?? e.message ?? '')).replace(/\s+/g, ' ').slice(0, 200)
    const after = Number(res.headers.get('retry-after')) * 1000 || 0
    const say = (s: string) => `${name}${s}${detail ? msg`：${detail}` : msg`（${res.status}）`}`
    if (res.status === 402 || (/quota|balance|billing|daily limit|insufficient/i.test(detail) && !/rate/i.test(detail) && res.status !== 503)) throw new TranslateError('quota', say(msg('提示额度或余额不足')), after)
    if (res.status === 429 || /rate limit|too many/i.test(detail)) throw new TranslateError('rate', say(msg('提示请求太频繁')), after)
    if (res.status === 401 || res.status === 403) throw new TranslateError('auth', say(msg('拒绝了请求，请检查密钥和权限')))
    if (res.status === 404) throw new TranslateError('config', say(msg('找不到这个地址或模型')))
    if (res.status === 413) throw new TranslateError('toolong', say(msg('认为内容太长')))
    if (res.status >= 500 || res.status === 408) throw new TranslateError('server', say(msg('暂时出错')), after)
    // 谷歌的密钥错误也用 400。
    if (/api key/i.test(detail)) throw new TranslateError('auth', say(msg('拒绝了请求')))
    throw new TranslateError('config', say(msg('不接受这个请求')))
  }
  if (body === null) throw new TranslateError('format', msg`${name}返回的不是 JSON`)
  return { status: res.status, body, text }
}

// ---- Chrome 自带的本机翻译 ----

export function chromeService(target: Lang): Service {
  const name = SERVICE_NAMES.chrome
  return {
    // 引擎按顺序逐条处理，每批小一些，进度才看得见。
    name, maxItems: 6, maxChars: 1500, maxItemChars: 1500, concurrency: 1, contextual: false,
    codec: braceCodec,
    async send(items, _, signal) {
      const out = new Map<number, string>()
      try {
        const t = await builtinTranslator(target)
        for (const it of items) {
          signal.throwIfAborted()
          out.set(it.id, await t.translate(it.text, { signal }))
        }
      } catch (e) {
        if (signal.aborted) throw new DOMException(msg('已取消'), 'AbortError')
        if (e instanceof BuiltinError) throw new TranslateError('config', e.message)
        const err = e as DOMException
        if (err.name === 'QuotaExceededError') throw new TranslateError('toolong', msg('这一段太长'))
        throw new TranslateError('format', msg`${name}的翻译出错：${err.message}`)
      }
      return out
    },
  }
}

// ---- 谷歌云翻译 Basic（v2） ----

const GOOGLE_LANG: Record<Lang, string> = { zh: 'zh-CN', en: 'en' }

export function googleService(key: string, target: Lang): Service {
  const name = SERVICE_NAMES.google
  return {
    // 官方建议每次不超过 5000 字符、最多 128 段。
    name, maxItems: 100, maxChars: 4500, maxItemChars: 4500, concurrency: 4, contextual: false,
    codec: () => htmlCodec,
    async send(items, _, signal) {
      const { body } = await request(
        GOOGLE_URL,
        {
          method: 'POST',
          // 密钥放在请求头里，不出现在网址中。
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Goog-Api-Key': key },
          body: JSON.stringify({ q: items.map((i) => i.text), source: GOOGLE_LANG[target === 'zh' ? 'en' : 'zh'], target: GOOGLE_LANG[target], format: 'html', model: 'nmt' }),
        },
        name, signal, TIMEOUT.mt,
      )
      const list = (body as { data?: { translations?: { translatedText?: string }[] } }).data?.translations
      if (!Array.isArray(list) || list.length !== items.length) throw new TranslateError('format', msg`${name}返回的段落数量不对`)
      return new Map(items.map((it, i) => [it.id, list[i].translatedText ?? '']))
    },
  }
}

// ---- 有道智云 ----

const YOUDAO_LANG: Record<Lang, string> = { zh: 'zh-CHS', en: 'en' }
const YOUDAO_ERRORS: Record<string, [ErrorKind, string]> = {
  101: ['config', msg('缺少必填参数')], 102: ['config', msg('不支持这个语言方向')], 103: ['toolong', msg('文字太长')], 108: ['auth', msg('应用 ID 无效')], 110: ['auth', msg('这个应用没有绑定文本翻译服务，请到控制台绑定')],
  111: ['auth', msg('开发者账号无效')], 112: ['auth', msg('请求的服务无效')], 202: ['auth', msg('签名校验失败，请检查应用 ID 和应用密钥')], 203: ['auth', msg('当前 IP 不在应用的白名单里')], 205: ['auth', msg('应用的接入方式不是 API')],
  206: ['config', msg('时间戳无效，请检查电脑的时间')], 207: ['server', msg('请求重复')], 302: ['server', msg('翻译查询失败')], 303: ['server', msg('服务端异常')], 304: ['server', msg('翻译失败')],
  401: ['quota', msg('账户已欠费，请到控制台充值')], 411: ['rate', msg('请求太频繁')], 412: ['rate', msg('长文本请求太频繁')],
}

/** v3 签名里的 input：超过 20 个字符时取首尾各 10 个，中间放长度。 */
export const youdaoInput = (q: string) => (q.length <= 20 ? q : q.slice(0, 10) + q.length + q.slice(-10))

export async function youdaoSign(appKey: string, secret: string, q: string, salt: string, curtime: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(appKey + youdaoInput(q) + salt + curtime + secret))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function youdaoService({ appKey, secret, vocabId }: TranslateConfig['youdao'], target: Lang): Service {
  const name = SERVICE_NAMES.youdao
  const call = async (path: string, qs: string[], extra: Record<string, string>, signal: AbortSignal) => {
    const salt = crypto.randomUUID()
    const curtime = String(Math.floor(Date.now() / 1000))
    const form = new URLSearchParams()
    for (const q of qs) form.append('q', q)
    const fields = { from: YOUDAO_LANG[target === 'zh' ? 'en' : 'zh'], to: YOUDAO_LANG[target], appKey, salt, curtime, signType: 'v3', sign: await youdaoSign(appKey, secret, qs.join(''), salt, curtime), ...extra }
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    const { body } = await request(YOUDAO_URL + path, { method: 'POST', body: form }, name, signal, TIMEOUT.mt)
    const r = body as { errorCode?: string | number; errorIndex?: number[]; translateResults?: { translation?: string }[]; translation?: string[] }
    const code = String(r.errorCode ?? '')
    if (code !== '0' && !r.translateResults?.length) {
      const [kind, text] = YOUDAO_ERRORS[code] ?? ['server', msg('返回错误')]
      throw new TranslateError(kind, msg`${name}：${text}（错误码 ${code || msg('未知')}）`)
    }
    return r
  }
  return {
    name, maxItems: vocabId ? 1 : 50, maxChars: 4500, maxItemChars: 4500, concurrency: vocabId ? 4 : 2, contextual: false,
    codec: braceCodec,
    async send(items, _, signal) {
      if (vocabId) {
        // 批量接口的文档里没有术语表参数，用到术语表时改走单条接口。
        const r = await call('/api', [items[0].text], { vocabId, strict: 'true' }, signal)
        return new Map([[items[0].id, r.translation?.[0] ?? '']])
      }
      const r = await call('/v2/api', items.map((i) => i.text), {}, signal)
      // 部分失败时 errorIndex 列出出错的序号，结果里只有成功的那些。
      const failed = new Set(r.errorIndex ?? [])
      const ok = items.filter((_, i) => !failed.has(i))
      const list = r.translateResults ?? []
      if (list.length !== ok.length) throw new TranslateError('format', msg`${name}返回的段落数量不对`)
      return new Map(ok.map((it, i) => [it.id, list[i].translation ?? '']))
    },
  }
}

// ---- 兼容 OpenAI 对话接口的大模型 ----

export const chatUrl = (base: string) => {
  const b = base.trim().replace(/\/+$/, '')
  return /\/chat\/completions$/.test(b) ? b : b + '/chat/completions'
}

/** 从回答里取出 JSON：容忍思考过程、代码围栏和前后多余的话。 */
export function extractJson(content: string): unknown {
  const s = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s)?.[1]
  for (const c of [s, fenced, s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)]) {
    if (!c) continue
    try {
      return JSON.parse(c)
    } catch {
      // 试下一种
    }
  }
  return null
}

const noJson = new Set<string>()

export async function chat(c: LlmConfig, messages: { role: 'system' | 'user'; content: string }[], signal: AbortSignal, json = c.json): Promise<{ content: string; truncated: boolean }> {
  const url = chatUrl(c.baseUrl)
  const name = new URL(url).hostname
  const cacheKey = `${url}\n${c.model}`
  const useJson = json && !noJson.has(cacheKey)
  const body = {
    model: c.model.trim(), messages, stream: false,
    ...(c.temperature.trim() && Number.isFinite(+c.temperature) ? { temperature: +c.temperature } : {}),
    ...(useJson ? { response_format: { type: 'json_object' } } : {}),
    ...(c.extra.trim() ? (JSON.parse(c.extra) as object) : {}),
  }
  let r: Awaited<ReturnType<typeof request>>
  try {
    r = await request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(c.key.trim() ? { Authorization: `Bearer ${c.key.trim()}` } : {}) }, body: JSON.stringify(body) }, name, signal, TIMEOUT.llm)
  } catch (e) {
    // 有些服务不认识 response_format，去掉再试一次，之后都不再带。
    if (useJson && e instanceof TranslateError && e.kind === 'config' && /response_format|json/i.test(e.message)) {
      noJson.add(cacheKey)
      return chat(c, messages, signal, false)
    }
    throw e
  }
  const choice = (r.body as { choices?: { message?: { content?: string | { text?: string }[] | null }; finish_reason?: string }[] }).choices?.[0]
  if (!choice) throw new TranslateError('format', msg`${name} 的回答里没有内容`)
  const content = choice.message?.content
  const text = Array.isArray(content) ? content.map((x) => x.text ?? '').join('') : (content ?? '')
  if (choice.finish_reason === 'content_filter') throw new TranslateError('format', msg`${name} 因内容审核没有给出译文`)
  if (choice.finish_reason === 'insufficient_system_resource') throw new TranslateError('server', msg`${name} 暂时资源不足`)
  return { content: text, truncated: choice.finish_reason === 'length' }
}

export function llmService(config: TranslateConfig, target: Lang, survey: () => Survey | null): Service {
  const c = config.llm
  return {
    name: c.model || SERVICE_NAMES.llm, maxItems: 24, maxChars: 2600, maxItemChars: 6000, concurrency: c.concurrency, contextual: true,
    codec: () => xmlCodec,
    async send(items, ctx, signal) {
      const { content, truncated } = await chat(c, [{ role: 'system', content: systemPrompt(target, config.style, survey()) }, { role: 'user', content: userPrompt(target, items, ctx) }], signal)
      const data = extractJson(content) as { items?: { id?: number | string; text?: unknown }[] } | null
      const list = Array.isArray(data) ? data : data?.items
      if (!Array.isArray(list)) throw new TranslateError(truncated ? 'toolong' : 'format', truncated ? msg('回答太长被截断') : msg('回答不是约定的 JSON 格式'))
      const known = new Set(items.map((i) => i.id))
      const out = new Map<number, string>()
      for (const x of list) if (known.has(Number(x?.id)) && typeof x.text === 'string' && !out.has(Number(x.id))) out.set(Number(x.id), x.text)
      return out
    },
  }
}

export function createService(c: TranslateConfig, target: Lang, survey: () => Survey | null = () => null): Service {
  if (c.service === 'chrome') return chromeService(target)
  if (c.service === 'google') return googleService(c.google.key.trim(), target)
  if (c.service === 'youdao') return youdaoService({ appKey: c.youdao.appKey.trim(), secret: c.youdao.secret.trim(), vocabId: c.youdao.vocabId.trim() }, target)
  return llmService(c, target, survey)
}
