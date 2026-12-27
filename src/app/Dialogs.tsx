import { useMemo } from 'react'
import { DEFAULT_PREFS, setPrefs, usePrefs } from '../platform/prefs'
import { Guide } from './Home'
import { tabs, useSession } from './tabs'
import { shell } from './shell'
import { DialogBox, keys, Row, Segmented, Slider, Switch } from './ui'

export function AuthorizeDialog({ onClose }: { onClose(): void }) {
  const { doc } = useSession()
  const session = tabs.active!.session
  const copy = doc?.id.startsWith('copy:')
  return (
    <DialogBox
      title="第一次保存需要授权"
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={() => void session.saveAs()}>另存为…</button>
          {!copy && <button type="button" onClick={() => void session.authorizeFolder(true)}>授权整个文件夹…</button>}
          <button type="button" className="primary" onClick={() => void session.authorizeFile()}>选择原文件…</button>
        </>
      }
    >
      <p>Chrome 只允许改写你亲自选中的文件。请在接下来的窗口里选中 <strong>{doc?.name}</strong>，Quokkadown 会核对内容，确认是同一个文件后再保存。</p>
      {!copy && <p>如果经常编辑同一个文件夹里的文档，授权整个文件夹更省事：里面的文档以后都能直接保存。</p>}
      <p className="hint">授权只存在这台电脑的浏览器里，随时可以在地址栏左侧的网站设置中撤销。</p>
    </DialogBox>
  )
}

/** 逐行对比，只列出有差别的地方。 */
function diffLines(a: string, b: string): { kind: 'same' | 'del' | 'add' | 'gap'; text: string }[] {
  const x = a.split('\n')
  const y = b.split('\n')
  let s = 0
  while (s < x.length && s < y.length && x[s] === y[s]) s++
  let e = 0
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  const out: { kind: 'same' | 'del' | 'add' | 'gap'; text: string }[] = []
  if (s > 2) out.push({ kind: 'gap', text: `前面 ${s - 2} 行相同` })
  x.slice(Math.max(0, s - 2), s).forEach((text) => out.push({ kind: 'same', text }))
  x.slice(s, x.length - e).slice(0, 200).forEach((text) => out.push({ kind: 'del', text }))
  y.slice(s, y.length - e).slice(0, 200).forEach((text) => out.push({ kind: 'add', text }))
  if (e) out.push({ kind: 'gap', text: `后面 ${e} 行相同` })
  return out
}

export function ConflictDialog({ onClose }: { onClose(): void }) {
  const { outside, text } = useSession()
  const session = tabs.active!.session
  const rows = useMemo(() => diffLines(outside ?? '', text), [outside, text])
  return (
    <DialogBox
      title="原文件在别处被改过"
      wide
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={() => session.takeOutside()}>用磁盘上的版本</button>
          <button type="button" onClick={() => void session.saveAs()}>把我的版本另存为…</button>
          <button type="button" className="danger" onClick={() => { shell.open(null); void session.save({ overwrite: true }) }}>用我的版本覆盖</button>
        </>
      }
    >
      <p>打开之后，另一个程序改动了这个文件。红色是磁盘上的内容，绿色是你现在的内容。</p>
      <pre className="diff">{rows.map((r, i) => <div key={i} className={r.kind}>{r.kind === 'gap' ? `⋯ ${r.text}` : (r.kind === 'del' ? '− ' : r.kind === 'add' ? '+ ' : '  ') + r.text}</div>)}</pre>
    </DialogBox>
  )
}

const SHORTCUTS: [string, [string, string][]][] = [
  ['文件', [['Alt+N', '新建文档'], ['Mod+O', '打开文件'], ['Alt+O', '打开文件夹'], ['Alt+F', '按文件名搜索（文件夹里）'], ['Mod+S', '保存'], ['Mod+Shift+S', '另存为'], ['Mod+P', '导出 PDF'], ['Alt+]', '下一个文档'], ['Alt+[', '上一个文档'], ['Alt+W', '关闭当前文档']]],
  ['视图', [['Alt+1', '阅读模式'], ['Alt+2', '分屏模式'], ['Alt+3', '专注编辑'], ['Mod+E', '在阅读和分屏之间切换'], ['Mod+\\', '显示或隐藏目录'], ['Alt+Enter', '全屏阅读'], ['Alt+=', '放大预览'], ['Alt+-', '缩小预览'], ['Alt+0', '恢复预览大小'], ['Alt+H', '自动隐藏工具栏'], ['Alt+,', '设置'], ['Alt+/', '快捷键']]],
  ['编辑', [['Mod+Z', '撤销'], ['Mod+Shift+Z', '重做'], ['Mod+F', '查找；分屏和编辑时可以替换'], ['Mod+B', '加粗'], ['Mod+I', '斜体'], ['Mod+K', '插入链接'], ['Mod+Shift+M', '行内公式']]],
  ['翻译', [['Alt+T', '翻译全文或选中的文字'], ['Alt+Q', '在原文、译文和对照之间切换']]],
]

