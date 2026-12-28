import { useEffect, useMemo, useRef, useState } from 'react'
import { parseDocument } from '../core/parse'
import { BROWSER } from '../platform/browser'
import { builtinStatus, downloadProgress, onDownload, type BuiltinStatus } from '../translate/builtin'
import { DEFAULT_CONFIG, effective, LLM_PRESETS, loadConfig, missing, parseGlossary, saveConfig, SERVICE_NAMES, SERVICE_NOTES, type DocStyle, type ServiceId, type TranslateConfig } from '../translate/config'
import { consentText, needsConsent, receiverOf, setConsent } from '../translate/consent'
import { STYLE_NAMES } from '../translate/prompt'
import { estimate, targetOf, translateText } from '../translate/run'
import { tabs, useSession, useTranslation } from './tabs'
import { allowService } from './translation'
import { DialogBox, Row, Segmented, Switch } from './ui'
import { GAP, msg } from '../platform/i18n'

const Text = ({ label, value, onChange, secret, placeholder, hint }: { label: string; value: string; onChange(v: string): void; secret?: boolean; placeholder?: string; hint?: string }) => (
  <Row label={label} hint={hint}>
    <input className="wide-input" type={secret ? 'password' : 'text'} aria-label={label} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
  </Row>
)

type Test = { state: 'idle' | 'running' } | { state: 'ok' | 'bad'; text: string }

