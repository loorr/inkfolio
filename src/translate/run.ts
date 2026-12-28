/** 翻译一篇文档：分批、并发、重试、校验、退路。与界面和运行环境无关。 */
import { detectLanguage, type Lang } from '../core/language'
import { outlineOf, titleOf } from '../core/outline'
import type { ParsedDoc } from '../core/parse'
import { parseGlossary, termsIn, type Term, type TranslateConfig } from './config'
import { canonical, plainOf, type Encoded, type Piece } from './pieces'
import { surveyPrompt, type BatchContext, type Survey } from './prompt'
import { assembleChecked, collectSegments, renderSegment, type Segment } from './segment'
import { chat, createService, extractJson, TranslateError, type Item, type Service } from './services'
import { msg } from '../platform/i18n'

export const targetOf = (c: TranslateConfig, doc: ParsedDoc): Lang => (c.target === 'auto' ? (detectLanguage(doc).lang === 'zh' ? 'en' : 'zh') : c.target)

export interface Failure {
  id: number
  text: string
  message: string
}

export interface Progress {
  done: number
  total: number
  stage: string
}

export interface TranslateInput {
  doc: ParsedDoc
  fileName: string
  config: TranslateConfig
  target: Lang
  signal: AbortSignal
  onProgress?: (p: Progress) => void
  /** 每完成一批就给出当前的完整译文，未译的部分仍是原文 */
  onPartial?: (text: string) => void
  /** 同一篇文档里已经译好的段落，重试和继续时复用 */
  memory?: Map<string, string>
  /** 测试时缩短等待 */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

export interface TranslateResult {
  text: string
  failures: Failure[]
  total: number
  /** 中途停止的原因；正常完成为 null */
  stopped: Error | null
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(id)
      reject(new DOMException(msg('已取消'), 'AbortError'))
    }
    if (signal.aborted) return stop()
    const id = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })

const SENTENCE = /(?<=[。！？；…]["”’」』）)]?|[.!?;]["”’)]?\s)/u

/** 过长的段落按句子切开，只在记号外面切。 */
export function splitLong(e: Encoded, size: (e: Encoded) => number, limit: number): Piece[][] {
  if (size(e) <= limit) return [e.pieces]
  const parts: Piece[][] = [[]]
  let depth = 0
  for (const p of e.pieces) {
    if (typeof p !== 'string' || depth) {
      if (typeof p !== 'string') depth += p.k === 'open' ? 1 : p.k === 'close' ? -1 : 0
      parts[parts.length - 1].push(p)
      continue
    }
    for (const sentence of p.split(SENTENCE)) {
      for (let i = 0; i < sentence.length; i += limit) {
        const s = sentence.slice(i, i + limit)
        const now = parts[parts.length - 1]
        if (now.length && size({ pieces: [...now, s], tokens: e.tokens }) > limit) parts.push([s])
        else now.push(s)
      }
    }
  }
  return parts
}

/** 按章节分批：同一章节的段落尽量放在一起，超出上限才拆。 */
export function makeBatches(segments: Segment[], sizes: number[], service: Pick<Service, 'maxItems' | 'maxChars'>): number[][] {
  const out: number[][] = []
  let now: number[] = []
  let size = 0
  const flush = () => {
    if (now.length) out.push(now)
    now = []
    size = 0
  }
  segments.forEach((s, i) => {
    const full = now.length >= service.maxItems || size + sizes[i] > service.maxChars
    // 已经装了大半时，遇到新章节就另起一批，上下文更完整。
    const turn = now.length > 0 && s.section !== segments[now[now.length - 1]].section && size > service.maxChars * 0.6
    if (now.length && (full || turn)) flush()
    now.push(i)
    size += sizes[i]
  })
  flush()
  return out
}

export interface Estimate {
  segments: number
  /** 需要翻译的原文字符数 */
  chars: number
  /** 实际发送的字符数（含记号） */
  sent: number
}

