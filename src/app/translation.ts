/** 译文：独立于原文保存，原文永远不会被它覆盖。 */
import { parseDocument } from '../core/parse'
import { translations } from '../platform/db'
import { encodeText, MD_TYPES, readHandle, saveAs, writeHandle } from '../platform/files'
import { onDownload, downloadProgress } from '../translate/builtin'
import { needsConsent } from '../translate/consent'
import { effective, loadConfig, missing, originOf, type TranslateConfig } from '../translate/config'
import { targetOf, translateDocument, type Failure } from '../translate/run'
import type { Session } from './session'
import { shell } from './shell'
import { Store } from './store'
import { msg } from '../platform/i18n'

export type View = 'source' | 'target' | 'both'

export interface TranslationState {
  view: View
  /** 译文；null 表示还没有翻译 */
  text: string | null
  target: 'zh' | 'en'
  running: boolean
  done: number
  total: number
  stage: string
  /** 没翻成的段落（译文里保留原文） */
  failures: Failure[]
  /** 中途停下的原因 */
  error: string | null
  /** 译文对应的原文，用来提示“原文已改动” */
  source: string
  /** 译文被手工改过 */
  edited: boolean
  /** 有没有存成文件 */
  saved: boolean
}

const empty: TranslationState = { view: 'source', text: null, target: 'zh', running: false, done: 0, total: 0, stage: '', failures: [], error: null, source: '', edited: false, saved: true }

/** 设置不同，已有的译文就不能混用。 */
const signature = (c: TranslateConfig, target: string) => JSON.stringify([target, c.service, c.style, c.glossary, c.service === 'llm' ? [c.llm.baseUrl, c.llm.model] : c.youdao.vocabId])

