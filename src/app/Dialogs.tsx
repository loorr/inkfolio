import { useMemo } from 'react'
import { BROWSER } from '../platform/browser'
import { DEFAULT_PREFS, setPrefs, usePrefs } from '../platform/prefs'
import { Guide } from './Home'
import { tabs, useSession } from './tabs'
import { shell } from './shell'
import { DialogBox, keys, rich, Row, Segmented, Slider, Switch } from './ui'
import { msg } from '../platform/i18n'

export function AuthorizeDialog({ onClose }: { onClose(): void }) {
  const { doc } = useSession()
  const session = tabs.active!.session
  const copy = doc?.id.startsWith('copy:')
  return (
    <DialogBox
      title={msg('第一次保存需要授权')}
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={() => void session.saveAs()}>{msg('另存为…')}</button>
          {!copy && <button type="button" onClick={() => void session.authorizeFolder(true)}>{msg('授权整个文件夹…')}</button>}
          <button type="button" className="primary" onClick={() => void session.authorizeFile()}>{msg('选择原文件…')}</button>
        </>
      }
    >
      <p>{rich`${BROWSER.name} 只允许改写你亲自选中的文件。请在接下来的窗口里选中 **${doc?.name}**，Quokkadown 会核对内容，确认是同一个文件后再保存。`}</p>
      {!copy && <p>{msg('如果经常编辑同一个文件夹里的文档，授权整个文件夹更省事：里面的文档以后都能直接保存。')}</p>}
      <p className="hint">{msg('授权只存在这台电脑的浏览器里，随时可以在地址栏左侧的网站设置中撤销。')}</p>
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
  if (s > 2) out.push({ kind: 'gap', text: msg`前面 ${s - 2} 行相同` })
  x.slice(Math.max(0, s - 2), s).forEach((text) => out.push({ kind: 'same', text }))
  x.slice(s, x.length - e).slice(0, 200).forEach((text) => out.push({ kind: 'del', text }))
  y.slice(s, y.length - e).slice(0, 200).forEach((text) => out.push({ kind: 'add', text }))
  if (e) out.push({ kind: 'gap', text: msg`后面 ${e} 行相同` })
  return out
}

export function ConflictDialog({ onClose }: { onClose(): void }) {
  const { outside, text } = useSession()
  const session = tabs.active!.session
  const rows = useMemo(() => diffLines(outside ?? '', text), [outside, text])
  return (
    <DialogBox
      title={msg('原文件在别处被改过')}
      wide
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={() => session.takeOutside()}>{msg('用磁盘上的版本')}</button>
          <button type="button" onClick={() => void session.saveAs()}>{msg('把我的版本另存为…')}</button>
          <button type="button" className="danger" onClick={() => { shell.open(null); void session.save({ overwrite: true }) }}>{msg('用我的版本覆盖')}</button>
        </>
      }
    >
      <p>{msg('打开之后，另一个程序改动了这个文件。红色是磁盘上的内容，绿色是你现在的内容。')}</p>
      <pre className="diff">{rows.map((r, i) => <div key={i} className={r.kind}>{r.kind === 'gap' ? `⋯ ${r.text}` : (r.kind === 'del' ? '− ' : r.kind === 'add' ? '+ ' : '  ') + r.text}</div>)}</pre>
    </DialogBox>
  )
}

const SHORTCUTS: [string, [string, string][]][] = [
  [msg('文件'), [['Alt+N', msg('新建文档')], ['Mod+O', msg('打开文件')], ['Alt+O', msg('打开文件夹')], ['Alt+F', msg('按文件名搜索（文件夹里）')], ['Mod+S', msg('保存')], ['Mod+Shift+S', msg('另存为')], ['Mod+P', msg('导出 PDF')], ['Alt+]', msg('下一个文档')], ['Alt+[', msg('上一个文档')], ['Alt+W', msg('关闭当前文档')]]],
  [msg('视图'), [['Alt+1', msg('阅读模式')], ['Alt+2', msg('分屏模式')], ['Alt+3', msg('专注编辑')], ['Mod+E', msg('在阅读和分屏之间切换')], ['Mod+\\', msg('显示或隐藏目录')], ['Alt+Enter', msg('全屏阅读')], ['Alt+=', msg('放大预览')], ['Alt+-', msg('缩小预览')], ['Alt+0', msg('恢复预览大小')], ['Alt+H', msg('自动隐藏工具栏')], ['Alt+,', msg('设置')], ['Alt+/', msg('快捷键')]]],
  [msg('编辑'), [['Mod+Z', msg('撤销')], ['Mod+Shift+Z', msg('重做')], ['Mod+F', msg('查找；分屏和编辑时可以替换')], ['Mod+B', msg('加粗')], ['Mod+I', msg('斜体')], ['Mod+K', msg('插入链接')], ['Mod+Shift+M', msg('行内公式')]]],
  [msg('翻译'), [['Alt+T', msg('翻译全文或选中的文字')], ['Alt+Q', msg('在原文、译文和对照之间切换')]]],
]

