/** 标签：打开了哪些文档、现在看的是哪一篇。关掉“合并标签”后，最多只有一个。 */
import { useCallback, useSyncExternalStore } from 'react'
import { drafts, handles, projects } from '../platform/db'
import { handleAt, isMarkdown, knownId, makeDoc, MD_TYPES, nameFromUrl, openFile, readHandle, readUrl, resolveInFolder } from '../platform/files'
import { getPrefs, setPrefs } from '../platform/prefs'
import { project } from './project'
import { appUrl, Session, type Place, type SessionState } from './session'
import { shell } from './shell'
import { Store, useStore } from './store'
import { TranslationStore } from './translation'
import type { WorkspaceApi } from './Workspace'
import { msg } from '../platform/i18n'

export class Tab {
  readonly translation: TranslationStore
  readonly api: { current: WorkspaceApi | null } = { current: null }
  /** 看过一次才建立编辑器和预览，恢复很多标签时不必全部排版 */
  seen = false
  /** 打开时就知道的文档标识，用来判断是不是已经打开 */
  constructor(readonly key: string, public target: string, readonly session: Session) {
    this.translation = new TranslationStore(session)
    // 换了文档或换了身份，译文也跟着换。
    let last = ''
    session.subscribe(() => {
      const { doc, revision } = session.state
      if (!doc || last === `${doc.id}\n${revision}`) return
      last = `${doc.id}\n${revision}`
      void this.translation.attach(doc.id, revision)
    })
  }
  get id(): string {
    return this.session.state.doc?.id ?? this.target
  }
}

interface OpenOptions {
  /** 不切换过去；一个标签都没有时仍会显示 */
  background?: boolean
  /** 只放进列表，由调用的人决定何时显示 */
  quiet?: boolean
  /** 放在第几个，默认在当前标签后面 */
  at?: number
  anchor?: string
}

interface TabsState {
  list: Tab[]
  active: Tab | null
  /** 正在恢复上次的标签 */
  restoring: boolean
}

interface Saved {
  tabs: { id: string; name: string; url: string | null }[]
  active: number
  project: string
}

const STORE = 'quokkadown.tabs'

export class Tabs extends Store<TabsState> {
  private serial = 0
  /** 用户已经确认离开，不再重复提醒 */
  leaving = false

  get active(): Tab | null {
    return this.state.active
  }

  // ---- 打开 ----

  /** 建立一个标签并开始读取。已经打开的文档直接切过去。 */
  private place(target: string, name: string, start: (s: Session) => Promise<void>, options: OpenOptions = {}): Tab | null {
    const old = this.state.list.find((t) => t.id === target)
    if (old) {
      if (options.anchor) old.api.current?.preview()?.gotoAnchor(options.anchor)
      if (!options.background && !options.quiet) this.activate(old)
      return old
    }
    const merged = getPrefs().tabs
    // 不合并时只留一个；刚关掉开关时可能还有好几个，逐个确认。
    if (!merged) for (const t of this.state.list) if (!this.drop(t)) return null
    const tab = new Tab(String(++this.serial), target, new Session(name))
    tab.session.anchor = options.anchor ?? ''
    // 名字、文档标识变了，恢复用的记录和地址栏也要跟着变。
    let last = ''
    tab.session.subscribe(() => {
      const now = `${tab.id}\n${tab.session.state.name}`
      if (now !== last) this.remember()
      last = now
    })
    const list = merged ? [...this.state.list] : []
    const at = options.at ?? (this.state.active ? list.indexOf(this.state.active) + 1 : list.length)
    list.splice(at, 0, tab)
    const show = !options.quiet && (!options.background || !this.state.active)
    if (show) tab.seen = true
    this.set({ list, active: show ? tab : this.state.active })
    this.remember()
    void start(tab.session)
    return tab
  }

  async openUrl(input: string, options: OpenOptions = {}): Promise<Tab | null> {
    const [url, anchor = ''] = input.split('#')
    if (!getPrefs().tabs && this.active) {
      // 不合并标签时，像普通网页一样跳转，后退键能回来。
      for (const t of this.state.list) {
        if (!this.confirmClose(t)) return null
        await t.session.saveDraft()
      }
      this.leaving = true
      location.href = appUrl(input)
      return null
    }
    const known = await this.inProject(url)
    if (known) return this.openInFolder(known.place.dir, known.path, known.handle, { ...options, anchor })
    return this.place(url, nameFromUrl(url), (s) => s.openUrl(url), { ...options, anchor })
  }

