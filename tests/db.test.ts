import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('indexedDB', new IDBFactory())
})

const seed = (name: string, stores: Record<string, [string, unknown][]>) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, 2)
    req.onupgradeneeded = () => {
      for (const [s, rows] of Object.entries(stores)) {
        const store = req.result.createObjectStore(s)
        for (const [k, v] of rows) store.put(v, k)
      }
    }
    req.onsuccess = () => (req.result.close(), resolve())
    req.onerror = () => reject(req.error)
  })

test('改名前的草稿和最近文件会带到新库，旧库保留', async () => {
  await seed('old-name', { drafts: [['a', { id: 'a', text: '草稿' }], ['tr:a', { id: 'a', text: 'draft' }]], recents: [['a', { id: 'a', name: 'a.md' }]] })
  const db = await import('../src/platform/db')
  expect((await db.drafts.get('a'))?.text).toBe('草稿')
  expect((await db.translations.get('tr:a'))?.text).toBe('draft')
  expect((await db.recents.all()).map((r) => r.name)).toEqual(['a.md'])
  expect(await db.projects.all()).toEqual([])
  expect((await indexedDB.databases()).map((d) => d.name).sort()).toEqual(['old-name', 'quokkadown'])
})

test('只在第一次搬：新库里删掉的内容不会再回来', async () => {
  await seed('old-name', { drafts: [['a', { id: 'a', text: '草稿' }]] })
  const first = await import('../src/platform/db')
  await first.drafts.remove('a')
  vi.resetModules()
  const again = await import('../src/platform/db')
  expect(await again.drafts.get('a')).toBeUndefined()
})

test('全新安装：从空库开始', async () => {
  const db = await import('../src/platform/db')
  expect(await db.recents.all()).toEqual([])
})
