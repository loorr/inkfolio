/** 打开与保存本地文件。浏览器里没有任何模拟：读写的都是磁盘上的真实文件。 */
import { BROWSER } from './browser'
import { folders, handles, projects } from './db'
import { msg } from './i18n'

export interface FileDoc {
  /** 草稿、最近文件等记录的键 */
  id: string
  name: string
  /** file:// 地址；拖入或选择的文件为 null */
  url: string | null
  handle: FileSystemFileHandle | null
  /** 换行统一成 \n 的正文 */
  text: string
  /** 磁盘上的内容（同样统一过换行），用来判断是否有改动、是否被别的程序改过 */
  disk: string
  eol: '\n' | '\r\n'
  bom: boolean
  encoding: string
}

export class FileAccessError extends Error {
  constructor(public reason: 'no-permission' | 'not-found' | 'locked', message: string) {
    super(message)
  }
}

export function decodeText(bytes: Uint8Array): { text: string; encoding: string; bom: boolean } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8', bom: true }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'utf-16le', bom: true }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'utf-16be', bom: true }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8', bom: false }
  } catch {
    // 旧的中文 Windows 文件多为 GBK / GB18030。
    return { text: new TextDecoder('gb18030').decode(bytes), encoding: 'gb18030', bom: false }
  }
}

export function makeDoc(bytes: Uint8Array, meta: Pick<FileDoc, 'id' | 'name' | 'url' | 'handle'>): FileDoc {
  const { text: raw, encoding, bom } = decodeText(bytes)
  const crlf = (raw.match(/\r\n/g) ?? []).length
  const lf = (raw.match(/\n/g) ?? []).length - crlf
  const text = raw.replace(/\r\n?/g, '\n')
  return { ...meta, text, disk: text, eol: crlf > lf ? '\r\n' : '\n', bom, encoding }
}

export function encodeText(text: string, doc: Pick<FileDoc, 'eol' | 'bom' | 'encoding'>): Uint8Array {
  const body = doc.eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text
  // 一律写成 UTF-8；原本带 BOM 的 UTF-8 文件保留 BOM。
  return new TextEncoder().encode((doc.bom && doc.encoding === 'utf-8' ? '\ufeff' : '') + body)
}

export const nameFromUrl = (url: string): string => {
  const last = url.split(/[?#]/)[0].split('/').pop() ?? ''
  try {
    return decodeURIComponent(last) || msg('未命名.md')
  } catch {
    return last || msg('未命名.md')
  }
}

/** 显示给人看的路径。 */
export function pathFromUrl(url: string): string {
  const p = url.replace(/^file:\/\//, '')
  let out = p
  try {
    out = decodeURIComponent(p)
  } catch { /* 保留编码 */ }
  return /^\/[A-Za-z]:\//.test(out) ? out.slice(1).replace(/\//g, '\\') : out
}

/** 是否已打开“允许访问文件网址”。 */
export async function fileAccessAllowed(): Promise<boolean> {
  try {
    return await chrome.extension.isAllowedFileSchemeAccess()
  } catch {
    return false
  }
}

/** 读取 file:// 或 http(s) 资源的原始字节。fetch 自 Chrome 99 起支持 file://，失败时再用 XHR。 */
export async function readUrl(url: string): Promise<Uint8Array> {
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit' })
    if (res.ok || (url.startsWith('file:') && res.status === 0)) return new Uint8Array(await res.arrayBuffer())
    throw new Error(`HTTP ${res.status}`)
  } catch (e) {
    if (!url.startsWith('file:')) throw e
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', url)
      xhr.responseType = 'arraybuffer'
      xhr.onload = () => (xhr.response && (xhr.status === 0 || xhr.status === 200) ? resolve(new Uint8Array(xhr.response)) : reject(new Error(msg('读取失败'))))
      xhr.onerror = () => reject(new Error(msg('读取失败')))
      xhr.send()
    })
  }
}

export async function openUrl(url: string): Promise<FileDoc> {
  const clean = url.split('#')[0]
  let bytes: Uint8Array
  try {
    bytes = await readUrl(clean)
  } catch {
    if (!(await fileAccessAllowed())) throw new FileAccessError('no-permission', msg`还没有打开“${BROWSER.fileSwitch}”`)
    throw new FileAccessError('not-found', msg`读不到这个文件：${pathFromUrl(clean)}`)
  }
  const handle = (await handles.get(clean).catch(() => undefined)) ?? null
  return makeDoc(bytes, { id: clean, name: nameFromUrl(clean), url: clean, handle })
}

let counter = 0
export const isMarkdown = (name: string) => /\.(md|markdown|mdown|mkd)$/i.test(name)

export async function openHandle(handle: FileSystemFileHandle, id?: string): Promise<FileDoc> {
  const file = await handle.getFile()
  const doc = makeDoc(new Uint8Array(await file.arrayBuffer()), { id: id ?? '', name: file.name, url: null, handle })
  if (!id) {
    // 同一个文件再次打开时沿用原来的记录，草稿和最近列表才对得上。
    const known = await knownId(handle)
    doc.id = known ?? `file:${file.name}:${Date.now().toString(36)}${(counter++).toString(36)}`
    await handles.set(doc.id, handle).catch(() => undefined)
  }
  return doc
}

