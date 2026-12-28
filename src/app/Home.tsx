import { useEffect, useState } from 'react'
import { BROWSER } from '../platform/browser'
import { projects, recents, type Recent, type SavedProject } from '../platform/db'
import { fileAccessAllowed, pathFromUrl } from '../platform/files'
import { project } from './project'
import { shell } from './shell'
import { tabs, useSession } from './tabs'
import { Icon, isMac, keys, rich } from './ui'
import { msg } from '../platform/i18n'

export const extensionPage = () => `${BROWSER.extensions}?id=${chrome.runtime.id}`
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
        <h3><span className="step">{access ? '✓' : '1'}</span>{BROWSER.fileSwitch}</h3>
        {access ? (
          <p>{msg('已经打开，本地 Markdown 文件会自动渲染。')}</p>
        ) : (
          <>
            <p>{msg`${BROWSER.name} 默认不让扩展读取本地文件，这个开关只能由你亲手打开。`}</p>
            <ol>
              <li><button type="button" className="link" onClick={openSettingsPage}>{msg('打开“Quokkadown”的扩展详情页')}</button></li>
              <li>{rich`找到**${BROWSER.fileSwitch}**（Allow access to file URLs），把它打开。`}</li>
              <li>{msg('回到这个页面，第一步会自动打勾。已经打开的 Markdown 标签页要刷新一次。')}</li>
            </ol>
          </>
        )}
      </section>
      <section>
        <h3><span className="step">2</span>{msg`双击文件就用 ${BROWSER.name} 打开`}</h3>
        <p>{msg('操作系统的默认打开方式，扩展无权修改，需要设置一次。')}</p>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={os === 'mac'} onClick={() => setOs('mac')}>macOS</button>
          <button type="button" role="tab" aria-selected={os === 'win'} onClick={() => setOs('win')}>Windows</button>
        </div>
        {os === 'mac' ? (
          <ol>
            <li>{rich`在访达里选中任意一个 .md 文件，按 \`⌘\` \`I\` 打开“显示简介”。`}</li>
            <li>{rich`展开**打开方式**，选择 ${BROWSER.app}。列表里没有时选“其他…”，把“启用”改成“所有应用程序”再选。`}</li>
            <li>{rich`点**全部更改…**并确认，以后所有 .md 文件都会用 ${BROWSER.name} 打开。`}</li>
          </ol>
        ) : (
          <ol>
            <li>{rich`右键任意一个 .md 文件，选择**打开方式 → 选择其他应用**。`}</li>
            <li>{msg`选中 ${BROWSER.app}。列表里没有时点“在电脑上选择应用”，找到 ${BROWSER.exe}（通常在 ${BROWSER.folder}）。`}</li>
            <li>{rich`点**始终**。`}</li>
          </ol>
        )}
        <p className="hint">{msg`不想改默认程序也可以：把文件拖进这个页面，或者拖到 ${BROWSER.name} 的标签栏上。`}</p>
      </section>
      <section>
        <h3><span className="step">3</span>{msg('第一次保存时授权一次')}</h3>
        <p>{msg`浏览器不允许网页凭路径直接改写磁盘上的文件。第一次按 ${isMac ? '⌘S' : 'Ctrl+S'} 时，选中原文件或它所在的文件夹，之后就能直接保存。`}</p>
      </section>
    </div>
  )
}

function whereOf(r: Recent, folders: SavedProject[]): string {
  if (r.url) return pathFromUrl(r.url).replace(/[\\/][^\\/]*$/, '')
  const m = /^proj:([^/]+)\/(.*?)[^/]*$/.exec(r.id)
  const folder = m && folders.find((f) => f.id === m[1])
  return folder ? msg`文件夹 ${folder.name}${m[2] ? ` › ${m[2].slice(0, -1).split('/').join(' › ')}` : ''}` : msg('通过选择文件打开')
}

