/**
 * 注入 file:// 下的 Markdown 页面：在纯文本显示出来之前，转到阅读页。
 * 这里不读取文件内容，阅读页会按字节重新读取，才能正确判断编码。
 */
const here = location.href
const handOver = (url: string) => void chrome.runtime.sendMessage({ type: 'open', url }).catch(() => document.documentElement?.style.removeProperty('visibility'))

// 目录名以 .md 结尾时，Chrome 显示的是文件列表（text/html），不处理。
if (window === top && /^text\/(plain|markdown|x-markdown)$/.test(document.contentType)) {
  const root = document.documentElement
  if (root) root.style.visibility = 'hidden'
  chrome.storage.local.get('prefs').then(
    async ({ prefs }) => {
      const { autoOpen, tabs, theme } = (prefs ?? {}) as { autoOpen?: boolean; tabs?: boolean; theme?: string }
      if (autoOpen === false) return void root?.style.removeProperty('visibility')
      // 跳转前的空白页也用设定的深浅色，不闪一下白。
      if (root && (theme === 'dark' || theme === 'light')) root.style.colorScheme = theme
      const [url, hash] = here.split('#')
      const page = chrome.runtime.getURL('app.html')
      const target = `${page}?file=${encodeURIComponent(url)}${hash ? '#' + hash : ''}`
      // 先探一下阅读页能不能从这里直接打开；不能的话交给后台脚本来跳转，免得落到浏览器的拦截页上。
      const reachable = fetch(page).then((r) => r.ok, () => false)
      // 已经有打开的阅读页时，后台脚本会把文件交过去并关掉这个标签页。
      if (tabs !== false && (await chrome.runtime.sendMessage({ type: 'merge', url: here }).catch(() => false)) === true) return
      // replace：后退键回到上一个页面，而不是在两个地址之间来回跳。
      if (await reachable) location.replace(target)
      else handOver(target)
    },
    () => root?.style.removeProperty('visibility'),
  )
}
