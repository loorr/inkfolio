import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { titleOf } from '../core/outline'
import { recents, type Recent } from '../platform/db'
import { getPrefs, setPrefs, usePrefs, type Mode } from '../platform/prefs'
import { AuthorizeDialog, ConflictDialog, GuideDialog, ReadingSettings, SettingsDialog, ShortcutsDialog } from './Dialogs'
import { ErrorPage, Home } from './Home'
import { FilePanel, searchFiles } from './FilePanel'
import { project, useProject } from './project'
import { shell, useShell } from './shell'
import { tabs, useSession, useTabs, useTranslation } from './tabs'
import { TabStrip } from './TabStrip'
import { Icon, keys, Tool, useDark } from './ui'
import { translateSelection } from './SelectionTranslator'
import { TranslateBar } from './TranslateBar'
import { TranslateDialog } from './TranslateDialog'
import type { View } from './translation'
import { sideWidth, Workspace } from './Workspace'
import { LOCALE, msg } from '../platform/i18n'

const PdfDialog = lazy(() => import('./PdfDialog').then((m) => ({ default: m.PdfDialog })))

const VIEWS: View[] = ['source', 'target', 'both']
const MODES: [Mode, 'read' | 'split' | 'edit', string, string][] = [
  ['read', 'read', msg('阅读'), 'Alt+1'],
  ['split', 'split', msg('分屏'), 'Alt+2'],
  ['edit', 'edit', msg('编辑'), 'Alt+3'],
]

/** 没有打开文档时也能用的快捷键。⌘N、⌘T、⌘W 由 Chrome 保留，网页收不到，所以用 Alt。 */
const ANYWHERE: Record<string, () => void> = {
  KeyN: () => tabs.newDoc(),
  KeyO: () => void project.pick(),
  KeyF: () => searchFiles(),
  KeyH: () => setPrefs({ autoHide: !getPrefs().autoHide }),
  Comma: () => shell.open('settings'),
  Slash: () => shell.open('shortcuts'),
}

/** 取当前标签的内容；事件处理函数里用，总是最新的。 */
const now = () => tabs.active
const apiOf = () => tabs.active?.api.current ?? null