export async function knownId(handle: FileSystemFileHandle): Promise<string | null> {
  const { recents } = await import('./db')
  for (const r of await recents.all().catch(() => [])) {
    const h = r.url ? undefined : await handles.get(r.id).catch(() => undefined)
    if (h && (await h.isSameEntry(handle).catch(() => false))) return r.id
  }
  return null
}

/** 浏览器不支持文件句柄（例如从别的程序拖入）时的只读打开。 */
export async function openFile(file: File): Promise<FileDoc> {
  return makeDoc(new Uint8Array(await file.arrayBuffer()), { id: `copy:${file.name}:${file.lastModified}`, name: file.name, url: null, handle: null })
}

export const MD_TYPES: FilePickerAcceptType[] = [{ description: msg('Markdown 文档'), accept: { 'text/markdown': ['.md', '.markdown', '.mdown', '.mkd'], 'text/plain': ['.txt'] } }]

export async function canWrite(handle: FileSystemFileHandle | FileSystemDirectoryHandle, ask: boolean): Promise<boolean> {
  const mode = { mode: 'readwrite' } as const
  if ((await handle.queryPermission(mode)) === 'granted') return true
  return ask && (await handle.requestPermission(mode)) === 'granted'
}

export async function readHandle(handle: FileSystemFileHandle): Promise<string> {
  return decodeText(new Uint8Array(await (await handle.getFile()).arrayBuffer())).text.replace(/\r\n?/g, '\n')
}

export async function writeHandle(handle: FileSystemFileHandle, data: Uint8Array | Blob): Promise<void> {
  // createWritable 先写临时文件，close 时才替换原文件；中途出错不会留下写了一半的文档。
  const w = await handle.createWritable()
  try {
    await w.write(data as FileSystemWriteChunkType)
    await w.close()
  } catch (e) {
    await w.abort().catch(() => undefined)
    throw e
  }
}

/** 授权过的文件夹，包括作为项目打开的。 */
export async function knownFolders(): Promise<FileSystemDirectoryHandle[]> {
  const list = await projects.all().catch(() => [])
  return [...(await folders.all().catch(() => [])), ...list.sort((a, b) => b.time - a.time).map((p) => p.dir)]
}

/** 在已授权的文件夹里找到 file:// 地址对应的文件。 */
export async function findInFolders(url: string): Promise<FileSystemFileHandle | null> {
  for (const dir of await knownFolders()) {
    const hit = await resolveInFolder(dir, url)
    if (hit) return hit
  }
  return null
}

/**
 * 浏览器不告诉我们文件夹的完整路径，只有名字。
 * 因此沿文件路径逐级比对：名字对上、并且能一路走到目标文件，才算找到。
 */
export async function resolveInFolder(dir: FileSystemDirectoryHandle, url: string): Promise<FileSystemFileHandle | null> {
  let parts: string[]
  try {
    parts = url.replace(/^file:\/+/, '').split('/').map(decodeURIComponent)
  } catch {
    return null
  }
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] !== dir.name) continue
    try {
      let cur = dir
      for (const p of parts.slice(i + 1, -1)) cur = await cur.getDirectoryHandle(p)
      return await cur.getFileHandle(parts[parts.length - 1])
    } catch { /* 换上一级同名文件夹再试 */ }
  }
  return null
}

/** 相对路径 → 文件夹内的路径段；跑到文件夹外面时返回 null。base 是文档所在的目录。 */
export function joinPath(base: string[], path: string): string[] | null {
  const parts = path.startsWith('/') ? [] : [...base]
  for (const raw of path.replace(/\\/g, '/').split(/[?#]/)[0].split('/')) {
    let p = raw
    try {
      p = decodeURIComponent(raw)
    } catch { /* 文件名里真的有 % */ }
    if (!p || p === '.') continue
    if (p === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(p)
  }
  return parts.length ? parts : null
}

export async function handleAt(dir: FileSystemDirectoryHandle, path: string[]): Promise<FileSystemFileHandle | null> {
  try {
    let cur = dir
    for (const p of path.slice(0, -1)) cur = await cur.getDirectoryHandle(p)
    return await cur.getFileHandle(path[path.length - 1])
  } catch {
    return null
  }
}

/** 下载到默认下载文件夹；不需要任何文件权限的兜底办法。 */
export function download(data: Uint8Array | Blob, name: string, type: string): void {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** 让用户选位置保存；返回句柄，用户取消返回 null，浏览器不支持则直接下载。 */
export async function saveAs(data: Uint8Array, name: string, types: FilePickerAcceptType[], mime: string, refuse?: (handle: FileSystemFileHandle) => Promise<string | null>): Promise<FileSystemFileHandle | 'downloaded' | null> {
  if (!('showSaveFilePicker' in window)) {
    download(data, name, mime)
    return 'downloaded'
  }
  try {
    const handle = await window.showSaveFilePicker({ suggestedName: name, types })
    const reason = await refuse?.(handle)
    if (reason) throw new Error(reason)
    await writeHandle(handle, data)
    return handle
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return null
    throw e
  }
}
