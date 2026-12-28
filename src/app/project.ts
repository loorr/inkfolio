/** 打开的文件夹（项目）：授权、扫描、最近用过的列表。 */
import { projects, type SavedProject } from '../platform/db'
import { handleAt, isMarkdown } from '../platform/files'
import { scanFolder, type Scan } from '../platform/tree'
import { setPrefs } from '../platform/prefs'
import { shell } from './shell'
import { Store, useStore } from './store'
import { msg } from '../platform/i18n'

export interface ProjectState {
  id: string
  name: string
  dir: FileSystemDirectoryHandle | null
  /** locked：浏览器重新启动后，要用户再点一次才能访问 */
  status: 'none' | 'scanning' | 'ready' | 'locked'
  scan: Scan | null
}

const none: ProjectState = { id: '', name: '', dir: null, status: 'none', scan: null }

class ProjectStore extends Store<ProjectState> {
  private run = 0
  private took = 0
  /** 重新得到授权后，让打不开的标签再试一次 */
  onUnlock?: () => void

  async pick(): Promise<void> {
    if (!('showDirectoryPicker' in window)) return shell.toast(msg('这个浏览器不支持打开文件夹'), 'error')
    try {
      // 一次授权读和写，文件夹里的文档以后都能直接保存。
      await this.open(await window.showDirectoryPicker({ mode: 'readwrite' }))
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') shell.toast(msg`打不开这个文件夹：${(e as Error).message}`, 'error')
    }
  }

  async open(dir: FileSystemDirectoryHandle): Promise<void> {
    const list = await projects.all().catch(() => [])
    let id = ''
    for (const p of list) if (await p.dir.isSameEntry(dir).catch(() => false)) id = p.id
    id ||= `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    await this.use({ id, name: dir.name, dir, time: Date.now() }, true)
  }

  /** ask 为 false 时不弹出授权。 */
  async use(p: SavedProject, ask: boolean): Promise<void> {
    this.set({ ...none, id: p.id, name: p.name, dir: p.dir, status: 'locked' })
    const granted = (await p.dir.queryPermission({ mode: 'read' }).catch(() => 'denied')) === 'granted' || (ask && (await p.dir.requestPermission({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted')
    if (this.state.id !== p.id || !granted) return
    // 刷新页面后恢复时不改用户选的侧栏。
    if (ask) setPrefs({ outline: true, side: 'files' })
    await projects.set(p.id, { ...p, time: Date.now() }).catch(() => undefined)
    await this.trim()
    await this.rescan()
    if (ask) this.onUnlock?.()
  }

  async unlock(): Promise<void> {
    const { id, name, dir } = this.state
    if (dir) await this.use({ id, name, dir, time: Date.now() }, true)
  }

  private async trim(): Promise<void> {
    const old = (await projects.all().catch(() => [])).sort((a, b) => b.time - a.time).slice(12)
    for (const p of old) await projects.remove(p.id)
  }

  async rescan(): Promise<void> {
    const { dir } = this.state
    if (!dir) return
    const mine = ++this.run
    const t = performance.now()
    this.set({ status: this.state.scan ? 'ready' : 'scanning' })
    try {
      const scan = await scanFolder(dir, () => this.run !== mine)
      if (this.run !== mine) return
      this.took = performance.now() - t
      this.set({ scan, status: 'ready' })
    } catch (e) {
      if (this.run !== mine) return
      this.close()
      shell.toast((e as Error).message, 'error')
    }
  }

  /** 回到页面时顺便看看有没有新文件；文件夹很大时不打扰，用刷新按钮。 */
  refresh(): void {
    if (this.state.status === 'ready' && this.took < 400) void this.rescan()
  }

  close(): void {
    this.run++
    this.set(none)
  }

  /** 新建文件。folder 为空表示根目录。返回新文件的路径。 */
  async create(folder: string, input: string): Promise<string | null> {
    const { dir } = this.state
    let name = input.trim()
    if (!dir || !name) return null
    if (!isMarkdown(name)) name += '.md'
    // eslint-disable-next-line no-control-regex
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(name) || name.startsWith('.')) {
      shell.toast(msg('文件名里不能有 \\ / : * ? " < > | ，也不能以点开头'), 'error')
      return null
    }
    try {
      let at = dir
      for (const p of folder.split('/').filter(Boolean)) at = await at.getDirectoryHandle(p)
      if (await handleAt(at, [name])) {
        shell.toast(msg`已经有“${name}”了`, 'error')
        return null
      }
      await at.getFileHandle(name, { create: true })
      await this.rescan()
      return folder ? `${folder}/${name}` : name
    } catch (e) {
      shell.toast(msg`没有建成：${(e as Error).message}`, 'error')
      return null
    }
  }
}

export const project = new ProjectStore(none)
export const useProject = () => useStore(project)