export function TranslateDialog({ onClose }: { onClose(): void }) {
  const { doc, text } = useSession()
  const tr = useTranslation()
  const [config, setConfig] = useState<TranslateConfig>(DEFAULT_CONFIG)
  const [ready, setReady] = useState(false)
  const [test, setTest] = useState<Test>({ state: 'idle' })
  const dirty = useRef(false)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    void loadConfig().then((c) => {
      setConfig(c)
      setReady(true)
    })
    return () => abort.current?.abort()
  }, [])
  // 改完就存，关掉对话框也不会丢。
  useEffect(() => {
    if (!ready || !dirty.current) return
    const id = setTimeout(() => void saveConfig(config), 250)
    return () => {
      clearTimeout(id)
      void saveConfig(config)
    }
  }, [config, ready])

  const set = (patch: Partial<TranslateConfig>) => {
    dirty.current = true
    setTest({ state: 'idle' })
    setConfig((c) => ({ ...c, ...patch }))
  }
  const llm = (patch: Partial<TranslateConfig['llm']>) => set({ llm: { ...config.llm, ...patch } })

  const [builtin, setBuiltin] = useState<BuiltinStatus | null>(null)
  const [download, setDownload] = useState<number | null>(downloadProgress())
  useEffect(() => onDownload(() => setDownload(downloadProgress())), [])

  const real = effective(config)
  const parsed = useMemo(() => (doc ? parseDocument(text) : null), [doc, text])
  const target = parsed ? targetOf(config, parsed) : 'zh'
  const size = useMemo(() => (parsed && ready ? estimate(parsed, real, target) : null), [parsed, target, real.service, ready])
  const lack = missing(real)
  /** 选了谷歌云或有道但没填密钥，先用 Chrome 自带的 */
  const standIn = real.service !== config.service
  useEffect(() => {
    let live = true
    if (real.service === 'chrome') void builtinStatus(target).then((s) => live && setBuiltin(s))
    return () => void (live = false)
  }, [real.service, target, download, test])
  const note = SERVICE_NOTES[config.service]
  const terms = parseGlossary(config.glossary).length

  /** 正文要发给谁；null 表示不离开这台电脑 */
  const to = lack ? null : receiverOf(config)
  const [consent, setConsented] = useState<'unknown' | 'needed' | 'given'>('unknown')
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    let live = true
    setAsking(false)
    setConsented('unknown')
    void needsConsent(config).then((needed) => live && setConsented(needed ? 'needed' : 'given'))
    return () => void (live = false)
  }, [to?.origin])

  const run = async (agree = false) => {
    if (to && consent !== 'given' && !agree) return setAsking(true)
    // 先申请权限：必须紧跟着点击，中间不能等待别的事情。
    const allowed = allowService(config)
    dirty.current = true
    if (to && agree) await setConsent(to, true)
    await saveConfig(config)
    if (!(await allowed)) return setTest({ state: 'bad', text: msg`没有得到访问许可，${BROWSER.name} 不会放行对翻译服务的请求。` })
    if (tr.edited && !confirm(msg('重新翻译会覆盖你对译文的修改，确定继续吗？'))) return
    onClose()
    void tabs.active!.translation.start(config)
  }
  const tryOut = async () => {
    const allowed = allowService(config)
    setTest({ state: 'running' })
    await saveConfig(config)
    if (!(await allowed)) return setTest({ state: 'bad', text: msg('没有得到访问许可。') })
    abort.current?.abort()
    abort.current = new AbortController()
    try {
      const t = performance.now()
      const out = await translateText('The connection works.', real, 'zh', abort.current.signal)
      setTest({ state: 'ok', text: msg`连接正常，${((performance.now() - t) / 1000).toFixed(1)} 秒。试译：${out}` })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setTest({ state: 'bad', text: (e as Error).message })
    }
  }

  const price = () => {
    if (!size) return null
    const n = size.sent.toLocaleString()
    if (real.service === 'chrome') return msg('在本机翻译，不收费。')
    if (config.service === 'google') return msg`约发送 ${n} 个字符。超出免费额度后约 ${money((size.sent / 1e6) * 20)} 美元。`
    if (config.service === 'youdao') return msg`约发送 ${n} 个字符，约 ${money((size.sent / 1e6) * 48)} 元。`
    return msg`原文约 ${n} 个字符，加上说明和上下文分批发送，按服务商的 token 价格计费。`
  }

  return (
    <DialogBox
      title={msg('翻译')}
      wide
      onClose={onClose}
      actions={
        asking && to ? (
          <div className="consent" role="alertdialog" aria-label={msg('发送前确认')}>
            <p><strong>{msg('发送前确认')}</strong></p>
            <p>{consentText(to)}{GAP}{msg('对方如何处理由它的隐私政策决定，Quokkadown 的开发者收不到这些内容。同意后，以后发给它不再询问。')}</p>
            <div className="consent-actions">
              <button type="button" onClick={() => setAsking(false)}>{msg('取消')}</button>
              <button type="button" className="primary" autoFocus onClick={() => void run(true)}>{msg('同意并翻译')}</button>
            </div>
          </div>
        ) : <>
          <button type="button" disabled={!!lack || test.state === 'running'} onClick={() => void tryOut()}>{test.state === 'running' ? msg('测试中…') : msg('测试连接')}</button>
          {doc && <button type="button" className="primary" disabled={!!lack || tr.running || !size?.segments} onClick={() => void run()}>{tr.running ? msg('正在翻译') : msg`译成${target === 'zh' ? msg('中文') : msg('英文')}`}</button>}
        </>
      }
    >
      <div className="settings translate" aria-busy={!ready}>
        <section>
          <Row label={msg('翻译服务')}>
            <Segmented label={msg('翻译服务')} value={config.service} options={Object.entries(SERVICE_NAMES) as [ServiceId, string][]} onChange={(service) => set({ service })} />
          </Row>
          {config.service === 'google' && <Text label={msg('API 密钥')} secret value={config.google.key} onChange={(key) => set({ google: { key } })} />}
          {config.service === 'youdao' && (
            <>
              <Text label={msg('应用 ID')} value={config.youdao.appKey} onChange={(appKey) => set({ youdao: { ...config.youdao, appKey } })} />
              <Text label={msg('应用密钥')} secret value={config.youdao.secret} onChange={(secret) => set({ youdao: { ...config.youdao, secret } })} />
              <Text label={msg('术语表 ID')} hint={msg('可选，在有道控制台创建')} value={config.youdao.vocabId} onChange={(vocabId) => set({ youdao: { ...config.youdao, vocabId } })} />
            </>
          )}
          {config.service === 'llm' && (
            <>
              <Row label={msg('常用服务')} hint={msg('填好地址和推荐参数，模型名称可以再改')}>
                <select aria-label={msg('常用服务')} value={LLM_PRESETS.find((p) => p.baseUrl === config.llm.baseUrl)?.id ?? ''} onChange={(e) => {
                  const p = LLM_PRESETS.find((x) => x.id === e.target.value)
                  // 换了服务商就清空密钥，免得把一家的密钥发给另一家。
                  if (p) llm({ baseUrl: p.baseUrl, model: p.model, extra: p.extra, temperature: p.temperature, key: '' })
                }}>
                  <option value="">{msg('自定义')}</option>
                  {LLM_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Row>
              <Text label={msg('接口地址')} value={config.llm.baseUrl} placeholder="https://api.example.com/v1" onChange={(baseUrl) => llm({ baseUrl })} />
              <Text label={msg('API 密钥')} secret value={config.llm.key} placeholder={msg('本机模型可以留空')} onChange={(key) => llm({ key })} />
              <Text label={msg('模型')} value={config.llm.model} onChange={(model) => llm({ model })} />
              <details>
                <summary>{msg('更多参数')}</summary>
                <Text label={msg('温度')} hint={msg('留空使用服务的默认值')} value={config.llm.temperature} onChange={(temperature) => llm({ temperature })} />
                <Text label={msg('附加参数')} hint={msg('JSON 对象，合并到请求里')} value={config.llm.extra} placeholder='{"thinking":{"type":"disabled"}}' onChange={(extra) => llm({ extra })} />
                <Row label={msg('同时发送的请求数')}><input type="number" aria-label={msg('同时发送的请求数')} min={1} max={8} value={config.llm.concurrency} onChange={(e) => llm({ concurrency: Math.min(8, Math.max(1, +e.target.value || 1)) })} /></Row>
                <Row label={msg('要求返回 JSON')} hint={msg('服务不支持时会自动关闭')}><Switch label={msg('要求返回 JSON')} checked={config.llm.json} onChange={(json) => llm({ json })} /></Row>
              </details>
            </>
          )}
          <p className="hint">{note.key}{GAP}{note.price}{GAP}{note.limit}{note.link && <> <a className="link" href={note.link} target="_blank" rel="noreferrer">{msg('官方价格')}</a></>}</p>
          {config.service !== 'chrome' && <Row label={msg('关闭浏览器后忘掉密钥')} hint={msg`密钥加密后只存在这台电脑的 ${BROWSER.name} 里`}><Switch label={msg('关闭浏览器后忘掉密钥')} checked={config.sessionOnly} onChange={(sessionOnly) => set({ sessionOnly })} /></Row>}
          {lack && ready && <p className="hint">{msg`${lack}。`}</p>}
          {standIn && ready && <p className="test-result">{msg`还没有填写密钥，现在用 ${BROWSER.name} 自带的免费翻译。填好后自动换成${SERVICE_NAMES[config.service]}。`}</p>}
          {real.service === 'chrome' && builtin && <p className={`hint ${builtin === 'missing' || builtin === 'unavailable' ? 'bad' : ''}`} role="status">{download === null ? BUILTIN_TEXT[builtin] : msg`正在下载语言包 ${Math.round(download * 100)}%`}</p>}
          {(test.state === 'ok' || test.state === 'bad') && <p className={`test-result ${test.state}`} role="status">{test.text}</p>}
        </section>
        <section>
          <Row label={msg('译成')}><Segmented label={msg('译成')} value={config.target} options={[['auto', msg('自动')], ['zh', msg('中文')], ['en', msg('英文')]]} onChange={(t) => set({ target: t })} /></Row>
          {config.service === 'llm' && (
            <>
              <Row label={msg('文体')}>
                <select aria-label={msg('文体')} value={config.style} onChange={(e) => set({ style: e.target.value as DocStyle })}>
                  {Object.entries(STYLE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Row>
              <Row label={msg('先通读全文')} hint={msg('多发一次请求，统一全文的术语和语气')}><Switch label={msg('先通读全文')} checked={config.survey} onChange={(survey) => set({ survey })} /></Row>
              <label className="glossary">
                <span>{msg('术语表')}{terms > 0 && msg`（${terms} 条）`}</span>
                <textarea aria-label={msg('术语表')} rows={4} value={config.glossary} placeholder={msg('每行一条，两个方向都能用\n令牌桶 = token bucket')} onChange={(e) => set({ glossary: e.target.value })} />
              </label>
            </>
          )}
        </section>
        {doc && size && (
          <section>
            <p>{size.segments ? msg`${size.segments} 段需要翻译，${price()}` : msg`没有需要译成${target === 'zh' ? msg('中文') : msg('英文')}的内容。`}</p>
            <p className="hint">{real.service === 'chrome' ? msg('正文只在这台电脑上处理，不会发送出去。') : msg`开始后，正文会发送给${real.service === 'llm' ? msg('你填写的接口') : SERVICE_NAMES[real.service]}。`}{GAP}{msg('公式、代码和网址会原样保留，原文件不会改动。')}</p>
            {to && consent === 'given' && <p className="hint">{msg`你已同意把正文发送给 ${to.name}。`}{GAP}<button type="button" className="link" onClick={() => void setConsent(to, false).then(() => setConsented('needed'))}>{msg('撤回同意')}</button></p>}
          </section>
        )}
      </div>
    </DialogBox>
  )
}

const BUILTIN_TEXT: Record<BuiltinStatus, string> = {
  missing: msg`这个浏览器没有自带翻译，需要桌面版 ${BROWSER.name} ${BROWSER.translator} 或更新的版本。`,
  unavailable: msg`${BROWSER.name} 报告这台电脑用不了自带的翻译，可能是硬件、磁盘空间或管理员的限制。请填写谷歌云或有道的密钥，或者用大模型接口。`,
  downloadable: msg('第一次翻译时会下载中英语言包，之后不用再下载。'),
  downloading: msg('语言包正在下载。'),
  available: msg('语言包已经就绪，断网也能翻译。'),
}

const money = (v: number) => (v < 0.01 ? msg('不到 0.01') : v.toFixed(2))
