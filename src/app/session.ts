/** 当前打开的文档：读取、保存、草稿、外部改动。界面只负责显示这里的状态。 */
import { useSyncExternalStore } from 'react'
import { drafts, folders, handles, recents, remember, type Draft } from '../platform/db'
import {
  canWrite, encodeText, FileAccessError, findInFolders, makeDoc, MD_TYPES, openFile, openHandle, openUrl, readHandle, readRelative, resolveInFolder, saveAs, writeHandle, type FileDoc,
} from '../platform/files'

export type Dialog = 'pdf' | 'settings' | 'authorize' | 'conflict' | 'shortcuts' | 'translate' | 'guide' | null

export interface SessionState {
  phase: 'home' | 'loading' | 'open' | 'error'
  doc: FileDoc | null
  text: string
  error: { reason: string; message: string; url: string | null } | null
  saving: boolean
  /** 上次异常关闭留下的草稿 */
  draft: Draft | null
  /** 磁盘上的新内容（被别的程序改过，而这里也有改动） */
  outside: string | null
  dialog: Dialog
  toast: { text: string; tone: 'info' | 'error'; key: number } | null
  /** 每次载入新内容时加一，编辑器据此重建 */
  revision: number
  /** 图片权限变化计数 */
  imageEpoch: number
}

const initial: SessionState = { phase: 'loading', doc: null, text: '', error: null, saving: false, draft: null, outside: null, dialog: null, toast: null, revision: 0, imageEpoch: 0 }

export class Session {
  state: SessionState = initial
  private listeners = new Set<() => void>()
  private draftTimer: ReturnType<typeof setTimeout> | undefined
  private toastTimer: ReturnType<typeof setTimeout> | undefined
  /** 文档所在的已授权文件夹，以及文档在其中的位置 */
  private folder: { dir: FileSystemDirectoryHandle; base: string[] } | null = null
  /** 程序替换了正文，通知编辑器同步 */
  onReplace?: (text: string) => void

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  get = () => this.state
  set(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((f) => f())
  }

  get dirty(): boolean {
    return !!this.state.doc && this.state.text !== this.state.doc.disk
  }

  toast(text: string, tone: 'info' | 'error' = 'info'): void {
    clearTimeout(this.toastTimer)
    this.set({ toast: { text, tone, key: Date.now() } })
    this.toastTimer = setTimeout(() => this.set({ toast: null }), tone === 'error' ? 7000 : 2600)
  }

  // ---- 打开 ----

  private async present(doc: FileDoc): Promise<void> {
    this.folder = null
    this.set({ phase: 'open', doc, text: doc.text, error: null, draft: null, outside: null, revision: this.state.revision + 1 })
    if (doc.encoding !== 'utf-8') this.toast(`原文件是 ${doc.encoding.toUpperCase()} 编码，保存时会转换为 UTF-8`)
    await this.findFolder(doc)
    const draft = await drafts.get(doc.id).catch(() => undefined)
    if (draft && this.state.doc === doc) {
      if (draft.text === doc.text) void drafts.remove(doc.id)
      else this.set({ draft })
    }
    if (!doc.id.startsWith('copy:')) void remember({ id: doc.id, name: doc.name, url: doc.url, time: Date.now() }).catch(() => undefined)
  }

  async openUrl(url: string): Promise<void> {
    this.set({ phase: 'loading', error: null })
    try {
      await this.present(await openUrl(url))
    } catch (e) {
      this.set({ phase: 'error', error: { reason: e instanceof FileAccessError ? e.reason : 'unknown', message: e instanceof Error ? e.message : String(e), url } })
    }
  }

  async openHandle(handle: FileSystemFileHandle, id?: string): Promise<boolean> {
    if (!this.confirmLeave()) return false
    try {
      await this.present(await openHandle(handle, id))
      return true
    } catch (e) {
      this.toast(`打不开这个文件：${(e as Error).message}`, 'error')
      return false
    }
  }

