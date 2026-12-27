/**
 * 合并标签：在系统里双击的文件，交给已经打开的 Quokkadown，自己这个浏览器标签随后关掉。
 * 任何一步没有回应，就在这里照常打开，不会丢掉用户要看的文件。
 */
import { getPrefs } from '../platform/prefs'

type Message =
  | { t: 'who'; from: string }
  | { t: 'here'; from: string; to: string; seen: number }
  | { t: 'open'; from: string; to: string; url: string }
  | { t: 'taken'; from: string; to: string }

const me = crypto.randomUUID()
const NAME = 'quokkadown'
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 还有没有别的 Quokkadown 页面开着。查不到时按“可能有”处理。 */
async function others(): Promise<boolean> {
  try {
    const page = chrome.runtime.getURL('app.html')
    const list = await chrome.runtime.getContexts({ contextTypes: ['TAB' as chrome.runtime.ContextType] })
    return list.filter((c) => c.documentUrl?.startsWith(page)).length > 1
  } catch {
    return true
  }
}

async function ask(url: string): Promise<boolean> {
  if (!(await others())) return false
  const channel = new BroadcastChannel(NAME)
  try {
    const found: { id: string; seen: number }[] = []
    let first = () => {}
    let taken = () => {}
    const some = new Promise<void>((r) => (first = r))
    const done = new Promise<void>((r) => (taken = r))
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.t === 'here' && data.to === me) {
        found.push({ id: data.from, seen: data.seen })
        first()
      } else if (data.t === 'taken' && data.to === me) taken()
    }
    channel.postMessage({ t: 'who', from: me } satisfies Message)
    // 有页面正忙着排版时回应会慢一些；有一个回应后再稍等，看有没有更近用过的。
    await Promise.race([some, wait(900)])
    if (!found.length) return false
    await wait(40)
    const host = found.sort((a, b) => b.seen - a.seen)[0].id
    channel.postMessage({ t: 'open', from: me, to: host, url } satisfies Message)
    return await Promise.race([done.then(() => true), wait(1500).then(() => false)])
  } finally {
    channel.close()
  }
}

/** 一次选中几个文件打开时，几个页面会同时启动；排队进行，后来的才找得到先来的。 */
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('quokkadown-open', run) : run()
}

let seen = Date.now()

function host(open: (url: string) => void): void {
  const channel = new BroadcastChannel(NAME)
  const touch = () => void (document.visibilityState === 'visible' && (seen = Date.now()))
  addEventListener('focus', touch)
  document.addEventListener('visibilitychange', touch)
  channel.onmessage = async ({ data }: MessageEvent<Message>) => {
    if (!getPrefs().tabs) return
    if (data.t === 'who') channel.postMessage({ t: 'here', from: me, to: data.from, seen } satisfies Message)
    else if (data.t === 'open' && data.to === me && /^file:\/\//i.test(data.url)) {
      open(data.url)
      // 先把自己切到前面，对方再关闭，浏览器才不会跳到别的标签。
      try {
        const tab = await chrome.tabs.getCurrent()
        if (tab?.id !== undefined) await chrome.tabs.update(tab.id, { active: true })
        if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true })
      } catch { /* 切不过去也已经打开了 */ }
      channel.postMessage({ t: 'taken', from: me, to: data.from } satisfies Message)
    }
  }
  addEventListener('pagehide', () => channel.close())
}

/** 返回 true 表示文件已交给别的页面，这一页正在关闭。 */
export function start(url: string | null, open: (url: string) => void): Promise<boolean> {
  return inTurn(async () => {
    if (url && getPrefs().tabs && (await ask(url).catch(() => false))) {
      const tab = await chrome.tabs.getCurrent().catch(() => undefined)
      if (tab?.id !== undefined) void chrome.tabs.remove(tab.id).catch(() => window.close())
      else window.close()
      return true
    }
    host(open)
    return false
  })
}
