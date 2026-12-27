/** 在 Node 里直接运行打包进扩展的同一个 WASM 引擎。 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Engine, initSync } from '../../vendor/engine/engine.js'
import type { EngineClient } from '../../src/pdf/typeset'

const ROOT = resolve(import.meta.dirname, '../..')
let ready = false

export class NodeEngine implements EngineClient {
  private engine: Engine
  private loaded = new Set<string>()
  constructor() {
    if (!ready) initSync({ module: readFileSync(join(ROOT, 'vendor/engine/engine_bg.wasm')) })
    ready = true
    this.engine = new Engine()
  }
  async fonts(names: string[]) {
    for (const n of names) {
      if (this.loaded.has(n)) continue
      if (!this.engine.add_font(readFileSync(join(ROOT, 'public/fonts', n)))) throw new Error('字体无法识别 ' + n)
      this.loaded.add(n)
    }
  }
  async files(files: { path: string; data: Uint8Array }[]) {
    this.engine.clear_files()
    for (const f of files) this.engine.set_file(f.path, f.data)
  }
  async check(prelude: string, items: string[]) {
    return JSON.parse(this.engine.check(prelude, items))
  }
  async compile(main: string, pages: string) {
    const out = this.engine.compile(main, pages, true)
    const result = { ok: out.ok, pages: out.pages, pdf: out.ok ? out.take_pdf() : null, diagnostics: JSON.parse(out.diagnostics) }
    out.free()
    return result
  }
}

export const diskImages = (dir: string) => async (url: string) => {
  const path = resolve(dir, decodeURIComponent(url))
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : null
}
