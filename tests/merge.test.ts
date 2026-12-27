import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CHANNEL, handOver, wait, type Message } from '../src/extension/merge'

/** 后台脚本合并标签：真实的 BroadcastChannel，模拟的浏览器标签页。 */
let channel: BroadcastChannel
let got: Message[]
let removed: number[][]
let active: number[]
let pages: number[]

const file = (n: number) => `file:///${n}.md`
const tab = (id: number) => ({ id, windowId: 1 }) as chrome.tabs.Tab
const host = (answer = true) => {
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    got.push(data)
    if (data.t === 'who') channel.postMessage({ t: 'here', from: 'host', to: data.from, seen: 1 })
    if (data.t === 'open' && answer) channel.postMessage({ t: 'taken', from: 'host', to: data.from })
  }
}
const opened = () => got.filter((m) => m.t === 'open').map((m) => [m.url, m.others ?? []])

beforeEach(() => {
  channel = new BroadcastChannel(CHANNEL)
  got = []
  removed = []
  active = []
  pages = []
  vi.stubGlobal('chrome', {
    runtime: { getURL: (p: string) => 'chrome-extension://id/' + p, getContexts: async () => pages.map((tabId) => ({ tabId, documentUrl: 'chrome-extension://id/app.html?file=x' })) },
    tabs: { query: async () => active.map(tab), remove: async (ids: number[]) => void removed.push(ids) },
  })
})
afterEach(() => {
  channel.close()
  vi.unstubAllGlobals()
})

test('一次打开几个文件：只交接一次，只切换到正在显示的那个', async () => {
  pages = [9]
  active = [3]
  host()
  // 后面的标签页先到，正在显示的晚一点到。
  const first = [1, 2].map((n) => handOver(file(n), tab(n)))
  await wait(30)
  expect(await Promise.all([...first, handOver(file(3), tab(3))])).toEqual([true, true, true])
  expect(opened()).toEqual([[file(3), [file(1), file(2)]]])
  expect(removed).toEqual([[1, 2, 3]])
})

test('还没有阅读页：正在显示的那个就地打开，其余的等它准备好，再放到后面', async () => {
  active = [3]
  host()
  const replies: [number, boolean][] = []
  const all = [1, 2, 3].map((n) => handOver(file(n), tab(n)).then((r) => replies.push([n, r])))
  await wait(60)
  expect(replies).toEqual([[3, false]])
  expect(opened()).toEqual([])
  pages = [3]
  channel.postMessage({ t: 'ready', from: 'host' })
  await Promise.all(all)
  expect(replies).toEqual([[3, false], [1, true], [2, true]])
  expect(opened()).toEqual([[null, [file(1), file(2)]]])
  expect(removed).toEqual([[1, 2]])
})

test('在别的页面里从后台打开一个文件：仍然切换到阅读页', async () => {
  pages = [9]
  active = [5]
  host()
  expect(await handOver(file(1), tab(1))).toBe(true)
  expect(opened()).toEqual([[file(1), []]])
})

test('阅读页没有接收：各自打开，标签页不关', async () => {
  pages = [9]
  active = [1]
  host(false)
  expect(await handOver(file(1), tab(1))).toBe(false)
  expect(removed).toEqual([])
})