export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  return (
    <DialogBox title={msg('快捷键')} onClose={onClose} wide>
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
  return <DialogBox title={msg('使用引导')} wide onClose={onClose}><Guide /></DialogBox>
}

export function ReadingSettings() {
  const p = usePrefs()
  return (
    <>
      <Row label={msg('主题')}><Segmented label={msg('主题')} value={p.theme} options={[['system', msg('跟随系统')], ['light', msg('浅色')], ['dark', msg('深色')]]} onChange={(theme) => setPrefs({ theme })} /></Row>
      <Row label={msg('正文字体')}><Segmented label={msg('正文字体')} value={p.font} options={[['serif', msg('宋体')], ['sans', msg('黑体')]]} onChange={(font) => setPrefs({ font })} /></Row>
      <Row label={msg('字号')}><Slider label={msg('字号')} value={p.fontSize} min={13} max={26} step={0.5} format={(v) => `${v} px`} onChange={(fontSize) => setPrefs({ fontSize })} /></Row>
      <Row label={msg('行距')}><Slider label={msg('行距')} value={p.lineHeight} min={1.3} max={2.4} step={0.05} format={(v) => v.toFixed(2)} onChange={(lineHeight) => setPrefs({ lineHeight })} /></Row>
      <Row label={msg('页面宽度')}><Slider label={msg('页面宽度')} value={p.pageWidth} min={480} max={1600} step={20} format={(v) => `${v} px`} onChange={(pageWidth) => setPrefs({ pageWidth })} /></Row>
      <Row label={msg('预览缩放')}><Slider label={msg('预览缩放')} value={p.zoom} min={0.5} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(zoom) => setPrefs({ zoom })} /></Row>
      <Row label={msg('自动隐藏工具栏')} hint={msg('鼠标移到页面顶部时出现')}><Switch label={msg('自动隐藏工具栏')} checked={p.autoHide} onChange={(autoHide) => setPrefs({ autoHide })} /></Row>
    </>
  )
}

export function SettingsDialog({ onClose, extra }: { onClose(): void; extra?: React.ReactNode }) {
  const p = usePrefs()
  return (
    <DialogBox title={msg('设置')} wide onClose={onClose} actions={<button type="button" onClick={() => confirm(msg('把阅读、编辑和 PDF 设置恢复为默认值？')) && setPrefs(DEFAULT_PREFS)}>{msg('恢复默认')}</button>}>
      <div className="settings">
        <section><h3>{msg('阅读##标题')}</h3><ReadingSettings /></section>
        <section>
          <h3>{msg('文档')}</h3>
          <Row label={msg('合并到一个标签页')} hint={msg('双击打开的文件都放进同一个浏览器标签页，在里面切换；关闭后每个文件各占一个')}><Switch label={msg('合并到一个标签页')} checked={p.tabs} onChange={(on) => setPrefs({ tabs: on })} /></Row>
          <Row label={msg('自动渲染本地 Markdown')} hint={msg`关闭后，双击文件会看到 ${BROWSER.name} 原来的纯文本页面`}><Switch label={msg('自动渲染本地 Markdown')} checked={p.autoOpen} onChange={(autoOpen) => setPrefs({ autoOpen })} /></Row>
          <Row label={msg('单个换行也换行')} hint={msg('标准 Markdown 会把相邻的两行并成一段')}><Switch label={msg('单个换行也换行')} checked={p.breaks} onChange={(breaks) => setPrefs({ breaks, pdf: { ...p.pdf, breaks } })} /></Row>
          <Row label={msg('显示网络图片')} hint={msg('图片所在的网站会知道你打开了文档')}><Switch label={msg('显示网络图片')} checked={p.remoteImages} onChange={(remoteImages) => setPrefs({ remoteImages })} /></Row>
        </section>
        <section>
          <h3>{msg('编辑和翻译')}</h3>
          <Row label={msg('打开文件时')}><Segmented label={msg('打开文件时')} value={p.mode} options={[['read', msg('阅读')], ['split', msg('分屏')], ['edit', msg('编辑')]]} onChange={(mode) => setPrefs({ mode })} /></Row>
          <Row label={msg('选中文字后')}><Segmented label={msg('选中文字后')} value={p.pickTranslate} options={[['button', msg('显示翻译按钮')], ['instant', msg('直接翻译')], ['off', msg('不处理')]]} onChange={(pickTranslate) => setPrefs({ pickTranslate })} /></Row>
          <Row label={msg('同步滚动')}><Switch label={msg('同步滚动')} checked={p.syncScroll} onChange={(syncScroll) => setPrefs({ syncScroll })} /></Row>
          <Row label={msg('行号')}><Switch label={msg('行号')} checked={p.lineNumbers} onChange={(lineNumbers) => setPrefs({ lineNumbers })} /></Row>
          <Row label={msg('编辑区字号')}><Slider label={msg('编辑区字号')} value={p.editorFontSize} min={11} max={22} step={0.5} format={(v) => `${v} px`} onChange={(editorFontSize) => setPrefs({ editorFontSize })} /></Row>
        </section>
        {extra}
      </div>
    </DialogBox>
  )
}