  /**
   * 接收别处双击的文件。读好内容才切换，中间一直显示原来的文档。
   * url 为 null 时只把 others 放到当前标签前面：它们和正在看的文档是同一批打开的。
   */
  async receive(url: string | null, others: string[] = []): Promise<void> {
    const { list, active } = this.state
    let at = active ? list.indexOf(active) + (url === null ? 0 : 1) : list.length
    let last: Tab | null = null
    for (const u of url === null ? others : [...others, url]) {
      const count = this.state.list.length
      last = await this.openUrl(u, { quiet: true, at })
      if (this.state.list.length > count) at++
    }
    if (!last || (url === null && this.state.active)) return
    await last.session.settled(400)
    // 停在主页时没有正在看的文档，也要显示出来，否则只有一个文件时看不到它。
    if (url === null && this.state.active) return
    // 等待期间用户可能已经把它关掉了。
    if (this.state.list.includes(last)) this.activate(last)
  }

  /** 双击的文件正好在打开的文件夹里：用文件夹的授权打开，可以直接保存，也不会重复打开两份。 */
  private async inProject(url: string): Promise<{ place: Place; path: string[]; handle: FileSystemFileHandle } | null> {
    const { dir, status } = project.state
    if (!dir || status === 'locked' || status === 'none') return null
    try {
      const handle = await resolveInFolder(dir, url)
      const path = handle && (await dir.resolve(handle))
      if (!handle || !path) return null
      // 浏览器只给文件夹的名字，不给完整路径；内容也一致才认为是同一个文件。
      const text = makeDoc(await readUrl(url), { id: '', name: '', url: null, handle: null }).text
      return (await readHandle(handle)) === text ? { handle, path, place: { dir, base: path.slice(0, -1) } } : null
    } catch {
      return null
    }
  }

  openInFolder(dir: FileSystemDirectoryHandle, path: string[], handle: FileSystemFileHandle, options: OpenOptions = {}): Tab | null | Promise<Tab | null> {
    const id = dir === project.state.dir ? `proj:${project.state.id}/${path.join('/')}` : ''
    if (id) return this.place(id, handle.name, (s) => s.openHandle(handle, { id, place: { dir, base: path.slice(0, -1) } }), options)
    return this.openHandle(handle, options)
  }

  async openPath(path: string, options: { background?: boolean } = {}): Promise<void> {
    const { dir } = project.state
    const parts = path.split('/')
    const handle = dir && (await handleAt(dir, parts))
    if (!dir || !handle) {
      shell.toast(msg('文件已被移动或删除'), 'error')
      return void project.rescan()
    }
    this.openInFolder(dir, parts, handle, options)
  }

  async openHandle(handle: FileSystemFileHandle, options: OpenOptions & { id?: string } = {}): Promise<Tab | null> {
    const { dir, status } = project.state
    const path = dir && status === 'ready' ? await dir.resolve(handle).catch(() => null) : null
    if (dir && path) return this.openInFolder(dir, path, handle, options)
    const id = options.id ?? (await knownId(handle)) ?? undefined
    return this.place(id ?? `pick:${++this.serial}`, handle.name, (s) => s.openHandle(handle, { id }), options)
  }

  /** 新建空白文档，或打开一段现成的文字。 */
  openText(name: string, text: string): void {
    const id = `new:${name}:${Date.now()}`
    this.place(id, name, (s) => s.openText(name, text, id))
  }

  /** 新建空白文档，直接可以写：空文档停在阅读模式没有意义。 */
  newDoc(): void {
    const before = this.active
    this.openText(msg('未命名.md'), '')
    const tab = this.active
    // 不合并标签时，用户可能不愿意关掉原来的文档。
    if (!tab || tab === before) return
    if (getPrefs().mode === 'read') setPrefs({ mode: 'split' })
    void tab.session.settled(400).then(() => requestAnimationFrame(() => this.active === tab && tab.api.current?.editor()?.focus()))
  }