export class TranslationStore extends Store<TranslationState> {
  private abort: AbortController | null = null
  private docId = ''
  private revision = -1
  private memory = { key: '', map: new Map<string, string>() }
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private session: Session) {
    super(empty)
  }

  /** 打开了另一篇文档：停掉正在进行的翻译，找回这篇文档上次的译文。 */
  async attach(docId: string, revision: number): Promise<void> {
    if (docId === this.docId) return
    if (revision === this.revision) {
      // 另存或授权后换了身份，内容还是这一篇：译文跟着走。
      this.docId = docId
      return this.persist()
    }
    this.revision = revision
    this.abort?.abort()
    this.docId = docId
    this.memory = { key: '', map: new Map() }
    this.set(empty)
    const old = await translations.get('tr:' + docId).catch(() => undefined)
    if (!old || this.docId !== docId || this.state.text !== null || this.state.running) return
    this.memory = { key: old.key, map: new Map(old.memory) }
    this.set({ text: old.text, target: old.target, source: old.source, edited: old.edited, failures: old.failures, saved: old.saved })
  }

  private persist(): void {
    clearTimeout(this.timer)
    const id = this.docId
    this.timer = setTimeout(() => {
      const { text, target, source, edited, failures, saved } = this.state
      if (id !== this.docId || text === null) return
      void translations.set('tr:' + id, { id: 'tr:' + id, text, target, source, edited, failures, saved, key: this.memory.key, memory: [...this.memory.map], time: Date.now() }).catch(() => undefined)
    }, 600)
  }

  edit(text: string): void {
    this.set({ text, edited: true, saved: false })
    this.persist()
  }

  setView(view: View): void {
    if (view === 'source' || this.state.text !== null) this.set({ view })
  }

  /** 必须在点击事件里调用：申请访问翻译服务的权限只能由用户操作触发。 */
  async allow(config: TranslateConfig): Promise<boolean> {
    return allowService(config)
  }

  async start(input: TranslateConfig): Promise<void> {
    const config = effective(input)
    const { doc, text } = this.session.state
    if (!doc || this.state.running) return
    // 没有同意过就回到对话框，那里会说明发给谁。
    if (await needsConsent(config)) return shell.open('translate')
    const parsed = parseDocument(text)
    const target = targetOf(config, parsed)
    const key = signature(config, target)
    if (this.memory.key !== key) this.memory = { key, map: new Map() }
    const abort = new AbortController()
    this.abort = abort
    this.set({ running: true, error: null, failures: [], done: 0, total: 0, stage: msg('准备中'), target, source: text, edited: false, saved: false, text: this.state.text ?? null })
    let first = true
    const stopWatching = onDownload(() => {
      const p = downloadProgress()
      if (this.abort === abort) this.set({ stage: p === null ? msg('翻译中') : msg`下载语言包 ${Math.round(p * 100)}%` })
    })
    const r = await translateDocument({
      doc: parsed, fileName: doc.name, config, target, signal: abort.signal, memory: this.memory.map,
      onProgress: ({ done, total, stage }) => this.abort === abort && this.set({ done, total, stage }),
      onPartial: (partial) => {
        if (this.abort !== abort) return
        this.set({ text: partial, ...(first && this.state.view === 'source' ? { view: 'target' as const } : {}) })
        first = false
        this.persist()
      },
    })
    stopWatching()
    if (this.abort !== abort) return
    this.abort = null
    const cancelled = r.stopped?.name === 'AbortError'
    const usable = r.text !== text
    this.set({
      running: false, failures: r.failures, stage: '',
      text: usable ? r.text : null, view: usable ? (this.state.view === 'source' && first ? 'target' : this.state.view) : 'source',
      error: r.stopped && !cancelled ? r.stopped.message : null,
    })
    this.persist()
    if (!r.total) shell.toast(msg`没有需要翻译成${target === 'zh' ? msg('中文') : msg('英文')}的内容`)
    else if (cancelled) shell.toast(usable ? msg('已停止，译好的部分留着，可以继续') : msg('已停止'))
    else if (!r.stopped && !r.failures.length) shell.toast(msg('翻译完成'))
  }

  /** 沿用现有设置：继续、重试没译成的段落，或者只补上原文改动过的段落。 */
  async resume(): Promise<void> {
    if (this.state.edited && !confirm(msg('重新生成译文会覆盖你对译文的修改，确定继续吗？'))) return
    const config = effective(await loadConfig())
    if (missing(config)) return shell.open('translate')
    if (await needsConsent(config)) return shell.open('translate')
    if (!(await this.allow(config))) return shell.toast(msg('没有得到访问翻译服务的许可'), 'error')
    await this.start(config)
  }

  cancel(): void {
    this.abort?.abort()
  }

  /** 丢掉译文，回到只有原文的状态。 */
  async clear(): Promise<void> {
    if (!this.state.saved && this.state.text !== null && !confirm(msg('译文还没有另存为文件，确定丢弃吗？'))) return
    this.abort?.abort()
    this.abort = null
    clearTimeout(this.timer)
    this.memory = { key: '', map: new Map() }
    this.set(empty)
    await translations.remove('tr:' + this.docId).catch(() => undefined)
  }

  /** 译文文件名：笔记.md → 笔记.en.md */
  fileName(suffix: string = this.state.target): string {
    const name = this.session.state.doc?.name ?? msg('译文.md')
    return name.replace(/(\.(?:md|markdown|mdown|mkd|txt))?$/i, (ext) => `.${suffix}${ext || '.md'}`)
  }

  async save(): Promise<void> {
    const { doc } = this.session.state
    const { text } = this.state
    if (!doc || text === null) return
    try {
      const r = await saveAs(encodeText(text, doc), this.fileName(), MD_TYPES, 'text/markdown', async (handle) => {
        const same = doc.handle ? await handle.isSameEntry(doc.handle) : handle.name === doc.name
        if (!same) return null
        // 系统的保存窗口在选中已有文件时可能已经把它清空，这里把原文写回去。
        if ((await readHandle(handle)) !== doc.disk) await writeHandle(handle, encodeText(doc.disk, doc))
        return msg('不能用译文覆盖原文，请换一个文件名')
      })
      if (r === null) return
      this.set({ saved: true })
      this.persist()
      shell.toast(r === 'downloaded' ? msg('译文已下载') : msg`译文已保存为 ${r.name}`)
    } catch (e) {
      shell.toast((e as Error).message, 'error')
    }
  }
}

/** 申请访问所选服务的网址；本机翻译不需要。必须在点击事件里调用。 */
export async function allowService(config: TranslateConfig): Promise<boolean> {
  const origin = originOf(effective(config))
  return origin === null || chrome.permissions.request({ origins: [origin] })
}