export function estimate(doc: ParsedDoc, config: TranslateConfig, target: Lang): Estimate {
  const service = createService(config, target)
  const seen = new Set<string>()
  let sent = 0
  let chars = 0
  let count = 0
  for (const s of collectSegments(doc, target)) {
    const key = canonical(s)
    if (seen.has(key)) continue
    seen.add(key)
    count++
    chars += s.text.length
    sent += [...service.codec(s).encode(s)].length
  }
  return { segments: count, chars, sent }
}

export async function translateDocument(input: TranslateInput): Promise<TranslateResult> {
  const { doc, config, target, signal, onProgress, onPartial } = input
  const wait = input.wait ?? pause
  const memory = input.memory ?? new Map<string, string>()
  const glossary = parseGlossary(config.glossary)
  let survey: Survey | null = null
  const service = createService(config, target, () => survey)
  const all = collectSegments(doc, target)
  const title = titleOf(doc, input.fileName.replace(/\.\w+$/, ''))

  // 完全相同的段落只翻一次（例如元数据标题和一级标题）。
  const keyOf = (s: Segment) => `${s.kind === 'alt' || s.kind === 'title' ? 'heading' : s.kind}\u0000${canonical(s)}`
  const groups = new Map<string, Segment[]>()
  for (const s of all) groups.set(keyOf(s), [...(groups.get(keyOf(s)) ?? []), s])
  const results = new Map<number, string>()
  const failures = new Map<number, Failure>()
  /** 已译段落的纯文字，给后面的批次当上文 */
  const spoken = new Map<number, string>()
  const todo: Segment[] = []

  const accept = (s: Segment, text: string): string | null => {
    const r = renderSegment(s, service.codec(s).decode(text))
    if ('error' in r) return r.error
    for (const twin of groups.get(keyOf(s))!) {
      const own = twin === s ? r : renderSegment(twin, service.codec(twin).decode(text))
      if ('markdown' in own) results.set(twin.id, own.markdown)
    }
    memory.set(keyOf(s), text)
    failures.delete(s.id)
    spoken.set(s.id, plainOf(service.codec(s).decode(text)))
    return null
  }
  for (const group of groups.values()) {
    const old = memory.get(keyOf(group[0]))
    if (old === undefined || accept(group[0], old) !== null) todo.push(group[0])
  }
  const total = groups.size
  let done = total - todo.length
  const report = (stage: string) => onProgress?.({ done, total, stage })
  const text = () => assembleChecked(doc, all, results)
  if (done && todo.length) onPartial?.(text().text)

  /** 限流、断网和服务端错误自动重试，等待时间逐次加倍。 */
  const send = async (items: Item[], c: BatchContext): Promise<Map<number, string>> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await service.send(items, c, signal)
      } catch (e) {
        if (!(e instanceof TranslateError) || !['rate', 'network', 'server'].includes(e.kind) || attempt >= 4) throw e
        const ms = Math.min(60_000, Math.max(e.retryAfter, 1000 * 2 ** attempt * (0.8 + Math.random() * 0.4)))
        report(msg`${e.message.split(msg('：'))[0]}，${Math.ceil(ms / 1000)} 秒后重试`)
        await wait(ms, signal)
      }
    }
  }
  const contextOf = (s: Segment, text: string): BatchContext => {
    const at = all.indexOf(s)
    const before = service.contextual ? all.slice(Math.max(0, at - 3), at).filter((x) => x.kind !== 'cell' && x.kind !== 'alt').slice(-2).map((x) => ({ source: x.text.slice(0, 400), target: spoken.get(x.id)?.slice(0, 400) ?? null })) : []
    const terms = new Map<string, Term>()
    // 用户自己的术语表优先于通读得到的术语。
    for (const t of [...termsIn(survey?.terms ?? [], text, target), ...termsIn(glossary, text, target)]) terms.set(t.from.toLowerCase(), t)
    return { title, path: s.path, before, terms: [...terms.values()].slice(0, 40) }
  }

  const encodeText = (s: Segment) => service.codec(s).encode(s)
  /** 一批的处理：整批发送 → 有问题的逐段重发并说明问题 → 再不行就拆开记号翻译。 */
  const handle = async (batch: Segment[]): Promise<void> => {
    signal.throwIfAborted()
    const problems = new Map<number, string>()
    try {
      const got = await send(batch.map((s) => ({ id: s.id, text: encodeText(s) })), contextOf(batch[0], batch.map((s) => s.text).join('\n')))
      for (const s of batch) {
        const t = got.get(s.id)
        const error = t === undefined ? msg('缺少这一项') : accept(s, t)
        if (error) problems.set(s.id, error)
        else done++
      }
    } catch (e) {
      if (!(e instanceof TranslateError) || !['toolong', 'format'].includes(e.kind)) throw e
      // 回答太长或格式不对：对半拆开再试。
      if (batch.length > 1) {
        const mid = Math.ceil(batch.length / 2)
        await handle(batch.slice(0, mid))
        await handle(batch.slice(mid))
        return
      }
      problems.set(batch[0].id, e.message)
    }
    for (const s of batch) {
      const note = problems.get(s.id)
      if (!note) continue
      try {
        const error = (await again(s, note)) ?? null
        if (error) failures.set(s.id, { id: s.id, text: s.text, message: error })
      } catch (e) {
        if (!(e instanceof TranslateError) || e.fatal) throw e
        failures.set(s.id, { id: s.id, text: s.text, message: e.message })
      }
      done++
    }
  }
  const again = async (s: Segment, note: string): Promise<string | null> => {
    let error: string | null = note
    if (service.contextual) {
      const got = await send([{ id: s.id, text: encodeText(s), note }], contextOf(s, s.text)).catch((e) => {
        if (e instanceof TranslateError && (e.kind === 'format' || e.kind === 'toolong')) return new Map<number, string>()
        throw e
      })
      const t = got.get(s.id)
      if (t !== undefined) error = accept(s, t)
      if (!error) return null
    }
    // 退路：记号之间的文字分开翻译。语序可能不如整句自然，但公式和代码一定不会丢。
    const parts = s.pieces.map((p, i) => ({ p, i })).filter((x): x is { p: string; i: number } => typeof x.p === 'string' && /\p{L}/u.test(x.p))
    if (!s.tokens.length || !parts.length) return error
    const plain = (t: string): Encoded => ({ pieces: [t], tokens: [] })
    const out = [...s.pieces]
    for (let k = 0; k < parts.length; k += service.maxItems) {
      const chunk = parts.slice(k, k + service.maxItems)
      const got = await send(chunk.map(({ p, i }) => ({ id: i, text: service.codec(plain(p)).encode(plain(p)) })), contextOf(s, s.text))
      for (const { p, i } of chunk) {
        const t = got.get(i)
        if (t === undefined) return error
        const value = plainOf(service.codec(plain(p)).decode(t))
        // 切开时丢掉的首尾空格补回来。
        const glue = target === 'en' ? ' ' : ''
        const prev = out[i - 1] !== undefined && !/^[\s,.;:!?)，。；：！？）]/.test(value) ? glue : ''
        const next = i + 1 < s.pieces.length ? (/[\s(（]$/.test(value) ? '' : glue) : ''
        out[i] = prev + value + next
      }
    }
    return accept(s, service.codec(s).encode({ pieces: out, tokens: s.tokens }))
  }
  /** 超长段落：切成几段分别翻译，再拼起来。 */
  const long = async (s: Segment): Promise<void> => {
    const size = (e: Encoded) => service.codec(s).encode(e).length
    const texts: string[] = []
    for (const pieces of splitLong(s, size, service.maxItemChars * 0.8)) {
      const got = await send([{ id: s.id, text: service.codec(s).encode({ pieces, tokens: s.tokens }) }], contextOf(s, s.text))
      texts.push(got.get(s.id) ?? '')
    }
    const error = texts.every(Boolean) ? accept(s, texts.join(target === 'en' ? ' ' : '')) : msg('服务没有返回译文')
    if (error) failures.set(s.id, { id: s.id, text: s.text, message: error })
    done++
  }

  let stopped: Error | null = null
  try {
    if (config.service === 'llm' && config.survey && todo.reduce((n, s) => n + s.text.length, 0) > 1500) {
      report(msg('通读全文，统一术语'))
      survey = await readThrough(doc, config, target, signal).catch((e) => {
        if (signal.aborted || (e instanceof TranslateError && e.fatal)) throw e
        return null
      })
    }
    report(msg('翻译中'))
    const sizes = todo.map((s) => encodeText(s).length)
    const jobs: (() => Promise<void>)[] = []
    const normal = todo.filter((_, i) => sizes[i] <= service.maxItemChars)
    for (const b of makeBatches(normal, normal.map((s) => sizes[todo.indexOf(s)]), service)) jobs.push(() => handle(b.map((i) => normal[i])))
    for (const [i, s] of todo.entries()) if (sizes[i] > service.maxItemChars) jobs.push(() => long(s))
    let next = 0
    let broken: Error | null = null
    const worker = async () => {
      while (next < jobs.length && !broken) {
        const job = jobs[next++]
        try {
          await job()
        } catch (e) {
          broken ??= e as Error
          return
        }
        report(msg('翻译中'))
        onPartial?.(text().text)
      }
    }
    await Promise.all(Array.from({ length: Math.min(service.concurrency, jobs.length) }, worker))
    if (broken) throw broken
  } catch (e) {
    stopped = e as Error
  }
  const final = text()
  for (const id of final.reverted) {
    const s = all[id]
    memory.delete(keyOf(s))
    failures.set(id, { id, text: s.text, message: msg('译文改变了文档结构，已退回原文') })
  }
  report(stopped ? msg('已停止') : msg('完成'))
  return { text: final.text, failures: [...failures.values()].sort((a, b) => a.id - b.id), total, stopped }
}

