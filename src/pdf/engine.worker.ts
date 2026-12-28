/** 排版引擎跑在 Worker 里，长文档排版时界面不卡顿。 */
import init, { Engine } from '../../vendor/engine/engine.js'
import wasmUrl from '../../vendor/engine/engine_bg.wasm?url'
import { fromWoff, gunzipWasm } from './woff'
import { msg } from '../platform/i18n'

let engine: Promise<Engine> | null = null
const loaded = new Set<string>()

const start = () => (engine ??= init({ module_or_path: gunzipWasm(wasmUrl) }).then(() => new Engine()))

const api = {
  async fonts(base: string, names: string[]) {
    const e = await start()
    const missing = names.filter((n) => !loaded.has(n))
    const files = await Promise.all(
      missing.map(async (n) => {
        const res = await fetch(base + n.replace(/\.[to]tf$/, '.woff'))
        if (!res.ok) throw new Error(msg`字体 ${n} 读取失败`)
        return fromWoff(new Uint8Array(await res.arrayBuffer()))
      }),
    )
    files.forEach((data, i) => {
      if (!e.add_font(data)) throw new Error(msg`字体 ${missing[i]} 无法识别`)
      loaded.add(missing[i])
    })
  },
  async files(files: { path: string; data: Uint8Array }[]) {
    const e = await start()
    e.clear_files()
    for (const f of files) e.set_file(f.path, f.data)
  },
  async check(prelude: string, items: string[]) {
    return JSON.parse((await start()).check(prelude, items))
  },
  async compile(main: string, pages: string) {
    const out = (await start()).compile(main, pages, true)
    const result = { ok: out.ok, pages: out.pages, pdf: out.ok ? out.take_pdf() : null, diagnostics: JSON.parse(out.diagnostics) }
    out.free()
    return result
  },
}

type Method = keyof typeof api

// 请求按顺序处理：引擎只有一份状态。
let queue: Promise<unknown> = Promise.resolve()
self.onmessage = (event: MessageEvent<{ id: number; method: Method; args: unknown[] }>) => {
  const { id, method, args } = event.data
  queue = queue.then(async () => {
    try {
      const value = await (api[method] as (...a: unknown[]) => Promise<unknown>)(...args)
      const pdf = (value as { pdf?: Uint8Array } | undefined)?.pdf
      self.postMessage({ id, value }, { transfer: pdf ? [pdf.buffer as ArrayBuffer] : [] })
    } catch (e) {
      self.postMessage({ id, error: e instanceof Error ? e.message : String(e) })
    }
  })
}
