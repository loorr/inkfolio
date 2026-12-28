import 'katex/dist/katex.min.css'
import './app.css'
import './doc.css'
import { createRoot } from 'react-dom/client'
import { loadPrefs } from '../platform/prefs'
import { loadConfig } from '../translate/config'
import { App } from './App'
import { start } from './handoff'
import { shell } from './shell'
import { Tabs, tabs } from './tabs'
import { LOCALE } from '../platform/i18n'

document.documentElement.lang = LOCALE
await loadPrefs()
const params = new URLSearchParams(location.search)
const asked = params.get('file')
const file = asked && /^file:\/\//i.test(asked) ? asked + location.hash : null
const view = params.get('view')
// 刷新页面时有上次的记录；新开的标签没有。
const saved = Tabs.saved()

const moved = await start(saved ? null : file, (url, others) => {
  if (url) shell.open(null)
  return tabs.receive(url, others)
})
if (!moved) {
  if (view === 'settings' || view === 'guide') shell.open(view)
  const ready = saved ? tabs.restore(saved) : Promise.resolve()
  void ready.then(() => {
    // 地址栏里的文件不在记录里，说明是刚输入的，也要打开。
    if (file && !saved?.tabs.some((t) => t.url === asked)) void tabs.openUrl(file)
  })
  createRoot(document.getElementById('root')!).render(<App opening={!!file || !!saved?.tabs.length} />)
  // 旧版本存的密钥没有加密，读一次就会换成加密的；不翻译的人也不会一直留着明文。
  setTimeout(() => void loadConfig().catch(() => undefined), 1000)
}