export function Home() {
  const [list, setList] = useState<Recent[]>([])
  const [folders, setFolders] = useState<SavedProject[]>([])
  const access = useFileAccess()
  const load = () => {
    void recents.all().then((r) => setList(r.sort((a, b) => b.time - a.time).slice(0, 12)), () => setList([]))
    void projects.all().then((r) => setFolders(r.sort((a, b) => b.time - a.time).slice(0, 6)), () => setFolders([]))
  }
  useEffect(load, [])
  return (
    <main className="home">
      <div className="home-inner">
        <h1>Quokkadown</h1>
        <p className="lead">{msg('阅读、编辑和排版本地 Markdown 文档。')}</p>
        <div className="home-actions">
          <button type="button" className="primary" onClick={() => void tabs.pick()}><Icon name="read" size={17} /> {msg('打开文件')}</button>
          <button type="button" onClick={() => void project.pick()}><Icon name="folder" size={16} /> {msg('打开文件夹')}</button>
          <button type="button" title={msg`新建文档（${keys('Alt+N')}）`} onClick={() => tabs.newDoc()}>{msg('新建文档')}</button>
          <span>{msg('也可以把文件或文件夹拖到这里')}</span>
        </div>
        {access === false && (
          <div className="notice">
            <p>{rich`**还差一步：**打开“${BROWSER.fileSwitch}”，双击 .md 文件才能直接看到排版后的页面。`}</p>
            <button type="button" onClick={() => shell.open('guide')}>{msg('查看步骤')}</button>
          </div>
        )}
        {folders.length > 0 && (
          <section className="recents">
            <h2>{msg('最近的文件夹')}</h2>
            <ul>
              {folders.map((f) => (
                <li key={f.id}>
                  <button type="button" onClick={() => void project.use(f, true)}><strong>{f.name}</strong></button>
                  <button type="button" className="forget" aria-label={msg`从列表移除 ${f.name}`} title={msg('从列表移除')} onClick={() => void projects.remove(f.id).then(load)}><Icon name="close" size={14} /></button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {list.length > 0 && (
          <section className="recents">
            <h2>{msg('最近打开')}</h2>
            <ul>
              {list.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => void tabs.openRecent(r.id, r.name, r.url)}>
                    <strong>{r.name}</strong>
                    <small>{whereOf(r, folders)}</small>
                  </button>
                  <button type="button" className="forget" aria-label={msg`从列表移除 ${r.name}`} title={msg('从列表移除')} onClick={() => void recents.remove(r.id).then(load)}><Icon name="close" size={14} /></button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="home-foot">
          <button type="button" className="link" onClick={() => shell.open('guide')}>{msg('使用引导')}</button>
          <button type="button" className="link" onClick={() => shell.open('shortcuts')}>{msg('快捷键')}</button>
          <button type="button" className="link" onClick={() => shell.open('settings')}>{msg('设置')}</button>
          <a className="link" href="selftest.html">{msg('自检')}</a>
        </p>
      </div>
    </main>
  )
}

export function ErrorPage() {
  const access = useFileAccess()
  const { error, name } = useSession()
  const session = tabs.active?.session
  const denied = error?.reason === 'no-permission'
  // 打开开关后自动重试，不用用户再点一次。
  useEffect(() => {
    if (denied && access) void session?.retry()
  }, [denied, access, session])
  if (!error || !session) return null
  const locked = error.reason === 'locked'
  return (
    <main className="home">
      <div className="home-inner">
        <h1>{denied ? msg('需要你打开一个开关') : locked ? msg('需要你再次允许') : msg('打不开这个文件')}</h1>
        <p className="lead">{denied ? msg`${BROWSER.name} 还不允许 Quokkadown 读取本地文件。按下面第一步打开后，这份文档会自动显示。` : locked ? msg`页面重新载入后，浏览器要你再确认一次，才能读取“${name}”。` : error.message}</p>
        {denied ? <Guide /> : (
          <div className="home-actions">
            <button type="button" className="primary" onClick={() => void session.retry()}>{locked ? msg('继续访问') : msg('重试')}</button>
            <button type="button" onClick={() => void tabs.pick()}>{msg('选择文件')}</button>
          </div>
        )}
      </div>
    </main>
  )
}
