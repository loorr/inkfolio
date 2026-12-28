/** 一篇打开的文档：读取、保存、草稿、外部改动。每个标签各有一份，界面只负责显示这里的状态。 */
import { drafts, folders, handles, remember, type Draft } from '../platform/db'
import {
  canWrite, encodeText, FileAccessError, findInFolders, handleAt, joinPath, knownFolders, makeDoc, MD_TYPES, openHandle, openUrl, readHandle, resolveInFolder, saveAs, writeHandle, type FileDoc,
} from '../platform/files'
import { shell } from './shell'
import { Store } from './store'
import { msg } from '../platform/i18n'

export interface SessionState {
  phase: 'loading' | 'open' | 'error'
  doc: FileDoc | null
  text: string
  /** 还没读出来时也要在标签上显示的名字 */
  name: string
  error: { reason: string; message: string; url: string | null } | null
  saving: boolean
  /** 上次异常关闭留下的草稿 */
  draft: Draft | null
  /** 磁盘上的新内容（被别的程序改过，而这里也有改动） */
  outside: string | null
  /** 每次载入新内容时加一，编辑器据此重建 */
  revision: number
  /** 图片权限变化计数 */
  imageEpoch: number
}

const initial: SessionState = { phase: 'loading', doc: null, text: '', name: '', error: null, saving: false, draft: null, outside: null, revision: 0, imageEpoch: 0 }

export interface Place {
  dir: FileSystemDirectoryHandle
  /** 文档所在的目录，相对 dir */
  base: string[]
}

export class Session extends Store<SessionState> {
  /** 文档所在的已授权文件夹，以及文档在其中的位置 */
  private folder: Place | null = null
  private draftTimer: ReturnType<typeof setTimeout> | undefined
  /** 程序替换了正文，通知编辑器同步 */
  onReplace?: (text: string) => void
  /** 打开后要跳到的锚点 */
  anchor = ''
  /** 读取失败后重试的办法 */
  private again: (() => Promise<void>) | null = null

  constructor(name = '') {
    super({ ...initial, name })
  }

  get dirty(): boolean {
    return !!this.state.doc && this.state.text !== this.state.doc.disk
  }

  // ---- 打开 ----

  async present(doc: FileDoc, place: Place | null = null): Promise<void> {
    this.folder = place
    this.set({ phase: 'open', doc, text: doc.text, name: doc.name, error: null, draft: null, outside: null, revision: this.state.revision + 1 })
    if (doc.encoding !== 'utf-8') shell.toast(msg`原文件是 ${doc.encoding.toUpperCase()} 编码，保存时会转换为 UTF-8`)
    if (!place) await this.findFolder(doc)
    const draft = await drafts.get(doc.id).catch(() => undefined)
    if (draft && this.state.doc === doc) {
      if (draft.text === doc.text) void drafts.remove(doc.id)
      else this.set({ draft })
    }
    if (!doc.id.startsWith('copy:') && !doc.id.startsWith('new:')) void remember({ id: doc.id, name: doc.name, url: doc.url, time: Date.now() }).catch(() => undefined)
  }

  private async load(read: () => Promise<void>, url: string | null): Promise<void> {
    this.again = () => this.load(read, url)
    this.set({ phase: 'loading', error: null })
    try {
      await read()
    } catch (e) {
      this.set({ phase: 'error', error: { reason: e instanceof FileAccessError ? e.reason : 'unknown', message: e instanceof Error ? e.message : String(e), url } })
    }
  }