export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  return (
    <DialogBox title="快捷键" onClose={onClose} wide>
      <div className="shortcuts">
        {SHORTCUTS.map(([group, list]) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>{list.map(([k, text]) => <div key={k}><dt>{text}</dt><dd><kbd>{keys(k)}</kbd></dd></div>)}</dl>
          </section>
        ))}
      </div>
    </DialogBox>
  )
}

export function GuideDialog({ onClose }: { onClose(): void }) {
  return <DialogBox title="使用引导" wide onClose={onClose}><Guide /></DialogBox>
}

export function ReadingSettings() {
  const p = usePrefs()
  return (
    <>
      <Row label="主题"><Segmented label="主题" value={p.theme} options={[['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']]} onChange={(theme) => setPrefs({ theme })} /></Row>
      <Row label="正文字体"><Segmented label="正文字体" value={p.font} options={[['serif', '宋体'], ['sans', '黑体']]} onChange={(font) => setPrefs({ font })} /></Row>
      <Row label="字号"><Slider label="字号" value={p.fontSize} min={13} max={26} step={0.5} format={(v) => `${v} px`} onChange={(fontSize) => setPrefs({ fontSize })} /></Row>
      <Row label="行距"><Slider label="行距" value={p.lineHeight} min={1.3} max={2.4} step={0.05} format={(v) => v.toFixed(2)} onChange={(lineHeight) => setPrefs({ lineHeight })} /></Row>
      <Row label="页面宽度"><Slider label="页面宽度" value={p.pageWidth} min={480} max={1600} step={20} format={(v) => `${v} px`} onChange={(pageWidth) => setPrefs({ pageWidth })} /></Row>
      <Row label="预览缩放"><Slider label="预览缩放" value={p.zoom} min={0.5} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(zoom) => setPrefs({ zoom })} /></Row>
      <Row label="自动隐藏工具栏" hint="鼠标移到页面顶部时出现"><Switch label="自动隐藏工具栏" checked={p.autoHide} onChange={(autoHide) => setPrefs({ autoHide })} /></Row>
    </>
  )
}

export function SettingsDialog({ onClose, extra }: { onClose(): void; extra?: React.ReactNode }) {
  const p = usePrefs()
  return (
    <DialogBox title="设置" wide onClose={onClose} actions={<button type="button" onClick={() => confirm('把阅读、编辑和 PDF 设置恢复为默认值？') && setPrefs(DEFAULT_PREFS)}>恢复默认</button>}>
      <div className="settings">
        <section><h3>阅读</h3><ReadingSettings /></section>
        <section>
          <h3>文档</h3>
          <Row label="合并到一个标签页" hint="双击打开的文件都放进同一个浏览器标签页，在里面切换；关闭后每个文件各占一个"><Switch label="合并到一个标签页" checked={p.tabs} onChange={(on) => setPrefs({ tabs: on })} /></Row>
          <Row label="自动渲染本地 Markdown" hint="关闭后，双击文件会看到 Chrome 原来的纯文本页面"><Switch label="自动渲染本地 Markdown" checked={p.autoOpen} onChange={(autoOpen) => setPrefs({ autoOpen })} /></Row>
          <Row label="单个换行也换行" hint="标准 Markdown 会把相邻的两行并成一段"><Switch label="单个换行也换行" checked={p.breaks} onChange={(breaks) => setPrefs({ breaks, pdf: { ...p.pdf, breaks } })} /></Row>
          <Row label="显示网络图片" hint="图片所在的网站会知道你打开了文档"><Switch label="显示网络图片" checked={p.remoteImages} onChange={(remoteImages) => setPrefs({ remoteImages })} /></Row>
        </section>
        <section>
          <h3>编辑和翻译</h3>
          <Row label="打开文件时"><Segmented label="打开文件时" value={p.mode} options={[['read', '阅读'], ['split', '分屏'], ['edit', '编辑']]} onChange={(mode) => setPrefs({ mode })} /></Row>
          <Row label="选中文字后"><Segmented label="选中文字后" value={p.pickTranslate} options={[['button', '显示翻译按钮'], ['instant', '直接翻译'], ['off', '不处理']]} onChange={(pickTranslate) => setPrefs({ pickTranslate })} /></Row>
          <Row label="同步滚动"><Switch label="同步滚动" checked={p.syncScroll} onChange={(syncScroll) => setPrefs({ syncScroll })} /></Row>
          <Row label="行号"><Switch label="行号" checked={p.lineNumbers} onChange={(lineNumbers) => setPrefs({ lineNumbers })} /></Row>
          <Row label="编辑区字号"><Slider label="编辑区字号" value={p.editorFontSize} min={11} max={22} step={0.5} format={(v) => `${v} px`} onChange={(editorFontSize) => setPrefs({ editorFontSize })} /></Row>
        </section>
        {extra}
      </div>
    </DialogBox>
  )
}
