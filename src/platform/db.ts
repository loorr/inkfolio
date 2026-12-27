/** IndexedDB：文件句柄、草稿、最近文件。句柄只能存在这里，chrome.storage 存不了。 */
export interface Draft {
  id: string
  name: string
  text: string
  /** 草稿所基于的磁盘内容，用来判断原文件有没有另外改动 */
  base: string
  time: number
}
/** 译文与已译段落，和草稿放在一起，键以 tr: 开头 */
export interface SavedTranslation {
  id: string
  text: string
  target: 'zh' | 'en'
  source: string
  edited: boolean
  saved: boolean
  failures: { id: number; text: string; message: string }[]
  key: string
  memory: [string, string][]
  time: number
}
export interface Recent {
  id: string
  name: string
  /** file:// 地址；通过选择文件打开的没有 */
  url: string | null
  time: number
}

/** 打开过的文件夹（项目） */
export interface SavedProject {
  id: string
  name: string
  dir: FileSystemDirectoryHandle
  time: number
}

const STORES = ['handles', 'folders', 'drafts', 'recents', 'projects'] as const
type Store = (typeof STORES)[number]

let opening: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('inkpage', 2)
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
    }
    req.onsuccess = () => {
      // 新版本要升级数据库时让路，不把另一个标签页卡住。
      req.result.onversionchange = () => {
        req.result.close()
        opening = null
      }
      resolve(req.result)
    }
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  }))
}

async function run<T>(store: Store, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = f(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

const table = <T>(store: Store) => ({
  get: (key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key)),
  set: (key: string, value: T) => run(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined),
  remove: (key: string) => run(store, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  all: () => run<T[]>(store, 'readonly', (s) => s.getAll()),
})

export const handles = table<FileSystemFileHandle>('handles')
export const folders = table<FileSystemDirectoryHandle>('folders')
export const drafts = table<Draft>('drafts')
export const translations = table<SavedTranslation>('drafts')
export const recents = table<Recent>('recents')
export const projects = table<SavedProject>('projects')

export async function remember(item: Recent): Promise<void> {
  await recents.set(item.id, item)
  const old = (await recents.all()).sort((a, b) => b.time - a.time).slice(30)
  for (const r of old) {
    await recents.remove(r.id)
    await translations.remove('tr:' + r.id)
    if (!r.url) await handles.remove(r.id)
  }
}