/** opening：正要打开文件，先不闪一下主页。 */
export function App({ opening }: { opening: boolean }) {
  const s = useSession()
  const { list, active } = useTabs()
  const ui = useShell()
  const folder = useProject()
  const dark = useDark()
  const prefs = usePrefs()
  const tr = useTranslation()
  const [popover, setPopover] = useState<'type' | 'open' | null>(null)
  const [booting, setBooting] = useState(opening)
  const [dragging, setDragging] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const dirty = !!s.doc && s.text !== s.doc.disk
  const open = !!active && s.phase === 'open'
  const inFolder = folder.status !== 'none'
  const autoHide = prefs.autoHide && open && !immersive
  const [peek, setPeek] = useState(false)
  const peekTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** 稍等再出现，鼠标只是路过时不打扰；离开后也稍等再收起 */
  const peekSoon = (on: boolean) => {
    clearTimeout(peekTimer.current)
    peekTimer.current = setTimeout(() => setPeek(on), on ? 150 : 300)
  }
  useEffect(() => {
    if (active) setBooting(false)
  }, [active])
  useEffect(() => {
    // 上次的记录都失效时，回到主页，不停在空白页上。
    const id = setTimeout(() => setBooting(false), 1500)
    return () => clearTimeout(id)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    // theme.js 要在第一帧之前知道设置，而扩展的存储只能异步读取，所以另记一份。
    try {
      localStorage.setItem('theme', prefs.theme)
    } catch { /* 记不下只是可能先闪一下另一种底色 */ }
  }, [prefs.theme])

  // 标签页标题
  useEffect(() => {
    if (!open || !s.doc) return void (document.title = s.name || folder.name || 'Quokkadown')
    let id: ReturnType<typeof setTimeout>
    const show = () => {
      const parsed = apiOf()?.parsed(true)
      const title = parsed ? titleOf(parsed, s.doc!.name) : s.doc!.name
      document.title = `${dirty ? '● ' : ''}${title === s.doc!.name ? title : `${title} — ${s.doc!.name}`}`
      // 长文档还没解析完，标题可能在后面。
      if (parsed?.partial && title === s.doc!.name) id = setTimeout(show, 500)
    }
    id = setTimeout(show, 120)
    return () => clearTimeout(id)
  }, [open, s.doc, s.name, s.text, dirty, folder.name])

  // 离开前提醒；草稿随时落盘
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (!tabs.leaving && tabs.dirty) e.preventDefault()
    }
    const back = () => {
      void now()?.session.checkDisk()
      project.refresh()
    }
    const hide = () => (document.visibilityState === 'hidden' ? tabs.saveDrafts() : back())
    addEventListener('beforeunload', leave)
    addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', hide)
    addEventListener('focus', back)
    return () => {
      removeEventListener('beforeunload', leave)
      removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', hide)
      removeEventListener('focus', back)
    }
  }, [])

  // 拖入文件
  useEffect(() => {
    let depth = 0
    const has = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const enter = (e: DragEvent) => { if (has(e)) { depth++; setDragging(true); e.preventDefault() } }
    const over = (e: DragEvent) => { if (has(e)) e.preventDefault() }
    const leave = (e: DragEvent) => { if (has(e) && --depth <= 0) { depth = 0; setDragging(false) } }
    const drop = (e: DragEvent) => {
      if (!has(e)) return
      e.preventDefault()
      e.stopPropagation()
      depth = 0
      setDragging(false)
      void tabs.dropped(e.dataTransfer!)
    }
    addEventListener('dragenter', enter)
    addEventListener('dragover', over)
    addEventListener('dragleave', leave)
    addEventListener('drop', drop, true)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragover', over)
      removeEventListener('dragleave', leave)
      removeEventListener('drop', drop, true)
    }
  }, [])

  const toggleFull = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else {
      await document.documentElement.requestFullscreen().catch(() => undefined)
      setImmersive(true)
    }
  }
  useEffect(() => {
    const f = () => setImmersive(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])

  // 快捷键。用 code 判断字母以外的键，macOS 的 Option 组合才不会变成特殊字符。
  useEffect(() => {
    const zoom = (d: number) => setPrefs({ zoom: Math.min(2, Math.max(0.5, Math.round((getPrefs().zoom + d) * 100) / 100)) })
    const down = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const tab = now()
      const doc = tab?.session.state.phase === 'open'
      const busy = shell.state.dialog !== null
      const act = (f: () => void) => {
        e.preventDefault()
        e.stopPropagation()
        if (!busy) f()
      }
      if (mod && !e.altKey) {
        if (k === 's' && doc) return act(() => void (tab.translation.state.view === 'target' ? tab.translation.save() : e.shiftKey ? tab.session.saveAs() : tab.session.save()))
        if (k === 'o' && !e.shiftKey) return act(() => void tabs.pick())
        if (k === 'p' && doc) return act(() => shell.open('pdf'))
        if (k === 'e' && doc && !e.shiftKey) return act(() => apiOf()?.setMode(getPrefs().mode === 'read' ? 'split' : 'read'))
        // 阅读时留给浏览器自带的查找，它能搜到排好版的正文。
        if (k === 'f' && doc && !e.shiftKey && tab.translation.state.view !== 'both' && getPrefs().mode !== 'read') return act(() => apiOf()?.editor()?.find())
        if (e.code === 'Backslash') return act(() => setPrefs({ outline: !getPrefs().outline }))
      } else if (e.altKey && !mod && !e.shiftKey && ANYWHERE[e.code]) {
        return act(ANYWHERE[e.code])
      } else if (e.altKey && !mod && tab && ['BracketLeft', 'BracketRight', 'KeyW'].includes(e.code)) {
        return act(() => (e.code === 'KeyW' ? void tabs.close(tab) : tabs.step(e.code === 'BracketRight' ? 1 : -1)))
      } else if (e.altKey && !mod && doc) {
        if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') return act(() => apiOf()?.setMode((['read', 'split', 'edit'] as const)[+e.code[5] - 1]))
        if (e.code === 'KeyT') return act(() => translateSelection() || shell.open('translate'))
        if (e.code === 'KeyQ') return act(() => tab.translation.setView(VIEWS[(VIEWS.indexOf(tab.translation.state.view) + 1) % 3]))
        if (e.code === 'Digit0') return act(() => setPrefs({ zoom: 1 }))
        if (e.code === 'Equal') return act(() => zoom(0.1))
        if (e.code === 'Minus') return act(() => zoom(-0.1))
        if (e.code === 'Enter') return act(() => void toggleFull())
      }
    }
    addEventListener('keydown', down, true)
    return () => removeEventListener('keydown', down, true)
  }, [])

  useEffect(() => {
    if (!popover) return
    const close = (e: PointerEvent) => !(e.target as Element).closest('.popover, .popover-anchor') && setPopover(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPopover(null)
    addEventListener('pointerdown', close)
    addEventListener('keydown', esc)
    return () => {
      removeEventListener('pointerdown', close)
      removeEventListener('keydown', esc)
    }
  }, [popover])

  const close = () => shell.open(null)
  const session = active?.session
  const translation = active?.translation
  // 引用保持不变，否则对话框会把每次重绘都当成内容变化而重新排版。
  const parsed = useCallback(() => apiOf()!.parsed(), [])
  return (
    <div className={`app ${immersive ? 'immersive' : ''}`}>
      <div className={`bars ${autoHide ? 'auto-hide' : ''} ${peek || popover ? 'peek' : ''}`} onPointerEnter={() => peek && peekSoon(true)} onPointerLeave={() => peekSoon(false)}>
      {(active || inFolder) && (
        <header className="toolbar">
          <div className="tools">
            <Tool icon="outline" label={inFolder ? msg('侧栏') : msg('目录')} keys={keys('Mod+\\')} active={prefs.outline} onClick={() => setPrefs({ outline: !prefs.outline })} />
            <span className="popover-anchor">
              <Tool icon="open" label={msg('打开')} keys={keys('Mod+O')} active={popover === 'open'} aria-expanded={popover === 'open'} onClick={() => setPopover(popover === 'open' ? null : 'open')} />
              {popover === 'open' && <OpenMenu done={() => setPopover(null)} />}
            </span>
          </div>
          <div className="doc-name" title={s.doc?.url ? decodeSafe(s.doc.url) : s.name}>
            <strong>{active ? s.name : folder.name}</strong>
            {dirty && <span className="dirty" title={msg('有未保存的修改')}>{msg('未保存')}</span>}
          </div>
          {open && session && translation ? <div className="tools">
            <span className="segmented modes" role="radiogroup" aria-label={msg('模式')}>
              {MODES.map(([mode, icon, label, k]) => (
                <button key={mode} type="button" role="radio" aria-checked={prefs.mode === mode} className={prefs.mode === mode ? 'on' : ''} title={msg`${label}模式（${keys(k)}）`} onClick={() => apiOf()?.setMode(mode)}>
                  <Icon name={icon} size={16} /><span>{label}</span>
                </button>
              ))}
            </span>
            {prefs.mode !== 'read' && (
              <>
                <Tool icon="undo" label={msg('撤销')} keys={keys('Mod+Z')} onClick={() => apiOf()?.editor()?.undo()} />
                <Tool icon="redo" label={msg('重做')} keys={keys('Mod+Shift+Z')} onClick={() => apiOf()?.editor()?.redo()} />
                <Tool icon="find" label={msg('查找和替换')} keys={keys('Mod+F')} onClick={() => apiOf()?.editor()?.find()} />
              </>
            )}
            {tr.view === 'target' ? (
              <Tool icon="save" label={msg('另存译文')} keys={keys('Mod+S')} disabled={tr.running} onClick={() => void translation.save()} />
            ) : (
              <Tool icon="save" label={msg('保存')} keys={keys('Mod+S')} disabled={s.saving || (!dirty && !!s.doc?.handle)} onClick={() => void session.save()} />
            )}
            <Tool icon="translate" label={msg('翻译')} keys={keys('Alt+T')} active={tr.running || tr.view !== 'source'} onClick={() => shell.open('translate')} />
            <span className="popover-anchor">
              <Tool icon="type" label={msg('阅读外观')} active={popover === 'type'} onClick={() => setPopover(popover === 'type' ? null : 'type')} />
              {popover === 'type' && <div className="popover" role="dialog" aria-label={msg('阅读外观')}><ReadingSettings /></div>}
            </span>
            <Tool icon="full" label={msg('全屏阅读')} keys={keys('Alt+Enter')} onClick={() => void toggleFull()} />
            <Tool icon="settings" label={msg('设置')} keys={keys('Alt+,')} onClick={() => shell.open('settings')} />
            <button type="button" className="primary export" title={msg`导出 PDF（${keys('Mod+P')}）`} onClick={() => shell.open('pdf')}><Icon name="pdf" size={16} /> PDF</button>
          </div> : <div className="tools"><Tool icon="settings" label={msg('设置')} keys={keys('Alt+,')} onClick={() => shell.open('settings')} /></div>}
        </header>
      )}
      <TabStrip />
      {autoHide && <div className="bars-edge" onPointerEnter={() => peekSoon(true)} onPointerLeave={() => !peek && clearTimeout(peekTimer.current)} />}
      </div>
      {open && session && s.draft && (
        <div className="banner">
          <span>{msg`发现上次没有保存的草稿（${new Date(s.draft.time).toLocaleString(LOCALE, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）${s.draft.base !== s.doc!.disk ? msg('，之后原文件又有改动') : ''}。`}</span>
          <button type="button" className="primary" onClick={() => session.restoreDraft()}>{msg('恢复草稿')}</button>
          <button type="button" onClick={() => session.discardDraft()}>{msg('丢弃')}</button>
        </div>
      )}
      {open && s.outside !== null && ui.dialog !== 'conflict' && (
        <div className="banner warn">
          <span>{msg('这个文件刚刚被别的程序改过，而你这里也有未保存的修改。')}</span>
          <button type="button" onClick={() => shell.open('conflict')}>{msg('查看差别')}</button>
        </div>
      )}
      {open && <TranslateBar />}
      <div className="main">
        {inFolder && prefs.outline && prefs.side === 'files' && (
          <div className="side" style={{ '--outline-w': `${prefs.outlineWidth}px` } as React.CSSProperties}>
            <FilePanel />
            <div className="grip outline-grip" onPointerDown={dragSide} aria-hidden="true" />
          </div>
        )}
        {list.map((t) => t.seen && <Workspace key={t.key} tab={t} active={t === active && open} />)}
        {!active && inFolder && <p className="main-empty">{msg('从左侧选择一个文件')}</p>}
        {!active && !inFolder && !booting && <Home />}
        {active && s.phase === 'error' && <ErrorPage />}
      </div>

      {ui.dialog === 'settings' && <SettingsDialog onClose={close} extra={<SettingsLinks />} />}
      {ui.dialog === 'shortcuts' && <ShortcutsDialog onClose={close} />}
      {ui.dialog === 'translate' && <TranslateDialog onClose={close} />}
      {ui.dialog === 'guide' && <GuideDialog onClose={close} />}
      {ui.dialog === 'authorize' && s.doc && active && <AuthorizeDialog onClose={close} />}
      {ui.dialog === 'conflict' && s.outside !== null && <ConflictDialog onClose={close} />}
      {ui.dialog === 'pdf' && open && translation && (
        <Suspense fallback={<div className="pdf-dialog"><p className="center">{msg('载入中…')}</p></div>}>
          <PdfDialog parsed={parsed} fileName={tr.view === 'source' ? s.doc!.name : translation.fileName(tr.view === 'both' ? msg('对照##文件名') : tr.target)} onClose={close} onJump={(o) => apiOf()?.jumpToSource(o)} />
        </Suspense>
      )}
      {dragging && <div className="dropzone"><p>{msg('松开鼠标打开文档')}</p></div>}
      {ui.toast && <div key={ui.toast.key} className={`toast ${ui.toast.tone}`} role={ui.toast.tone === 'error' ? 'alert' : 'status'}>{ui.toast.text}</div>}
    </div>
  )
}

