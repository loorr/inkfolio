/** 本地模拟的翻译服务：按各家文档的约定检查请求、返回结果，不发出任何真实请求。 */
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'

export interface Behavior {
  /** 依次返回这些状态，用完后恢复正常 */
  fail?: { status: number; body?: unknown; headers?: Record<string, string> }[]
  /** 改写大模型的回答 */
  llm?: (items: { id: number; text: string }[], call: number) => string | null
  finish?: string
  /** 处理每个请求前的等待 */
  delay?: number
  youdaoCode?: string
  youdaoFail?: number[]
}

/** 假译文：中文词换成英文词，英文词换成中文词，标签保持不动。 */
export const pseudo = (s: string, toZh: boolean) =>
  s.split(/(<[^>]*>|&\w+;|\{\/?\d+\})/).map((x, i) => (i % 2 ? x : toZh ? x.replace(/[A-Za-z][A-Za-z'’-]*/g, '译').replace(/译(\s+译)+/g, (m) => '译'.repeat(m.split(/\s+/).length)) : x.replace(/\p{Script=Han}+/gu, (w) => ` tr${w.length} `).replace(/，/g, ',').replace(/。/g, '.'))).join('')

const read = (req: IncomingMessage) => new Promise<string>((r) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => r(s)) })

export async function startMock() {
  const state = { behavior: {} as Behavior, calls: [] as { path: string; headers: Record<string, unknown>; body: string }[], active: 0, peak: 0 }
  const server: Server = createServer(async (req, res) => {
    const body = await read(req)
    state.calls.push({ path: req.url!, headers: req.headers, body })
    state.active++
    state.peak = Math.max(state.peak, state.active)
    res.on('close', () => state.active--)
    const send = (status: number, data: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(typeof data === 'string' ? data : JSON.stringify(data))
    }
    if (state.behavior.delay) await new Promise((r) => setTimeout(r, state.behavior.delay))
    const fail = state.behavior.fail?.shift()
    if (fail) return send(fail.status, fail.body ?? {}, fail.headers)

    if (req.url === '/language/translate/v2') {
      if (req.headers['x-goog-api-key'] !== 'google-key') return send(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } })
      const q = JSON.parse(body)
      if (q.q.length > 128 || q.format !== 'html') return send(400, { error: { message: 'Too many text segments' } })
      return send(200, { data: { translations: q.q.map((t: string) => ({ translatedText: t.split(/(<span[^>]*>.*?<\/span>)/).map((x: string, i: number) => (i % 2 ? x : pseudo(x, q.target === 'zh-CN'))).join('').replace(/'/g, '&#39;') })) } })
    }
    if (req.url === '/v2/api' || req.url === '/api') {
      const f = new URLSearchParams(body)
      const q = f.getAll('q')
      const joined = q.join('')
      const input = joined.length <= 20 ? joined : joined.slice(0, 10) + joined.length + joined.slice(-10)
      const sign = createHash('sha256').update(f.get('appKey') + input + f.get('salt') + f.get('curtime') + 'youdao-secret').digest('hex')
      if (state.behavior.youdaoCode) return send(200, { errorCode: state.behavior.youdaoCode })
      if (f.get('signType') !== 'v3' || sign !== f.get('sign')) return send(200, { errorCode: '202' })
      if (joined.length > 5000) return send(200, { errorCode: '103' })
      const toZh = f.get('to') === 'zh-CHS'
      if (req.url === '/api') return send(200, { errorCode: '0', translation: [pseudo(q[0], toZh)] })
      const bad = state.behavior.youdaoFail ?? []
      return send(200, { errorCode: '0', ...(bad.length ? { errorIndex: bad } : {}), translateResults: q.filter((_, i) => !bad.includes(i)).map((t) => ({ query: t, translation: pseudo(t, toZh), type: 'x' })) })
    }
    if (req.url === '/v1/chat/completions') {
      if (req.headers.authorization !== 'Bearer llm-key') return send(401, { error: { message: 'Incorrect API key provided' } })
      const q = JSON.parse(body)
      const [system, user] = q.messages.map((m: { content: string }) => m.content)
      const answer = (content: string) => send(200, { choices: [{ message: { role: 'assistant', content }, finish_reason: state.behavior.finish ?? 'stop' }] })
      if (/"style"/.test(system)) return answer('```json\n{"style":"技术文档，读者是工程师","terms":[{"from":"写放大","to":"write amplification"},{"from":"快照","to":"snapshot"}]}\n```')
      const { items } = JSON.parse(user.slice(user.lastIndexOf('\n{"items"') + 1))
      const custom = state.behavior.llm?.(items, state.calls.length)
      if (custom) return answer(custom)
      const toZh = /译成中文/.test(system)
      return answer(`<think>先想一想 {"items":[]}</think>${JSON.stringify({ items: items.map((i: { id: number; text: string }) => ({ id: i.id, text: i.text.split(/(<x\d+>.*?<\/x\d+>)/).map((x, k) => (k % 2 ? x : pseudo(x, toZh))).join('') })) })}`)
    }
    send(404, { error: { message: 'not found' } })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const real = globalThis.fetch
  /** 把官方域名改到本机；其他地址一律拒绝，保证测试不会发出真实请求。 */
  const patched: typeof fetch = (input, init) => {
    const u = new URL(String(input))
    if (!['translation.googleapis.com', 'openapi.youdao.com', 'llm.test'].includes(u.hostname)) throw new Error('测试里不允许访问 ' + u.hostname)
    return real(`http://127.0.0.1:${port}${u.pathname}${u.search}`, { ...init, referrerPolicy: undefined, cache: undefined })
  }
  return {
    ...state, state, port, fetch: patched,
    install: () => void (globalThis.fetch = patched),
    reset: () => { state.behavior = {}; state.calls.length = 0; state.peak = 0 },
    close: () => { globalThis.fetch = real; return new Promise((r) => { server.closeAllConnections(); server.close(r) }) },
  }
}
