import { useState } from 'react'
import { shell } from './shell'
import { tabs, useSession, useTranslation } from './tabs'
import type { View } from './translation'
import { Segmented, Tool } from './ui'

const VIEWS: [View, string][] = [['source', '原文'], ['target', '译文'], ['both', '对照']]

/** 有译文或正在翻译时，出现在工具栏下面的一行。 */
export function TranslateBar() {
  const tr = useTranslation()
  const { text } = useSession()
  const [list, setList] = useState(false)
  const translation = tabs.active?.translation
  if (!translation || (tr.text === null && !tr.running && !tr.error)) return null
  const stale = !tr.running && tr.text !== null && tr.source !== text
  const unfinished = !tr.running && tr.total > 0 && tr.done < tr.total
  return (
    <div className="tr-bar">
      {tr.text !== null && <Segmented label="显示" value={tr.view} options={VIEWS} onChange={(v) => translation.setView(v)} />}
      <span className="tr-state" role="status">
        {tr.running && (
          <>
            <progress max={Math.max(1, tr.total)} value={tr.done} aria-label="翻译进度" />
            {tr.stage}{tr.total > 0 && ` ${tr.done} / ${tr.total}`}
          </>
        )}
        {!tr.running && tr.error && <span className="bad">{tr.error}</span>}
        {!tr.running && !tr.error && stale && '原文在翻译后又有改动'}
        {!tr.running && !tr.error && !stale && unfinished && `译到 ${tr.done} / ${tr.total}`}
        {!tr.running && !tr.error && !stale && !unfinished && (tr.edited ? (tr.saved ? '译文已保存' : '译文有修改') : '')}
      </span>
      {!tr.running && tr.failures.length > 0 && (
        <span className="popover-anchor">
          <button type="button" className="link" aria-expanded={list} onClick={() => setList(!list)}>{tr.failures.length} 段保留了原文</button>
          {list && (
            <div className="popover tr-failures" role="dialog" aria-label="没有译成的段落">
              <ul>{tr.failures.slice(0, 50).map((f) => <li key={f.id}><strong>{f.text.slice(0, 60)}</strong><small>{f.message}</small></li>)}</ul>
            </div>
          )}
        </span>
      )}
      {tr.running ? (
        <button type="button" onClick={() => translation.cancel()}>停止</button>
      ) : (
        <>
          {(tr.error || unfinished || tr.failures.length > 0) && <button type="button" onClick={() => void translation.resume()}>{unfinished || tr.error ? '继续' : '重试'}</button>}
          {stale && !tr.error && !unfinished && <button type="button" onClick={() => void translation.resume()}>更新译文</button>}
          {tr.text !== null && <button type="button" onClick={() => void translation.save()}>另存译文…</button>}
          <button type="button" onClick={() => shell.open('translate')}>设置</button>
          <Tool icon="close" label="丢弃译文" onClick={() => void translation.clear()} />
        </>
      )}
    </div>
  )
}
