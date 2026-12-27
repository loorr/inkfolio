import { useEffect, useState } from 'react'
import { recents, type Recent } from '../platform/db'
import { fileAccessAllowed, pathFromUrl } from '../platform/files'
import { clearRecent, session } from './session'
import { Icon, isMac } from './ui'

export const extensionPage = () => `chrome://extensions/?id=${chrome.runtime.id}`
const openSettingsPage = () => void chrome.tabs.create({ url: extensionPage() })

/** 实时反映“允许访问文件网址”的开关状态。 */
export function useFileAccess(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    const check = () => void fileAccessAllowed().then(setOk)
    check()
    addEventListener('focus', check)
    return () => removeEventListener('focus', check)
  }, [])
  return ok
}

export function Guide() {
  const access = useFileAccess()
  const [os, setOs] = useState<'mac' | 'win'>(isMac ? 'mac' : 'win')
  return (
    <div className="guide">
      <section className={access ? 'done' : ''}>
        <h3><span className="step">{access ? '✓' : '1'}</span>允许访问文件网址</h3>
        {access ? (
          <p>已经打开，本地 Markdown 文件会自动渲染。</p>
        ) : (
          <>
            <p>Chrome 默认不让扩展读取本地文件，这个开关只能由你亲手打开。</p>
            <ol>
              <li><button type="button" className="link" onClick={openSettingsPage}>打开“墨笺”的扩展详情页</button></li>
              <li>找到<strong>允许访问文件网址</strong>（Allow access to file URLs），把它打开。</li>
              <li>回到这个页面，第一步会自动打勾。已经打开的 Markdown 标签页要刷新一次。</li>
            </ol>
          </>
        )}
      </section>
      <section>
        <h3><span className="step">2</span>双击文件就用 Chrome 打开</h3>
        <p>操作系统的默认打开方式，扩展无权修改，需要设置一次。</p>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={os === 'mac'} onClick={() => setOs('mac')}>macOS</button>
          <button type="button" role="tab" aria-selected={os === 'win'} onClick={() => setOs('win')}>Windows</button>
        </div>
        {os === 'mac' ? (
          <ol>
            <li>在访达里选中任意一个 .md 文件，按 <kbd>⌘</kbd> <kbd>I</kbd> 打开“显示简介”。</li>
            <li>展开<strong>打开方式</strong>，选择 Google Chrome。列表里没有时选“其他…”，把“启用”改成“所有应用程序”再选。</li>
            <li>点<strong>全部更改…</strong>并确认，以后所有 .md 文件都会用 Chrome 打开。</li>
          </ol>
        ) : (
          <ol>
            <li>右键任意一个 .md 文件，选择<strong>打开方式 → 选择其他应用</strong>。</li>
            <li>选中 Google Chrome。列表里没有时点“在电脑上选择应用”，找到 chrome.exe（通常在 C:\Program Files\Google\Chrome\Application）。</li>
            <li>点<strong>始终</strong>。</li>
          </ol>
        )}
        <p className="hint">不想改默认程序也可以：把文件拖进这个页面，或者拖到 Chrome 的标签栏上。</p>
      </section>
      <section>
        <h3><span className="step">3</span>第一次保存时授权一次</h3>
        <p>浏览器不允许网页凭路径直接改写磁盘上的文件。第一次按 {isMac ? '⌘S' : 'Ctrl+S'} 时，选中原文件或它所在的文件夹，之后就能直接保存。</p>
      </section>
    </div>
  )
}

export function Home() {
  const [list, setList] = useState<Recent[]>([])
  const access = useFileAccess()
  const load = () => void recents.all().then((r) => setList(r.sort((a, b) => b.time - a.time).slice(0, 12)), () => setList([]))
  useEffect(load, [])
  return (
    <main className="home">
      <div className="home-inner">
        <h1>墨笺</h1>
        <p className="lead">阅读、编辑和排版本地 Markdown 文档。</p>
        <div className="home-actions">
          <button type="button" className="primary" onClick={() => void session.pick()}><Icon name="open" size={17} /> 打开文件</button>
          <button type="button" onClick={() => session.openText('未命名.md', '')}>新建文档</button>
          <span>或者把 .md 文件拖到这里</span>
        </div>
        {access === false && (
          <div className="notice">
            <p><strong>还差一步：</strong>打开“允许访问文件网址”，双击 .md 文件才能直接看到排版后的页面。</p>
            <button type="button" onClick={() => session.set({ dialog: 'guide' })}>查看步骤</button>
          </div>
        )}
        {list.length > 0 && (
          <section className="recents">
            <h2>最近打开</h2>
            <ul>
              {list.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => void session.openRecent(r.id, r.url)}>
                    <strong>{r.name}</strong>
                    <small>{r.url ? pathFromUrl(r.url).replace(/[\\/][^\\/]*$/, '') : '通过选择文件打开'}</small>
                  </button>
                  <button type="button" className="forget" aria-label={`从列表移除 ${r.name}`} title="从列表移除" onClick={() => void clearRecent(r.id).then(load)}><Icon name="close" size={14} /></button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="home-foot">
          <button type="button" className="link" onClick={() => session.set({ dialog: 'guide' })}>使用引导</button>
          <button type="button" className="link" onClick={() => session.set({ dialog: 'shortcuts' })}>快捷键</button>
          <button type="button" className="link" onClick={() => session.set({ dialog: 'settings' })}>设置</button>
          <a className="link" href="selftest.html">自检</a>
        </p>
      </div>
    </main>
  )
}

export function ErrorPage() {
  const access = useFileAccess()
  const { error } = session.state
  if (!error) return null
  const denied = error.reason === 'no-permission'
  // 打开开关后自动重试，不用用户再点一次。
  if (denied && access && error.url) queueMicrotask(() => void session.openUrl(error.url!))
  return (
    <main className="home">
      <div className="home-inner">
        <h1>{denied ? '需要你打开一个开关' : '打不开这个文件'}</h1>
        <p className="lead">{denied ? 'Chrome 还不允许墨笺读取本地文件。按下面第一步打开后，这份文档会自动显示。' : error.message}</p>
        {denied ? <Guide /> : (
          <div className="home-actions">
            {error.url && <button type="button" className="primary" onClick={() => void session.openUrl(error.url!)}>重试</button>}
            <button type="button" onClick={() => void session.pick()}>选择文件</button>
          </div>
        )}
      </div>
    </main>
  )
}
