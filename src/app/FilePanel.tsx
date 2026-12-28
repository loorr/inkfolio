import { useEffect, useMemo, useRef, useState } from 'react'
import { countFiles, filterTree, type DirNode, type TreeNode } from '../platform/tree'
import { setPrefs } from '../platform/prefs'
import { project, useProject } from './project'
import { useStore, type Store } from './store'
import { tabs, useTabs } from './tabs'
import { shell } from './shell'
import { Icon, keys, Segmented, Tool } from './ui'
import { msg } from '../platform/i18n'

/** 侧栏顶部：打开文件夹后，在文件和目录之间切换。 */
export const SideSwitch = ({ value }: { value: 'files' | 'outline' }) => (
  <Segmented label={msg('侧栏')} value={value} options={[['files', msg('文件')], ['outline', msg('目录')]]} onChange={(side) => setPrefs({ side })} />
)

export function FilePanel() {
  const p = useProject()
  return (
    <nav className="files" aria-label={msg('文件夹')}>
      <div className="side-head"><SideSwitch value="files" /></div>
      <div className="files-head">
        <strong title={p.name}>{p.name}</strong>
        {p.status !== 'locked' && (
          <>
            <Tool icon="add" label={msg('新建文件')} onClick={() => void newFile('')} />
            <Tool icon="refresh" label={msg('刷新列表')} onClick={() => void project.rescan()} />
          </>
        )}
        <Tool icon="close" label={msg('关闭文件夹')} onClick={() => project.close()} />
      </div>
      {p.status === 'locked' && (
        <div className="files-note">
          <p>{msg('浏览器重新启动后，需要你再次允许访问这个文件夹。')}</p>
          <button type="button" className="primary" onClick={() => void project.unlock()}>{msg('继续访问')}</button>
        </div>
      )}
      {p.status === 'scanning' && <p className="files-note">{msg('正在读取文件列表…')}</p>}
      {p.status === 'ready' && p.scan && <Tree root={p.scan.root} truncated={p.scan.truncated} total={p.scan.files} />}
    </nav>
  )
}

/** 跳到文件名搜索框；侧栏收着或停在目录时先切过去。 */
export function searchFiles(): void {
  const { status } = project.state
  if (status === 'none') return shell.toast(msg`要按文件名搜索，请先打开文件夹（${keys('Alt+O')}）`)
  setPrefs({ outline: true, side: 'files' })
  requestAnimationFrame(() => {
    const box = document.querySelector<HTMLInputElement>('.files-filter')
    box?.focus()
    box?.select()
  })
}

async function newFile(folder: string): Promise<void> {
  const name = prompt(folder ? msg`在“${folder}”里新建文件` : msg('新建文件'), msg('未命名.md'))
  if (name === null) return
  const path = await project.create(folder, name)
  if (!path) return
  await tabs.openPath(path)
  tabs.active?.api.current?.setMode('split')
}

function Tree({ root, truncated, total }: { root: DirNode; truncated: boolean; total: number }) {
  const { id } = useProject()
  const name = useActivePath()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const list = useRef<HTMLUListElement>(null)
  const shown = useMemo(() => filterTree(root, query), [root, query])
  const searching = !!query.trim()

  // 当前文档所在的文件夹自动展开，并滚到能看见的地方。
  useEffect(() => {
    if (!name) return
    const parts = name.split('/')
    setOpen((old) => {
      const next = new Set(old)
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join('/'))
      return next.size === old.size ? old : next
    })
    const t = setTimeout(() => list.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' }))
    return () => clearTimeout(t)
  }, [name, id])

  // 只有一个文件夹时直接展开，省一次点击。
  useEffect(() => {
    if (root.children.length === 1 && root.children[0].kind === 'dir') setOpen((o) => new Set(o).add(root.children[0].path))
  }, [root])

  const toggle = (path: string) =>
    setOpen((old) => {
      const next = new Set(old)
      if (!next.delete(path)) next.add(path)
      return next
    })
  const node = (n: TreeNode, depth: number): React.ReactNode => {
    const style = { '--depth': depth } as React.CSSProperties
    if (n.kind === 'file')
      return (
        <li key={n.path} style={style}>
          <button type="button" className="file" title={n.path} aria-current={n.path === name ? 'page' : undefined} onClick={(e) => void tabs.openPath(n.path, { background: e.metaKey || e.ctrlKey })} onAuxClick={(e) => e.button === 1 && void tabs.openPath(n.path, { background: true })}>
            <span>{n.name.replace(/\.(md|markdown|mdown|mkd)$/i, '')}</span>
          </button>
        </li>
      )
    const isOpen = searching || open.has(n.path)
    return (
      <li key={n.path} style={style}>
        <div className="dir">
          <button type="button" className={isOpen ? 'open' : ''} aria-expanded={isOpen} title={n.path} onClick={() => toggle(n.path)}><Icon name="chevron" size={12} /><span>{n.name}</span></button>
          <Tool icon="add" label={msg`在 ${n.name} 里新建文件`} onClick={() => void newFile(n.path)} />
        </div>
        {isOpen && <ul>{n.children.map((c) => node(c, depth + 1))}</ul>}
      </li>
    )
  }
  return (
    <>
      <input type="search" className="files-filter" aria-label={msg('按文件名筛选')} placeholder={msg`按文件名筛选（${keys('Alt+F')}）`} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Escape') setQuery('')
        // 选字时的回车不算。
        if (e.key === 'Enter' && searching && !e.nativeEvent.isComposing) list.current?.querySelector<HTMLElement>('.file')?.click()
      }} />
      {!total && <p className="files-note">{msg('这个文件夹里没有 Markdown 文件。')}</p>}
      {searching && countFiles(shown) === 0 && <p className="files-note">{msg('没有匹配的文件')}</p>}
      <ul className="tree" ref={list}>{shown.children.map((n) => node(n, 0))}</ul>
      {truncated && <p className="files-note">{msg`文件太多，只列出了前 ${total.toLocaleString()} 个。`}</p>}
    </>
  )
}

/** 当前文档在项目里的路径；不在项目里时为空。 */
function useActivePath(): string {
  const { active } = useTabs()
  const { id } = useProject()
  useStore<unknown>((active?.session ?? project) as Store<unknown>)
  const prefix = `proj:${id}/`
  return active?.id.startsWith(prefix) ? active.id.slice(prefix.length) : ''
}