  async pick(): Promise<void> {
    if ('showOpenFilePicker' in window) {
      try {
        const [handle] = await window.showOpenFilePicker({ types: MD_TYPES })
        await this.openHandle(handle)
      } catch (e) {
        if ((e as DOMException).name !== 'AbortError') this.toast(`打不开文件选择框：${(e as Error).message}`, 'error')
      }
      return
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.md,.markdown,.mdown,.mkd,.txt'
    input.onchange = async () => {
      if (input.files?.[0] && this.confirmLeave()) await this.present(await openFile(input.files[0]))
    }
    input.click()
  }

  async drop(data: DataTransfer): Promise<void> {
    const item = [...data.items].find((i) => i.kind === 'file')
    const file = item?.getAsFile()
    // getAsFileSystemHandle 必须在事件处理的同一轮里调用。
    const pending = item?.getAsFileSystemHandle?.()
    if (!item || !file) return
    const handle = await pending?.catch(() => null)
    if (handle?.kind === 'directory') return this.toast('请拖入 Markdown 文件，而不是文件夹')
    if (!/\.(md|markdown|mdown|mkd|txt)$/i.test(file.name)) return this.toast('只支持 .md、.markdown 和 .txt 文件', 'error')
    // 正好是当前文档：把它当作“授权保存”，不重新打开。
    const cur = this.state.doc
    if (cur && !cur.handle && handle?.kind === 'file' && file.name === cur.name && (await readHandle(handle as FileSystemFileHandle)) === cur.disk) {
      await this.bind(handle as FileSystemFileHandle)
      return this.toast('已关联原文件，可以直接保存了')
    }
    if (handle?.kind === 'file') await this.openHandle(handle as FileSystemFileHandle)
    else if (this.confirmLeave()) await this.present(await openFile(file))
  }

  async openRecent(id: string, url: string | null): Promise<void> {
    if (url) {
      location.href = appUrl(url)
      return
    }
    const handle = await handles.get(id)
    if (!handle) return this.toast('这个文件的访问记录已失效，请重新选择', 'error')
    try {
      if ((await handle.queryPermission({ mode: 'read' })) !== 'granted' && (await handle.requestPermission({ mode: 'read' })) !== 'granted') return
      await this.openHandle(handle, id)
    } catch (e) {
      this.toast(`打不开这个文件：${(e as Error).message}`, 'error')
    }
  }

  /** 新建空白文档，或打开一段现成的文字（例如译文）。 */
  openText(name: string, text: string): void {
    const doc = makeDoc(new TextEncoder().encode(text), { id: `new:${name}:${Date.now()}`, name, url: null, handle: null })
    doc.disk = ''
    void this.present(doc)
  }

  private confirmLeave(): boolean {
    return !this.dirty || confirm('当前文档有未保存的修改，确定要离开吗？（草稿会保留）')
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
      console.warn('草稿没有存上', e)
    }
  }

  restoreDraft(): void {
    const { draft } = this.state
    if (!draft) return
    this.replace(draft.text)
    this.set({ draft: null })
    this.toast('已恢复草稿，确认后请保存')
  }

  discardDraft(): void {
    if (this.state.draft) void drafts.remove(this.state.draft.id)
    this.set({ draft: null })
  }

  // ---- 保存 ----

