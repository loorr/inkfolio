/**
 * 合并标签：在系统里双击的文件，交给已经打开的 Quokkadown，自己这个浏览器标签随后关掉。
 * 任何一步没有回应，就在这里照常打开，不会丢掉用户要看的文件。
 */
import { CHANNEL, give, readers, type Message } from '../extension/merge'
import { getPrefs } from '../platform/prefs'

/** 接收文件：url 是要显示的，others 只放到后面。显示出来（或确定打不开）之后才算完成。 */
type Receive = (url: string | null, others: string[]) => Promise<void>

const me = crypto.randomUUID()
const isFile = (url: unknown): url is string => typeof url === 'string' && /^file:\/\//i.test(url)

/** 别的 Quokkadown 页面有几个。查不到时按“可能有”处理。 */
const others = () => readers().then((list) => list.length - 1, () => Infinity)

async function ask(url: string): Promise<boolean> {
  const count = await others()
  return count > 0 && give(url, count)
}

/** 一次选中几个文件打开时，几个页面会同时启动；排队进行，后来的才找得到先来的。 */
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('quokkadown-open', run) : run()
}

let seen = Date.now()

function host(receive: Receive): void {
  const channel = new BroadcastChannel(CHANNEL)
  const touch = () => void (document.visibilityState === 'visible' && (seen = Date.now()))
  addEventListener('focus', touch)
  document.addEventListener('visibilitychange', touch)
  channel.onmessage = async ({ data }: MessageEvent<Message>) => {
    if (!getPrefs().tabs) return
    if (data.t === 'who') channel.postMessage({ t: 'here', from: me, to: data.from, seen } satisfies Message)
    else if (data.t === 'open' && data.to === me && (data.url === null || isFile(data.url))) {
      // 内容排好了再切过来，不让人看到中间的空白。
      await receive(data.url, (data.others ?? []).filter(isFile))
      // 先把自己切到前面，对方再关闭，浏览器才不会跳到别的标签。
      if (data.url !== null) try {
        const tab = await chrome.tabs.getCurrent()
        if (tab?.id !== undefined) await chrome.tabs.update(tab.id, { active: true })
        if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true })
      } catch { /* 切不过去也已经打开了 */ }
      channel.postMessage({ t: 'taken', from: me, to: data.from } satisfies Message)
    }
  }
  addEventListener('pagehide', () => channel.close())
  channel.postMessage({ t: 'ready', from: me } satisfies Message)
}

/** 返回 true 表示文件已交给别的页面，这一页正在关闭。 */
export function start(url: string | null, receive: Receive): Promise<boolean> {
  return inTurn(async () => {
    if (url && getPrefs().tabs && (await ask(url).catch(() => false))) {
      const tab = await chrome.tabs.getCurrent().catch(() => undefined)
      if (tab?.id !== undefined) void chrome.tabs.remove(tab.id).catch(() => window.close())
      else window.close()
      return true
    }
    host(receive)
    return false
  })
}
