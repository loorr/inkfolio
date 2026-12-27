import { handOver } from './merge'

/** 后台脚本：点图标打开主页，首次安装时显示引导，以及替本地文件页面跳转到阅读页、合并标签。 */
chrome.action.onClicked.addListener(() => void chrome.tabs.create({ url: 'app.html' }))

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') void chrome.tabs.create({ url: 'app.html?view=guide' })
})

chrome.runtime.onMessage.addListener((m: { type?: string; url?: string }, sender, reply) => {
  if ((m?.type !== 'open' && m?.type !== 'merge') || sender.id !== chrome.runtime.id || !sender.tab?.id || !sender.url?.startsWith('file:')) return
  if (m.type === 'merge') {
    // 无痕窗口和普通窗口互不相通。
    if (!sender.tab || sender.tab.incognito || !m.url?.startsWith('file:')) return
    void handOver(m.url, sender.tab).then(reply)
    return true
  }
  if (m.url?.startsWith(chrome.runtime.getURL('app.html') + '?file=')) void chrome.tabs.update(sender.tab.id, { url: m.url })
})
