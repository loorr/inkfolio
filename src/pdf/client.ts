import type { EngineClient } from './typeset'
import { msg } from '../platform/i18n'

type Reply = { id: number; value?: unknown; error?: string }

/** 主线程一侧的引擎代理。引擎崩溃或被取消后，下一次调用会自动重新启动。 */
export class WorkerEngine implements EngineClient {
  private worker: Worker | null = null
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
  private seq = 0

  constructor(private fontBase = new URL('fonts/', location.href).href) {}

  private call<T>(method: string, args: unknown[]): Promise<T> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'quokkadown-engine' })
      this.worker.onmessage = (e: MessageEvent<Reply>) => {
        const p = this.pending.get(e.data.id)
        this.pending.delete(e.data.id)
        if (e.data.error !== undefined) p?.reject(new Error(e.data.error))
        else p?.resolve(e.data.value)
      }
      this.worker.onerror = (e) => this.reset(new Error(msg`排版引擎异常退出：${e.message || msg('未知原因')}`))
    }
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.worker!.postMessage({ id, method, args })
    })
  }

  /** 终止正在进行的排版并释放内存。 */
  reset(reason: Error = new DOMException(msg('已取消'), 'AbortError')): void {
    this.worker?.terminate()
    this.worker = null
    for (const p of this.pending.values()) p.reject(reason)
    this.pending.clear()
  }

  fonts = (names: string[]) => this.call<void>('fonts', [this.fontBase, names])
  files = (files: { path: string; data: Uint8Array }[]) => this.call<void>('files', [files])
  check = (prelude: string, items: string[]) => this.call<[number, string][]>('check', [prelude, items])
  compile: EngineClient['compile'] = (main, pages) => this.call('compile', [main, pages])
}