function dragSide(e: React.PointerEvent): void {
  e.preventDefault()
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => setPrefs({ outlineWidth: sideWidth(ev.clientX) })
  const up = () => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
}

function OpenMenu({ done }: { done(): void }) {
  const [recent, setRecent] = useState<Recent[]>([])
  useEffect(() => {
    const here = new Set(tabs.state.list.map((t) => t.id))
    void recents.all().then((r) => setRecent(r.filter((x) => !here.has(x.id)).sort((a, b) => b.time - a.time).slice(0, 6)), () => undefined)
  }, [])
  const item = (label: string, run: () => void, hint = '') => (
    <button type="button" role="menuitem" onClick={() => { done(); run() }}><span>{label}</span>{hint && <small>{hint}</small>}</button>
  )
  return (
    <div className="popover menu" role="menu" aria-label={msg('打开')}>
      {item(msg('打开文件…'), () => void tabs.pick(), keys('Mod+O'))}
      {item(msg('打开文件夹…'), () => void project.pick(), keys('Alt+O'))}
      {item(msg('新建文档'), () => tabs.newDoc(), keys('Alt+N'))}
      {recent.length > 0 && <hr />}
      {recent.map((r) => <div key={r.id}>{item(r.name, () => void tabs.openRecent(r.id, r.name, r.url))}</div>)}
    </div>
  )
}

const SettingsLinks = () => (
  <section className="settings-links">
    <button type="button" className="link" onClick={() => shell.open('translate')}>{msg('翻译服务和密钥')}</button>
    <button type="button" className="link" onClick={() => shell.open('shortcuts')}>{msg('快捷键')}</button>
    <button type="button" className="link" onClick={() => shell.open('guide')}>{msg('使用引导')}</button>
  </section>
)

const decodeSafe = (u: string) => {
  try {
    return decodeURIComponent(u)
  } catch {
    return u
  }
}