  /** 等到读完（或读不出来），最多等 ms 毫秒。 */
  settled(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        off()
        clearTimeout(timer)
        resolve()
      }
      const off = this.subscribe(() => this.state.phase !== 'loading' && done())
      const timer = setTimeout(done, ms)
      if (this.state.phase !== 'loading') done()
    })
  }

  /** 再试一次。必须能由点击触发，浏览器才允许弹出授权。 */
  async retry(): Promise<void> {
    await this.again?.()
  }

  openUrl(url: string): Promise<void> {
    return this.load(async () => this.present(await openUrl(url)), url)
  }

  /** ask 为 false 时不弹出授权，读不到就停在“需要允许”的状态。 */
  openHandle(handle: FileSystemFileHandle, options: { id?: string; place?: Place; ask?: boolean } = {}): Promise<void> {
    let ask = options.ask ?? true
    return this.load(async () => {
      const source = options.place?.dir ?? handle
      const granted = (await source.queryPermission({ mode: 'read' })) === 'granted' || (ask && (await source.requestPermission({ mode: options.place ? 'readwrite' : 'read' })) === 'granted')
      ask = true
      if (!granted) throw new FileAccessError('locked', msg('浏览器需要你再次允许访问这个文件'))
      let doc: FileDoc
      try {
        doc = await openHandle(handle, options.id)
      } catch (e) {
        throw (e as DOMException).name === 'NotFoundError' ? new FileAccessError('not-found', msg('文件已被移动或删除')) : e
      }
      if (options.id) await handles.set(options.id, handle).catch(() => undefined)
      await this.present(doc, options.place ?? null)
    }, null)
  }

  /** 新建空白文档，或打开一段现成的文字。 */
  async openText(name: string, text: string, id = `new:${name}:${Date.now()}`): Promise<void> {
    const doc = makeDoc(new TextEncoder().encode(text), { id, name, url: null, handle: null })
    doc.disk = ''
    await this.present(doc)
  }

  // ---- 编辑 ----

  /** 编辑器里的改动。 */
  edit(text: string): void {
    this.set({ text })
    clearTimeout(this.draftTimer)
    this.draftTimer = setTimeout(() => void this.saveDraft(), 600)
  }

  replace(text: string): void {
    this.set({ text })
    this.onReplace?.(text)
  }

  async saveDraft(): Promise<void> {
    clearTimeout(this.draftTimer)
    const { doc, text } = this.state
    if (!doc) return
    try {
      if (text === doc.disk) await drafts.remove(doc.id)
      else await drafts.set(doc.id, { id: doc.id, name: doc.name, text, base: doc.disk, time: Date.now() })
    } catch (e) {
      console.warn(msg('草稿没有存上'), e)
    }
  }

  restoreDraft(): void {
    const { draft } = this.state
    if (!draft) return
    this.replace(draft.text)
    this.set({ draft: null })
    shell.toast(msg('已恢复草稿，确认后请保存'))
  }

  discardDraft(): void {
    if (this.state.draft) void drafts.remove(this.state.draft.id)
    this.set({ draft: null })
  }

  // ---- 保存 ----

  private saved(doc: FileDoc, text: string): void {
    this.set({ doc: { ...doc, disk: text, encoding: 'utf-8' }, saving: false, outside: null })
    void drafts.remove(doc.id).catch(() => undefined)
    shell.toast(msg('已保存'))
  }

  async bind(handle: FileSystemFileHandle): Promise<void> {
    const doc = this.state.doc!
    this.set({ doc: { ...doc, handle } })
    await handles.set(doc.id, handle).catch(() => undefined)
  }

  /** 保存到原文件。必须由按键或点击触发，浏览器才允许弹出授权。 */
  async save(options: { overwrite?: boolean } = {}): Promise<void> {
    const { doc, text } = this.state
    if (!doc || this.state.saving) return
    let handle = doc.handle
    if (!handle && doc.url) {
      handle = await findInFolders(doc.url)
      if (handle) await this.bind(handle)
    }
    if (!handle) {
      if (doc.url || doc.id.startsWith('copy:')) return shell.open('authorize')
      return this.saveAs()
    }
    if (!this.dirty && !options.overwrite) return shell.toast(msg('没有需要保存的修改'))
    this.set({ saving: true })
    try {
      // 在文件夹里的文档，授权整个文件夹，其余的文档就不用再问。
      if (!(await canWrite(handle, false)) && !(await canWrite(this.folder?.dir ?? handle, true)) && !(await canWrite(handle, true))) {
        this.set({ saving: false })
        return shell.toast(msg('没有得到写入授权，文件没有改动。也可以用“另存为”'), 'error')
      }
      const onDisk = await readHandle(handle)
      if (!options.overwrite && onDisk !== doc.disk && onDisk !== text) {
        this.set({ saving: false, outside: onDisk })
        return shell.open('conflict')
      }
      await writeHandle(handle, encodeText(text, doc))
      this.saved({ ...this.state.doc!, handle }, text)
      if (this.state.text !== text) void this.saveDraft()
    } catch (e) {
      this.set({ saving: false })
      const err = e as DOMException
      shell.toast(err.name === 'NotFoundError' ? msg('原文件已被移动或删除，请用“另存为”') : msg`保存失败：${err.message}`, 'error')
    }
  }

  async saveAs(): Promise<void> {
    const { doc, text } = this.state
    if (!doc) return
    try {
      const result = await saveAs(encodeText(text, doc), doc.name, MD_TYPES, 'text/markdown')
      if (result === null) return
      if (result === 'downloaded') return shell.toast(msg('已下载副本'))
      await drafts.remove(doc.id).catch(() => undefined)
      const next = await openHandle(result)
      // 内容相同，只换身份：保留编辑器里的撤销历史和光标。
      this.set({ doc: next, name: next.name, outside: null })
      shell.open(null)
      await this.findFolder(next)
      void remember({ id: next.id, name: next.name, url: null, time: Date.now() }).catch(() => undefined)
      shell.toast(msg`已另存为 ${next.name}`)
    } catch (e) {
      shell.toast(msg`另存为失败：${(e as Error).message}`, 'error')
    }
  }

  /** 让用户选中原文件，核对无误后关联起来。 */
  async authorizeFile(): Promise<void> {
    const doc = this.state.doc!
    try {
      const [handle] = await window.showOpenFilePicker({ types: MD_TYPES })
      const same = handle.name === doc.name && (await readHandle(handle)) === doc.disk
      if (!same && !confirm(msg`选中的“${handle.name}”和当前文档的原内容不一致。\n继续的话，它的内容会被当前文档覆盖。确定吗？`)) return
      await this.bind(handle)
      shell.open(null)
      await this.save({ overwrite: true })
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') shell.toast(msg`授权失败：${(e as Error).message}`, 'error')
    }
  }

  /** 授权整个文件夹：其中的文档都能直接保存，本地图片也能显示。 */
  async authorizeFolder(thenSave: boolean): Promise<void> {
    const doc = this.state.doc
    if (!doc) return
    try {
      const dir = await window.showDirectoryPicker({ mode: thenSave ? 'readwrite' : 'read' })
      const file = doc.url ? await resolveInFolder(dir, doc.url) : null
      const path = !doc.url && doc.handle ? await dir.resolve(doc.handle) : null
      if (doc.url ? !file : !path) return shell.toast(msg('这个文件夹里没有当前文档，请选它所在的文件夹（或上级文件夹）'), 'error')
      await folders.set(dir.name + ':' + (doc.url ?? doc.id).replace(/[^/]*$/, ''), dir).catch(() => undefined)
      if (file && !doc.handle) await this.bind(file)
      await this.findFolder(this.state.doc!)
      this.set({ imageEpoch: this.state.imageEpoch + 1 })
      shell.open(null)
      if (thenSave) await this.save()
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') shell.toast(msg`授权失败：${(e as Error).message}`, 'error')
    }
  }

  private async findFolder(doc: FileDoc): Promise<void> {
    if (doc.url || !doc.handle) return
    for (const dir of await knownFolders()) {
      if ((await dir.queryPermission({ mode: 'read' }).catch(() => 'denied')) !== 'granted') continue
      const path = await dir.resolve(doc.handle).catch(() => null)
      if (path && this.state.doc?.id === doc.id) {
        this.folder = { dir, base: path.slice(0, -1) }
        return
      }
    }
  }

  /** 文档旁边的文件（图片、链接的文档）：句柄，以及它所在的位置。 */
  async sibling(path: string): Promise<{ handle: FileSystemFileHandle; dir: FileSystemDirectoryHandle; path: string[] } | null> {
    if (!this.folder) return null
    const full = joinPath(this.folder.base, path)
    const handle = full && (await handleAt(this.folder.dir, full))
    return handle ? { handle, dir: this.folder.dir, path: full } : null
  }
  get hasFolder(): boolean {
    return !!this.folder
  }

  // ---- 外部改动 ----

  /** 回到页面时检查磁盘上的文件。没有本地改动就直接载入新内容。 */
  async checkDisk(): Promise<void> {
    const { doc, phase, saving } = this.state
    if (!doc || phase !== 'open' || saving) return
    let now: string
    try {
      if (doc.handle && (await doc.handle.queryPermission({ mode: 'read' })) === 'granted') now = await readHandle(doc.handle)
      else if (doc.url) now = (await openUrl(doc.url)).text
      else return
    } catch {
      return
    }
    if (this.state.doc !== doc || now === doc.disk) return
    if (!this.dirty) {
      this.set({ doc: { ...doc, disk: now }, text: now })
      this.onReplace?.(now)
      shell.toast(msg`“${doc.name}”已在别处更新，已载入最新内容`)
    } else if (now === this.state.text) this.set({ doc: { ...doc, disk: now }, outside: null })
    else this.set({ outside: now })
  }

  /** 放弃本地改动，载入磁盘上的版本；原来的内容仍在撤销历史里。 */
  takeOutside(): void {
    const { doc, outside } = this.state
    if (!doc || outside === null) return
    this.set({ doc: { ...doc, disk: outside }, text: outside, outside: null })
    shell.open(null)
    this.onReplace?.(outside)
    void drafts.remove(doc.id).catch(() => undefined)
    shell.toast(msg('已载入磁盘上的版本，可以用撤销找回之前的内容'))
  }
}

export const appUrl = (file: string): string => {
  const [url, hash] = file.split('#')
  return `${location.pathname}?file=${encodeURIComponent(url)}${hash ? '#' + hash : ''}`
}
