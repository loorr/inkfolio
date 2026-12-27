import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { titleOf } from '../core/outline'
import { getPrefs, setPrefs, usePrefs, type Mode } from '../platform/prefs'
import { AuthorizeDialog, ConflictDialog, GuideDialog, ReadingSettings, SettingsDialog, ShortcutsDialog } from './Dialogs'
import { ErrorPage, Home } from './Home'
import { session, useSession } from './session'
import { Icon, keys, Tool } from './ui'
import { translateSelection } from './SelectionTranslator'
import { TranslateBar } from './TranslateBar'
import { TranslateDialog } from './TranslateDialog'
import { translation, useTranslation, type View } from './translation'
import { Workspace, type WorkspaceApi } from './Workspace'

const PdfDialog = lazy(() => import('./PdfDialog').then((m) => ({ default: m.PdfDialog })))

const MODES: [Mode, 'read' | 'split' | 'edit', string, string][] = [
  ['read', 'read', '阅读', 'Alt+1'],
  ['split', 'split', '分屏', 'Alt+2'],
  ['edit', 'edit', '编辑', 'Alt+3'],
]

export function App() {
  const s = useSession()
  const prefs = usePrefs()
  const tr = useTranslation()
  const api = useRef<WorkspaceApi | null>(null)
  const [popover, setPopover] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const dirty = !!s.doc && s.text !== s.doc.disk
  const open = s.phase === 'open'

  // 主题
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => (document.documentElement.dataset.theme = prefs.theme === 'system' ? (dark.matches ? 'dark' : 'light') : prefs.theme)
    apply()
    dark.addEventListener('change', apply)
    return () => dark.removeEventListener('change', apply)
  }, [prefs.theme])

  // 标签页标题
  useEffect(() => {
    if (!open || !s.doc) return void (document.title = '墨页')
    const id = setTimeout(() => {
      const parsed = api.current?.parsed()
      const title = parsed ? titleOf(parsed, s.doc!.name) : s.doc!.name
      document.title = `${dirty ? '● ' : ''}${title === s.doc!.name ? title : `${title} — ${s.doc!.name}`}`
    }, 120)
    return () => clearTimeout(id)
  }, [open, s.doc, s.text, dirty])

  // 换了文档，译文也跟着换
  useEffect(() => {
    if (s.doc) void translation.attach(s.doc.id, s.revision)
  }, [s.doc?.id, s.revision])

  // 离开前提醒；草稿随时落盘
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (session.dirty || translation.state.running) e.preventDefault()
    }
    const hide = () => void (document.visibilityState === 'hidden' ? session.saveDraft() : session.checkDisk())
    const focus = () => void session.checkDisk()
    addEventListener('beforeunload', leave)
    addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', hide)
    addEventListener('focus', focus)
    return () => {
      removeEventListener('beforeunload', leave)
      removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', hide)
      removeEventListener('focus', focus)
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
      void session.drop(e.dataTransfer!)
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
      const doc = session.state.phase === 'open'
      const busy = session.state.dialog !== null
      const act = (f: () => void) => {
        e.preventDefault()
        e.stopPropagation()
        if (!busy) f()
      }
      if (mod && !e.altKey) {
        if (k === 's' && doc) return act(() => void (translation.state.view === 'target' ? translation.save() : e.shiftKey ? session.saveAs() : session.save()))
        if (k === 'o' && !e.shiftKey) return act(() => void session.pick())
        if (k === 'p' && doc) return act(() => session.set({ dialog: 'pdf' }))
        if (k === 'e' && doc && !e.shiftKey) return act(() => api.current?.setMode(getPrefs().mode === 'read' ? 'split' : 'read'))
        if (e.code === 'Backslash') return act(() => setPrefs({ outline: !getPrefs().outline }))
      } else if (e.altKey && !mod && doc) {
        if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') return act(() => api.current?.setMode((['read', 'split', 'edit'] as const)[+e.code[5] - 1]))
        if (e.code === 'KeyT') return act(() => translateSelection() || session.set({ dialog: 'translate' }))
        if (e.code === 'KeyQ') return act(() => translation.setView((['source', 'target', 'both'] as View[])[((['source', 'target', 'both'] as View[]).indexOf(translation.state.view) + 1) % 3]))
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
    const close = (e: PointerEvent) => !(e.target as Element).closest('.popover, .popover-anchor') && setPopover(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPopover(false)
    addEventListener('pointerdown', close)
    addEventListener('keydown', esc)
    return () => {
      removeEventListener('pointerdown', close)
      removeEventListener('keydown', esc)
    }
  }, [popover])

  const close = () => session.set({ dialog: null })
  // 引用保持不变，否则对话框会把每次重绘都当成内容变化而重新排版。
  const parsed = useCallback(() => api.current!.parsed(), [])
  return (
    <div className={`app ${immersive ? 'immersive' : ''}`}>
      {open && (
        <header className="toolbar">
          <div className="tools">
            <Tool icon="outline" label="目录" keys={keys('Mod+\\')} active={prefs.outline} onClick={() => setPrefs({ outline: !prefs.outline })} />
            <Tool icon="open" label="打开文件" keys={keys('Mod+O')} onClick={() => void session.pick()} />
          </div>
          <div className="doc-name" title={s.doc!.url ? decodeSafe(s.doc!.url) : s.doc!.name}>
            <strong>{s.doc!.name}</strong>
            {dirty && <span className="dirty" title="有未保存的修改">未保存</span>}
          </div>
          <div className="tools">
            <span className="segmented modes" role="radiogroup" aria-label="模式">
              {MODES.map(([mode, icon, label, k]) => (
                <button key={mode} type="button" role="radio" aria-checked={prefs.mode === mode} className={prefs.mode === mode ? 'on' : ''} title={`${label}模式（${keys(k)}）`} onClick={() => api.current?.setMode(mode)}>
                  <Icon name={icon} size={16} /><span>{label}</span>
                </button>
              ))}
            </span>
            {prefs.mode !== 'read' && (
              <>
                <Tool icon="undo" label="撤销" keys={keys('Mod+Z')} onClick={() => api.current?.editor()?.undo()} />
                <Tool icon="redo" label="重做" keys={keys('Mod+Shift+Z')} onClick={() => api.current?.editor()?.redo()} />
                <Tool icon="find" label="查找和替换" keys={keys('Mod+F')} onClick={() => api.current?.editor()?.find()} />
              </>
            )}
            {tr.view === 'target' ? (
              <Tool icon="save" label="另存译文" keys={keys('Mod+S')} disabled={tr.running} onClick={() => void translation.save()} />
            ) : (
              <Tool icon="save" label="保存" keys={keys('Mod+S')} disabled={s.saving || (!dirty && !!s.doc?.handle)} onClick={() => void session.save()} />
            )}
            <Tool icon="translate" label="翻译" keys={keys('Alt+T')} active={tr.running || tr.view !== 'source'} onClick={() => session.set({ dialog: 'translate' })} />
            <span className="popover-anchor">
              <Tool icon="type" label="阅读外观" active={popover} onClick={() => setPopover(!popover)} />
              {popover && <div className="popover" role="dialog" aria-label="阅读外观"><ReadingSettings /></div>}
            </span>
            <Tool icon="full" label="全屏阅读" keys={keys('Alt+Enter')} onClick={() => void toggleFull()} />
            <Tool icon="settings" label="设置" onClick={() => session.set({ dialog: 'settings' })} />
            <button type="button" className="primary export" title={`导出 PDF（${keys('Mod+P')}）`} onClick={() => session.set({ dialog: 'pdf' })}><Icon name="pdf" size={16} /> PDF</button>
          </div>
        </header>
      )}
      {open && s.draft && (
        <div className="banner">
          <span>发现上次没有保存的草稿（{new Date(s.draft.time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）{s.draft.base !== s.doc!.disk && '，之后原文件又有改动'}。</span>
          <button type="button" className="primary" onClick={() => session.restoreDraft()}>恢复草稿</button>
          <button type="button" onClick={() => session.discardDraft()}>丢弃</button>
        </div>
      )}
      {open && s.outside !== null && s.dialog !== 'conflict' && (
        <div className="banner warn">
          <span>这个文件刚刚被别的程序改过，而你这里也有未保存的修改。</span>
          <button type="button" onClick={() => session.set({ dialog: 'conflict' })}>查看差别</button>
        </div>
      )}
      {open && <TranslateBar />}
      {open && <Workspace api={api} />}
      {s.phase === 'home' && <Home />}
      {s.phase === 'error' && <ErrorPage />}

      {s.dialog === 'settings' && <SettingsDialog onClose={close} extra={<SettingsLinks />} />}
      {s.dialog === 'shortcuts' && <ShortcutsDialog onClose={close} />}
      {s.dialog === 'translate' && <TranslateDialog onClose={close} />}
      {s.dialog === 'guide' && <GuideDialog onClose={close} />}
      {s.dialog === 'authorize' && s.doc && <AuthorizeDialog onClose={close} />}
      {s.dialog === 'conflict' && s.outside !== null && <ConflictDialog onClose={close} />}
      {s.dialog === 'pdf' && open && (
        <Suspense fallback={<div className="pdf-dialog"><p className="center">载入中…</p></div>}>
          <PdfDialog parsed={parsed} fileName={tr.view === 'source' ? s.doc!.name : translation.fileName(tr.view === 'both' ? '对照' : tr.target)} onClose={close} onJump={(o) => api.current?.jumpToSource(o)} />
        </Suspense>
      )}
      {dragging && <div className="dropzone"><p>松开鼠标打开文档</p></div>}
      {s.toast && <div key={s.toast.key} className={`toast ${s.toast.tone}`} role={s.toast.tone === 'error' ? 'alert' : 'status'}>{s.toast.text}</div>}
    </div>
  )
}

const SettingsLinks = () => (
  <section className="settings-links">
    <button type="button" className="link" onClick={() => session.set({ dialog: 'translate' })}>翻译服务和密钥</button>
    <button type="button" className="link" onClick={() => session.set({ dialog: 'shortcuts' })}>快捷键</button>
    <button type="button" className="link" onClick={() => session.set({ dialog: 'guide' })}>使用引导</button>
  </section>
)

const decodeSafe = (u: string) => {
  try {
    return decodeURIComponent(u)
  } catch {
    return u
  }
}
