/**
 * 合并标签：找到已经打开的 Quokkadown，把文件交给它。
 * 阅读页和后台脚本共用，所以这里不引用界面代码。
 */
export type Message =
  | { t: 'who'; from: string }
  | { t: 'here'; from: string; to: string; seen: number }
  /** url：要显示的文件，null 表示只在后面打开，不切换；others：同一批的其他文件 */
  | { t: 'open'; from: string; to: string; url: string | null; others?: string[] }
  | { t: 'taken'; from: string; to: string }
  /** 新的阅读页可以接收文件了 */
  | { t: 'ready'; from: string }

export const CHANNEL = 'quokkadown'
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 已经打开的阅读页。 */
export async function readers(): Promise<chrome.runtime.ExtensionContext[]> {
  const page = chrome.runtime.getURL('app.html')
  const list = await chrome.runtime.getContexts({ contextTypes: ['TAB' as chrome.runtime.ContextType] })
  return list.filter((c) => c.documentUrl?.startsWith(page))
}

/** 交给最近用过的阅读页，count 是现有的个数。返回 true 表示对方已经接收。 */
export async function give(url: string | null, count: number, others: string[] = [], patience = 1500): Promise<boolean> {
  const me = crypto.randomUUID()
  const channel = new BroadcastChannel(CHANNEL)
  try {
    const found: { id: string; seen: number }[] = []
    let first = () => {}
    let every = () => {}
    let taken = () => {}
    const some = new Promise<void>((r) => (first = r))
    const all = new Promise<void>((r) => (every = r))
    const done = new Promise<void>((r) => (taken = r))
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.t === 'here' && data.to === me) {
        found.push({ id: data.from, seen: data.seen })
        first()
        if (found.length >= count) every()
      } else if (data.t === 'taken' && data.to === me) taken()
    }
    channel.postMessage({ t: 'who', from: me } satisfies Message)
    // 有页面正忙着排版时回应会慢一些；有一个回应后再稍等，看有没有更近用过的；都回应了就不等。
    await Promise.race([some, wait(900)])
    if (!found.length) return false
    await Promise.race([all, wait(40)])
    const to = found.sort((a, b) => b.seen - a.seen)[0].id
    channel.postMessage({ t: 'open', from: me, to, url, ...(others.length && { others }) } satisfies Message)
    return await Promise.race([done.then(() => true), wait(patience).then(() => false)])
  } finally {
    channel.close()
  }
}

interface Item {
  url: string
  tab: number
  window: number
  /** true：已经交出去；false：请在自己的标签页里打开 */
  reply: (moved: boolean) => void
}

const queue: Item[] = []
let running = false
let arrived = () => {}

/**
 * 后台脚本：本地文件页面还没跳转时就先问这里，不必等整个阅读页载入再关掉。
 * 一次打开的几个文件集中处理：正在显示的那个最后切换一次，其余的直接放到后面。
 */
export function handOver(url: string, tab: chrome.tabs.Tab): Promise<boolean> {
  return new Promise((reply) => {
    queue.push({ url, tab: tab.id!, window: tab.windowId, reply })
    arrived()
    if (!running) void run()
  })
}

async function run(): Promise<void> {
  running = true
  while (queue.length) {
    const front = await gather()
    const batch = queue.splice(0)
    try {
      await settle(batch, front)
    } catch {
      // 出了意外就各自打开，不丢文件。
      batch.forEach((i) => i.reply(false))
    }
  }
  running = false
}

/** 各窗口正在显示的标签页。都在后面的话，正在显示的那个文件多半马上就到，稍等一下。 */
async function gather(): Promise<chrome.tabs.Tab[]> {
  const late = wait(150).then(() => true)
  for (;;) {
    const next = new Promise<boolean>((r) => (arrived = () => r(false)))
    const front = await chrome.tabs.query({ active: true }).catch(() => [])
    if (queue.some((i) => front.some((t) => t.id === i.tab)) || (await Promise.race([next, late]))) return front
  }
}

async function settle(batch: Item[], front: chrome.tabs.Tab[]): Promise<void> {
  const shown = batch.findLast((i) => front.some((t) => t.id === i.tab))
  const open = await readers()
  if (open.length) {
    // 用户正看着阅读页，说明这几个文件是同一批里晚到的，不再切换。
    const watching = front.some((t) => t.windowId === batch[0].window && open.some((c) => c.tabId === t.id))
    const main = shown ?? (watching ? null : batch[batch.length - 1])
    if (await give(main?.url ?? null, open.length, batch.filter((i) => i !== main).map((i) => i.url), 3000)) {
      batch.forEach((i) => i.reply(true))
      await chrome.tabs.remove(batch.map((i) => i.tab)).catch(() => undefined)
      return
    }
    return batch.forEach((i) => i.reply(false))
  }
  // 还没有阅读页：让正在显示的那个就地打开，其余的等它准备好再交给它。
  const host = shown ?? batch[batch.length - 1]
  const channel = new BroadcastChannel(CHANNEL)
  const ready = new Promise<void>((r) => (channel.onmessage = ({ data }: MessageEvent<Message>) => void (data.t === 'ready' && r())))
  queue.unshift(...batch.filter((i) => i !== host))
  host.reply(false)
  await Promise.race([ready, wait(3000)])
  channel.close()
}