/** 大模型先通读目录和节选，定下文体和术语。 */
async function readThrough(doc: ParsedDoc, config: TranslateConfig, target: Lang, signal: AbortSignal): Promise<Survey | null> {
  const outline = outlineOf(doc).map((o) => `${'  '.repeat(o.level - 1)}${o.text}`).join('\n').slice(0, 3000)
  const texts = collectSegments(doc, target).filter((s) => s.kind === 'paragraph').map((s) => s.text)
  // 开头最能说明文体，后面均匀抽样以覆盖各章节的术语。
  const head = texts.slice(0, 6)
  const rest = texts.slice(6)
  const step = Math.max(1, Math.ceil(rest.length / 24))
  const excerpt = [...head, ...rest.filter((_, i) => i % step === 0)].join('\n').slice(0, 9000)
  const [system, user] = surveyPrompt(target, outline, excerpt)
  const { content } = await chat(config.llm, [{ role: 'system', content: system }, { role: 'user', content: user }], signal)
  const data = extractJson(content) as { style?: unknown; terms?: { from?: unknown; to?: unknown }[] } | null
  if (!data) return null
  const terms = (Array.isArray(data.terms) ? data.terms : []).flatMap((t) => (typeof t?.from === 'string' && typeof t.to === 'string' && t.from.length < 60 && t.to.length < 80 ? [{ from: t.from, to: t.to }] : [])).slice(0, 30)
  return { style: typeof data.style === 'string' ? data.style.slice(0, 400) : '', terms }
}

/** 翻译一小段纯文字（选中翻译、测试连接）。 */
export async function translateText(text: string, config: TranslateConfig, target: Lang, signal: AbortSignal, context: Partial<BatchContext> = {}): Promise<string> {
  const service = createService(config, target)
  const out: string[] = []
  for (const para of text.split(/\n+/).map((p) => p.trim()).filter(Boolean)) {
    const e: Encoded = { pieces: [para], tokens: [] }
    for (const pieces of splitLong(e, (x) => service.codec(x).encode(x).length, service.maxItemChars * 0.8)) {
      const part = { pieces, tokens: [] }
      const got = await service.send([{ id: 1, text: service.codec(part).encode(part) }], { title: '', path: [], before: [], ...context, terms: termsIn(parseGlossary(config.glossary), para, target) }, signal)
      const t = got.get(1)
      if (!t) throw new TranslateError('format', msg`${service.name}没有返回译文`)
      out.push(plainOf(service.codec(part).decode(t)))
    }
  }
  return out.join('\n')
}
