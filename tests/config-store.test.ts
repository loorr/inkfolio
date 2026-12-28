import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test, vi } from 'vitest'
import { detect } from '../src/platform/browser'

const area = () => {
  let data: Record<string, unknown> = {}
  return {
    get: async (k: string) => structuredClone(k in data ? { [k]: data[k] } : {}),
    set: async (v: object) => void (data = { ...data, ...structuredClone(v) }),
    remove: async (k: string) => void delete data[k],
    raw: () => JSON.stringify(data),
  }
}
let local = area()
let session = area()
beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('indexedDB', new IDBFactory())
  local = area()
  session = area()
  vi.stubGlobal('chrome', { storage: { local, session } })
})
const load = () => import('../src/translate/config')
const SECRETS = /g-key|y-app|y-secret|l-key/
const filled = (c: Awaited<ReturnType<typeof load>>) => ({
  ...c.DEFAULT_CONFIG, service: 'llm' as const, glossary: '甲 = a',
  google: { key: 'g-key' }, youdao: { appKey: 'y-app', secret: 'y-secret', vocabId: 'v' }, llm: { ...c.DEFAULT_CONFIG.llm, key: 'l-key', model: 'm' },
})

test('密钥加密保存，换个页面也能读回来', async () => {
  const c = await load()
  await c.saveConfig(filled(c))
  expect(local.raw()).not.toMatch(SECRETS)
  expect(local.raw()).toContain('甲 = a')
  vi.resetModules()
  expect(await (await load()).loadConfig()).toEqual(filled(c))
})

test('旧版本的明文密钥读到就换成加密的，设置不变', async () => {
  const c = await load()
  await local.set({ translate: filled(c) })
  expect(await c.loadConfig()).toEqual(filled(c))
  expect(local.raw()).not.toMatch(SECRETS)
  expect(await c.loadConfig()).toEqual(filled(c))
})

test('连续保存以最后一次为准', async () => {
  const c = await load()
  const keys = ['a', 'b', 'c', 'd']
  void keys.map((key) => c.saveConfig({ ...filled(c), google: { key } }))
  expect((await c.loadConfig()).google.key).toBe('d')
})

test('两个标签页同时第一次保存，用的是同一把钥匙', async () => {
  const a = await load()
  vi.resetModules()
  const b = await load()
  await Promise.all([a.saveConfig(filled(a)), b.saveConfig(filled(b))])
  expect((await a.loadConfig()).llm.key).toBe('l-key')
  expect((await b.loadConfig()).llm.key).toBe('l-key')
})

test('钥匙丢了：密钥要重填，其他设置还在', async () => {
  const c = await load()
  await c.saveConfig(filled(c))
  vi.stubGlobal('indexedDB', new IDBFactory())
  const back = await c.loadConfig()
  expect(back.llm).toMatchObject({ key: '', model: 'm' })
  expect(back.glossary).toBe('甲 = a')
})

test('加密不了时只保留到浏览器关闭，绝不明文写进磁盘', async () => {
  const c = await load()
  vi.stubGlobal('indexedDB', { open: () => { throw new Error('不可用') } })
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await c.saveConfig(filled(c))
  expect(local.raw()).not.toMatch(SECRETS)
  expect((await c.loadConfig()).llm.key).toBe('l-key')
})

test('关闭浏览器后忘掉：磁盘上没有密钥，连加密的也没有', async () => {
  const c = await load()
  await c.saveConfig(filled(c))
  await c.saveConfig({ ...filled(c), sessionOnly: true })
  expect(local.raw()).not.toMatch(SECRETS)
  expect(local.raw()).not.toContain('sealed')
  expect((await c.loadConfig()).llm.key).toBe('l-key')
})

test('改名前的数据库不会和放钥匙的库弄混', async () => {
  const c = await load()
  await c.saveConfig(filled(c))
  const req = indexedDB.open('zz-old', 2)
  req.onupgradeneeded = () => req.result.createObjectStore('drafts').put({ id: 'a', text: '草稿' }, 'a')
  await new Promise<void>((r) => (req.onsuccess = () => (req.result.close(), r())))
  expect((await (await import('../src/platform/db')).drafts.get('a'))?.text).toBe('草稿')
})

test('按浏览器显示名称', () => {
  const ua = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'
  expect(detect(ua).name).toBe('Chrome')
  expect(detect(`${ua} Edg/159.0.0.0`)).toMatchObject({ name: 'Edge', extensions: 'edge://extensions/' })
})