  async pick(): Promise<void> {
    if ('showOpenFilePicker' in window) {
      try {
        for (const handle of await window.showOpenFilePicker({ types: MD_TYPES, multiple: getPrefs().tabs })) await this.openHandle(handle)
      } catch (e) {
        if ((e as DOMException).name !== 'AbortError') shell.toast(msg`打不开文件选择框：${(e as Error).message}`, 'error')
      }
      return
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.md,.markdown,.mdown,.mkd,.txt'
    input.onchange = () => void (input.files?.[0] && this.openCopy(input.files[0]))
    input.click()
  }

  private async openCopy(file: File): Promise<void> {
    const doc = await openFile(file)
    this.place(doc.id, doc.name, (s) => s.present(doc))
  }

  async dropped(data: DataTransfer): Promise<void> {
    // getAsFile 和 getAsFileSystemHandle 必须在事件处理的同一轮里调用。
    const items = [...data.items].filter((i) => i.kind === 'file').map((i) => ({ file: i.getAsFile(), handle: i.getAsFileSystemHandle?.() }))
    for (const { file, handle: pending } of getPrefs().tabs ? items : items.slice(0, 1)) {
      const handle = await pending?.catch(() => null)
      if (handle?.kind === 'directory') {
        await project.open(handle as FileSystemDirectoryHandle)
        continue
      }
      if (!file) continue
      if (!isMarkdown(file.name) && !/\.txt$/i.test(file.name)) {
        shell.toast(msg('只支持 .md、.markdown 和 .txt 文件'), 'error')
        continue
      }
      // 正好是当前文档：把它当作“授权保存”，不重新打开。
      const now = this.active?.session
      const cur = now?.state.doc
      if (now && cur && !cur.handle && handle?.kind === 'file' && file.name === cur.name && (await readHandle(handle as FileSystemFileHandle)) === cur.disk) {
        await now.bind(handle as FileSystemFileHandle)
        shell.toast(msg('已关联原文件，可以直接保存了'))
        continue
      }
      if (handle?.kind === 'file') await this.openHandle(handle as FileSystemFileHandle)
      else await this.openCopy(file)
    }
  }

  async openRecent(id: string, name: string, url: string | null): Promise<void> {
    if (url) return void (await this.openUrl(url))
    const handle = await handles.get(id)
    if (!handle) return shell.toast(msg('这个文件的访问记录已失效，请重新选择'), 'error')
    const place = await this.placeOf(id)
    this.place(id, name, (s) => s.openHandle(handle, { id, place }))
  }

  /** 文件夹里的文档：找回它所在的文件夹。 */
  private async placeOf(id: string): Promise<Place | undefined> {
    const m = /^proj:([^/]+)\/(.+)$/.exec(id)
    const saved = m && (await projects.get(m[1]).catch(() => undefined))
    return m && saved ? { dir: saved.dir, base: m[2].split('/').slice(0, -1) } : undefined
  }

  // ---- 切换与关闭 ----

  activate(tab: Tab): void {
    if (this.state.active === tab) return
    tab.seen = true
    this.set({ active: tab })
    this.remember()
    void tab.session.checkDisk()
  }

  /** 前后切换，到头后绕回来。 */
  step(d: number): void {
    const { list, active } = this.state
    if (active && list.length > 1) this.activate(list[(list.indexOf(active) + d + list.length) % list.length])
  }

  private confirmClose(tab: Tab): boolean {
    const { session, translation } = tab
    const name = session.state.name
    if (session.dirty) {
      const fresh = session.state.doc!.id.startsWith('new:')
      if (!confirm(fresh ? msg`“${name}”还没有保存成文件，关闭后内容会丢失。确定关闭吗？` : msg`“${name}”有未保存的修改，确定离开吗？草稿会保留，下次打开可以恢复。`)) return false
    }
    return !translation.state.running || confirm(msg`“${name}”正在翻译，关闭会停下来。确定关闭吗？`)
  }

  /** 收尾：存草稿、停翻译。返回 false 表示用户取消了。 */
  private drop(tab: Tab): boolean {
    if (!this.confirmClose(tab)) return false
    if (tab.id.startsWith('new:')) void drafts.remove(tab.id).catch(() => undefined)
    else void tab.session.saveDraft()
    tab.translation.cancel()
    return true
  }

  close(tab: Tab): boolean {
    const { list, active } = this.state
    const at = list.indexOf(tab)
    if (at < 0 || !this.drop(tab)) return false
    const rest = list.filter((t) => t !== tab)
    const next = active === tab ? (rest[Math.min(at, rest.length - 1)] ?? null) : active
    if (next) next.seen = true
    this.set({ list: rest, active: next })
    this.remember()
    return true
  }

  closeOthers(tab: Tab): void {
    for (const t of [...this.state.list]) if (t !== tab && !this.close(t)) return
  }

  get dirty(): boolean {
    return this.state.list.some((t) => t.session.dirty || t.translation.state.running)
  }
  saveDrafts(): void {
    for (const t of this.state.list) void t.session.saveDraft()
  }

  // ---- 刷新页面后恢复 ----

  /** 记在当前浏览器标签页里，刷新后恢复；地址栏指向正在看的文档，方便收藏和复制。 */
  remember(): void {
    if (this.state.restoring) return
    const { list, active } = this.state
    const saved: Saved = {
      tabs: list.map((t) => ({ id: t.id, name: t.session.state.name, url: t.session.state.doc?.url ?? (/^file:\/\//.test(t.id) ? t.id : null) })),
      active: active ? list.indexOf(active) : -1,
      project: project.state.id,
    }
    try {
      sessionStorage.setItem(STORE, JSON.stringify(saved))
      const url = active ? saved.tabs[saved.active].url : null
      history.replaceState(null, '', url ? appUrl(url) : location.pathname)
    } catch { /* 存不下也不影响使用 */ }
  }

  static saved(): Saved | null {
    try {
      const s = JSON.parse(sessionStorage.getItem(STORE) ?? '') as Saved
      return Array.isArray(s.tabs) ? s : null
    } catch {
      return null
    }
  }

  async restore(saved: Saved): Promise<void> {
    this.set({ restoring: true })
    if (saved.project) {
      const p = await projects.get(saved.project).catch(() => undefined)
      if (p) await project.use(p, false)
    }
    for (const t of getPrefs().tabs ? saved.tabs : saved.tabs.slice(Math.max(0, saved.active), saved.active + 1)) {
      if (t.url) this.place(t.id, t.name, (s) => s.openUrl(t.url!), { background: true })
      else if (t.id.startsWith('new:')) {
        const draft = await drafts.get(t.id).catch(() => undefined)
        this.place(t.id, t.name, async (s) => {
          await s.openText(t.name, '', t.id)
          if (draft) s.restoreDraft()
        }, { background: true })
      } else {
        const handle = await handles.get(t.id).catch(() => undefined)
        const place = await this.placeOf(t.id)
        if (handle) this.place(t.id, t.name, (s) => s.openHandle(handle, { id: t.id, place, ask: false }), { background: true })
      }
    }
    const want = this.state.list.find((t) => t.target === saved.tabs[saved.active]?.id) ?? this.state.list[0]
    this.set({ restoring: false })
    if (want) this.activate(want)
    this.remember()
  }
}

export const tabs = new Tabs({ list: [], active: null, restoring: false })
export const useTabs = () => useStore(tabs)

project.subscribe(() => tabs.remember())
project.onUnlock = () => {
  for (const t of tabs.state.list) if (t.session.state.error?.reason === 'locked') void t.session.retry()
}

const blank = new Session().state

/** 当前标签某个状态的订阅：切换标签时自动换过去。 */
function useActive<S>(pick: (t: Tab) => Store<S>, empty: S): S {
  const subscribe = useCallback((f: () => void) => {
    let off = tabs.active ? pick(tabs.active).subscribe(f) : () => {}
    const stop = tabs.subscribe(() => {
      off()
      off = tabs.active ? pick(tabs.active).subscribe(f) : () => {}
      f()
    })
    return () => {
      off()
      stop()
    }
  }, [])
  return useSyncExternalStore(subscribe, () => (tabs.active ? pick(tabs.active).state : empty))
}
const sessionOf = (t: Tab) => t.session
const translationOf = (t: Tab) => t.translation
const noTranslation = new TranslationStore(new Session()).state
export const useSession = (): SessionState => useActive(sessionOf, blank)
export const useTranslation = () => useActive(translationOf, noTranslation)
