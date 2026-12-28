import { useEffect, useRef } from 'react'
import { pathFromUrl } from '../platform/files'
import { useStore } from './store'
import { tabs, useTabs, type Tab } from './tabs'
import { Icon, keys } from './ui'
import { msg } from '../platform/i18n'

/** 同名文件多打开几个时，用上级文件夹区分。 */
const folderOf = (t: Tab): string => {
  const { doc } = t.session.state
  const path = doc?.url ? pathFromUrl(doc.url) : t.id.startsWith('proj:') ? t.id.replace(/^proj:[^/]+\//, '') : ''
  return path.split(/[\\/]/).slice(-2, -1)[0] ?? ''
}

function Item({ tab, active, twin }: { tab: Tab; active: boolean; twin: boolean }) {
  const { text, doc, name, phase } = useStore(tab.session)
  const dirty = !!doc && text !== doc.disk
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active])
  const where = folderOf(tab)
  return (
    <div
      ref={ref}
      className={`doc-tab ${active ? 'on' : ''} ${dirty ? 'dirty-tab' : ''} ${phase === 'error' ? 'failed' : ''}`}
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      title={doc?.url ? pathFromUrl(doc.url) : name}
      onMouseDown={(e) => {
        // 中键关闭；拦下来才不会进入自动滚动。
        if (e.button === 1) e.preventDefault()
        if (e.button === 0 && !(e.target as Element).closest('.tab-close')) tabs.activate(tab)
      }}
      onAuxClick={(e) => e.button === 1 && tabs.close(tab)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') tabs.step(e.key === 'ArrowRight' ? 1 : -1)
        else if (e.key === 'Delete') tabs.close(tab)
      }}
    >
      <span className="tab-name">{name || msg('未命名')}{twin && where && <small> {where}</small>}</span>
      <button type="button" className="tab-close" tabIndex={-1} aria-label={msg`关闭 ${name}`} title={active ? msg`关闭（${keys('Alt+W')}）` : msg('关闭')} onClick={() => tabs.close(tab)}><Icon name="close" size={12} /></button>
    </div>
  )
}

export function TabStrip() {
  const { list, active } = useTabs()
  if (list.length < 2) return null
  const names = list.map((t) => t.session.state.name)
  return (
    <div className="tab-strip" role="tablist" aria-label={msg('打开的文档')} onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY }}>
      {list.map((t, i) => <Item key={t.key} tab={t} active={t === active} twin={names.indexOf(names[i]) !== names.lastIndexOf(names[i])} />)}
    </div>
  )
}