  private saved(doc: FileDoc, text: string): void {
    this.set({ doc: { ...doc, disk: text, encoding: 'utf-8' }, saving: false, outside: null })
    void drafts.remove(doc.id).catch(() => undefined)
    this.toast('已保存')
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
      if (doc.url || doc.id.startsWith('copy:')) return this.set({ dialog: 'authorize' })
      return this.saveAs()
    }
    if (!this.dirty && !options.overwrite) return this.toast('没有需要保存的修改')
    this.set({ saving: true })
    try {
      if (!(await canWrite(handle, true))) {
        this.set({ saving: false })
        return this.toast('没有得到写入授权，文件没有改动。也可以用“另存为”', 'error')
      }
      const onDisk = await readHandle(handle)
      if (!options.overwrite && onDisk !== doc.disk && onDisk !== text) {
        return this.set({ saving: false, outside: onDisk, dialog: 'conflict' })
      }
      await writeHandle(handle, encodeText(text, doc))
      this.saved({ ...this.state.doc!, handle }, text)
      if (this.state.text !== text) void this.saveDraft()
    } catch (e) {
      this.set({ saving: false })
      const err = e as DOMException
      this.toast(err.name === 'NotFoundError' ? '原文件已被移动或删除，请用“另存为”' : `保存失败：${err.message}`, 'error')
    }
  }

  async saveAs(): Promise<void> {
    const { doc, text } = this.state
    if (!doc) return
    try {
      const result = await saveAs(encodeText(text, doc), doc.name, MD_TYPES, 'text/markdown')
      if (result === null) return
      if (result === 'downloaded') return this.toast('已下载副本')
      await drafts.remove(doc.id).catch(() => undefined)
      const next = await openHandle(result)
      // 内容相同，只换身份：保留编辑器里的撤销历史和光标。
      this.set({ doc: next, dialog: null, outside: null })
      await this.findFolder(next)
      void remember({ id: next.id, name: next.name, url: null, time: Date.now() }).catch(() => undefined)
      this.toast(`已另存为 ${next.name}`)
    } catch (e) {
      this.toast(`另存为失败：${(e as Error).message}`, 'error')
    }
  }

  /** 让用户选中原文件，核对无误后关联起来。 */
  async authorizeFile(): Promise<void> {
    const doc = this.state.doc!
    try {
      const [handle] = await window.showOpenFilePicker({ types: MD_TYPES })
      const same = handle.name === doc.name && (await readHandle(handle)) === doc.disk
      if (!same && !confirm(`选中的“${handle.name}”和当前文档的原内容不一致。\n继续的话，它的内容会被当前文档覆盖。确定吗？`)) return
      await this.bind(handle)
      this.set({ dialog: null })
      await this.save({ overwrite: true })
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') this.toast(`授权失败：${(e as Error).message}`, 'error')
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
      if (doc.url ? !file : !path) return this.toast('这个文件夹里没有当前文档，请选它所在的文件夹（或上级文件夹）', 'error')
      await folders.set(dir.name + ':' + (doc.url ?? doc.id).replace(/[^/]*$/, ''), dir).catch(() => undefined)
      if (file && !doc.handle) await this.bind(file)
      await this.findFolder(this.state.doc!)
      this.set({ dialog: null, imageEpoch: this.state.imageEpoch + 1 })
      if (thenSave) await this.save()
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') this.toast(`授权失败：${(e as Error).message}`, 'error')
    }
  }

  private async findFolder(doc: FileDoc): Promise<void> {
    if (doc.url || !doc.handle) return
    for (const dir of await folders.all().catch(() => [])) {
      if ((await dir.queryPermission({ mode: 'read' }).catch(() => 'denied')) !== 'granted') continue
      const path = await dir.resolve(doc.handle).catch(() => null)
      if (path && this.state.doc?.id === doc.id) {
        this.folder = { dir, base: path.slice(0, -1) }
        return
      }
    }
  }

  /** 已授权文件夹里的相对路径文件（图片、链接的文档）。 */
  async sibling(path: string): Promise<File | null> {
    return this.folder ? readRelative(this.folder.dir, this.folder.base, path) : null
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
      this.toast('文件已在别处更新，已载入最新内容')
    } else if (now === this.state.text) this.set({ doc: { ...doc, disk: now }, outside: null })
    else this.set({ outside: now })
  }

  /** 放弃本地改动，载入磁盘上的版本；原来的内容仍在撤销历史里。 */
  takeOutside(): void {
    const { doc, outside } = this.state
    if (!doc || outside === null) return
    this.set({ doc: { ...doc, disk: outside }, text: outside, outside: null, dialog: null })
    this.onReplace?.(outside)
    void drafts.remove(doc.id).catch(() => undefined)
    this.toast('已载入磁盘上的版本，可以用撤销找回之前的内容')
  }
}

export const session = new Session()
export const useSession = () => useSyncExternalStore(session.subscribe, session.get)

export const appUrl = (file: string): string => {
  const [url, hash] = file.split('#')
  return `${location.pathname}?file=${encodeURIComponent(url)}${hash ? '#' + hash : ''}`
}

export async function clearRecent(id: string): Promise<void> {
  await recents.remove(id)
}
