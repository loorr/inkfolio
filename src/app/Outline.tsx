import { useEffect, useMemo, useRef, useState } from 'react'
import type { OutlineItem } from '../core/outline'
import { Icon } from './ui'
import { msg } from '../platform/i18n'

export function Outline({ items, active, onPick, head }: { head?: React.ReactNode; items: OutlineItem[]; active: number; onPick(item: OutlineItem): void }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const nav = useRef<HTMLElement>(null)
  const min = useMemo(() => Math.min(6, ...items.map((i) => i.level)), [items])
  const rows = useMemo(() => {
    let hide = 7
    return items.map((item, i) => {
      if (item.level <= hide) hide = 7
      const hidden = item.level > hide
      const parent = (items[i + 1]?.level ?? 0) > item.level
      if (!hidden && parent && closed.has(item.id)) hide = item.level
      return { item, hidden, parent, index: i }
    })
  }, [items, closed])

  // 当前章节滚出目录可视区时跟过去；折叠时高亮落在可见的上级标题上。
  let current = active
  while (current > 0 && rows[current]?.hidden) current--
  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' })
  }, [current])

  const toggle = (id: string) =>
    setClosed((old) => {
      const next = new Set(old)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const parents = rows.filter((r) => r.parent).map((r) => r.item.id)

  return (
    <nav className="outline" ref={nav} aria-label={msg('目录')}>
      {head && <div className="side-head">{head}</div>}
      <div className="outline-head">
        <span>{msg('目录')}</span>
        {parents.length > 0 && (
          <button type="button" onClick={() => setClosed(closed.size ? new Set() : new Set(parents))}>
            {closed.size ? msg('全部展开') : msg('全部折叠')}
          </button>
        )}
      </div>
      {!items.length && <p className="outline-empty">{msg('文档里还没有标题')}</p>}
      <ul>
        {rows.map(({ item, hidden, parent, index }) =>
          hidden ? null : (
            <li key={item.id} style={{ '--depth': item.level - min } as React.CSSProperties}>
              {parent ? (
                <button type="button" className={`twist ${closed.has(item.id) ? '' : 'open'}`} aria-label={closed.has(item.id) ? msg('展开') : msg('折叠')} aria-expanded={!closed.has(item.id)} onClick={() => toggle(item.id)}>
                  <Icon name="chevron" size={12} />
                </button>
              ) : (
                <span className="twist" />
              )}
              <a href={'#' + item.id} title={item.text} aria-current={index === current ? 'location' : undefined} onClick={(e) => { e.preventDefault(); onPick(item) }}>
                {item.text || msg('（空标题）')}
              </a>
            </li>
          ),
        )}
      </ul>
    </nav>
  )
}
