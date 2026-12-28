/** IndexedDB：文件句柄、草稿、最近文件。句柄只能存在这里，chrome.storage 存不了。 */
import { SECRETS_DB } from './secrets'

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

const NAME = 'quokkadown'
type Entry = [store: Store, key: IDBValidKey, value: unknown]

/**
 * 扩展改过名，数据库也跟着换了名字。除了放加密钥匙的，扩展只有一个库，所以新库还不存在时，另外那个就是改名前的，
 * 把里面的草稿和句柄读出来，放进新库。旧库不删；读不出来就从空库开始。
 */
async function inherit(): Promise<Entry[]> {
  try {
    const names = (await indexedDB.databases()).map((d) => d.name)
    const old = names.find((n) => n && n !== NAME && n !== SECRETS_DB)
    if (!old || names.includes(NAME)) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(old)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      const stores = STORES.filter((s) => db.objectStoreNames.contains(s))
      if (!stores.length) return []
      return await new Promise((resolve, reject) => {
        const found: Entry[] = []
        const tx = db.transaction(stores, 'readonly')
        for (const s of stores) {
          const req = tx.objectStore(s).openCursor()
          req.onsuccess = () => {
            if (!req.result) return
            found.push([s, req.result.key, req.result.value])
            req.result.continue()
          }
        }
        tx.oncomplete = () => resolve(found)
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  } catch {
    return []
  }
}

let opening: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  return (opening ??= inherit().then((entries) => new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 2)
    req.onupgradeneeded = (e) => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
      if (e.oldVersion === 0) for (const [s, key, value] of entries) req.transaction!.objectStore(s).put(value, key)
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
  })))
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
