import { useEffect, useMemo, useRef, useState } from 'react'
import { parseDocument } from '../core/parse'
import { builtinStatus, downloadProgress, onDownload, type BuiltinStatus } from '../translate/builtin'
import { DEFAULT_CONFIG, effective, LLM_PRESETS, loadConfig, missing, parseGlossary, saveConfig, SERVICE_NAMES, SERVICE_NOTES, type DocStyle, type ServiceId, type TranslateConfig } from '../translate/config'
import { STYLE_NAMES } from '../translate/prompt'
import { estimate, targetOf, translateText } from '../translate/run'
import { tabs, useSession, useTranslation } from './tabs'
import { allowService } from './translation'
import { DialogBox, Row, Segmented, Switch } from './ui'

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

  const run = async () => {
    // 先申请权限：必须紧跟着点击，中间不能等待别的事情。
    const allowed = allowService(config)
    dirty.current = true
    await saveConfig(config)
    if (!(await allowed)) return setTest({ state: 'bad', text: '没有得到访问许可，Chrome 不会放行对翻译服务的请求。' })
    if (tr.edited && !confirm('重新翻译会覆盖你对译文的修改，确定继续吗？')) return
    onClose()
    void tabs.active!.translation.start(config)
  }
  const tryOut = async () => {
    const allowed = allowService(config)
    setTest({ state: 'running' })
    await saveConfig(config)
    if (!(await allowed)) return setTest({ state: 'bad', text: '没有得到访问许可。' })
    abort.current?.abort()
    abort.current = new AbortController()
    try {
      const t = performance.now()
      const out = await translateText('The connection works.', real, 'zh', abort.current.signal)
      setTest({ state: 'ok', text: `连接正常，${((performance.now() - t) / 1000).toFixed(1)} 秒。试译：${out}` })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setTest({ state: 'bad', text: (e as Error).message })
    }
  }

  const price = () => {
    if (!size) return null
    const n = size.sent.toLocaleString()
    if (real.service === 'chrome') return '在本机翻译，不收费。'
    if (config.service === 'google') return `约发送 ${n} 个字符。超出免费额度后约 ${money((size.sent / 1e6) * 20)} 美元。`
    if (config.service === 'youdao') return `约发送 ${n} 个字符，约 ${money((size.sent / 1e6) * 48)} 元。`
    return `原文约 ${n} 个字符，加上说明和上下文分批发送，按服务商的 token 价格计费。`
  }

  return (
    <DialogBox
      title="翻译"
      wide
      onClose={onClose}
      actions={
        <>
          <button type="button" disabled={!!lack || test.state === 'running'} onClick={() => void tryOut()}>{test.state === 'running' ? '测试中…' : '测试连接'}</button>
          {doc && <button type="button" className="primary" disabled={!!lack || tr.running || !size?.segments} onClick={() => void run()}>{tr.running ? '正在翻译' : `译成${target === 'zh' ? '中文' : '英文'}`}</button>}
        </>
      }
    >
      <div className="settings translate">
        <section>
          <Row label="翻译服务">
            <Segmented label="翻译服务" value={config.service} options={Object.entries(SERVICE_NAMES) as [ServiceId, string][]} onChange={(service) => set({ service })} />
          </Row>
          {config.service === 'google' && <Text label="API 密钥" secret value={config.google.key} onChange={(key) => set({ google: { key } })} />}
          {config.service === 'youdao' && (
            <>
              <Text label="应用 ID" value={config.youdao.appKey} onChange={(appKey) => set({ youdao: { ...config.youdao, appKey } })} />
              <Text label="应用密钥" secret value={config.youdao.secret} onChange={(secret) => set({ youdao: { ...config.youdao, secret } })} />
              <Text label="术语表 ID" hint="可选，在有道控制台创建" value={config.youdao.vocabId} onChange={(vocabId) => set({ youdao: { ...config.youdao, vocabId } })} />
            </>
          )}
          {config.service === 'llm' && (
            <>
              <Row label="常用服务" hint="填好地址和推荐参数，模型名称可以再改">
                <select aria-label="常用服务" value={LLM_PRESETS.find((p) => p.baseUrl === config.llm.baseUrl)?.id ?? ''} onChange={(e) => {
                  const p = LLM_PRESETS.find((x) => x.id === e.target.value)
                  // 换了服务商就清空密钥，免得把一家的密钥发给另一家。
                  if (p) llm({ baseUrl: p.baseUrl, model: p.model, extra: p.extra, temperature: p.temperature, key: '' })
                }}>
                  <option value="">自定义</option>
                  {LLM_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Row>
              <Text label="接口地址" value={config.llm.baseUrl} placeholder="https://api.example.com/v1" onChange={(baseUrl) => llm({ baseUrl })} />
              <Text label="API 密钥" secret value={config.llm.key} placeholder="本机模型可以留空" onChange={(key) => llm({ key })} />
              <Text label="模型" value={config.llm.model} onChange={(model) => llm({ model })} />
              <details>
                <summary>更多参数</summary>
                <Text label="温度" hint="留空使用服务的默认值" value={config.llm.temperature} onChange={(temperature) => llm({ temperature })} />
                <Text label="附加参数" hint="JSON 对象，合并到请求里" value={config.llm.extra} placeholder='{"thinking":{"type":"disabled"}}' onChange={(extra) => llm({ extra })} />
                <Row label="同时发送的请求数"><input type="number" aria-label="同时发送的请求数" min={1} max={8} value={config.llm.concurrency} onChange={(e) => llm({ concurrency: Math.min(8, Math.max(1, +e.target.value || 1)) })} /></Row>
                <Row label="要求返回 JSON" hint="服务不支持时会自动关闭"><Switch label="要求返回 JSON" checked={config.llm.json} onChange={(json) => llm({ json })} /></Row>
              </details>
            </>
          )}
          <p className="hint">{note.key}{note.price}{note.limit}{note.link && <> <a className="link" href={note.link} target="_blank" rel="noreferrer">官方价格</a></>}</p>
          {config.service !== 'chrome' && <Row label="关闭浏览器后忘掉密钥" hint="密钥只存在这台电脑的 Chrome 里，没有额外加密"><Switch label="关闭浏览器后忘掉密钥" checked={config.sessionOnly} onChange={(sessionOnly) => set({ sessionOnly })} /></Row>}
          {lack && ready && <p className="hint">{lack}。</p>}
          {standIn && ready && <p className="test-result">还没有填写密钥，现在用 Chrome 自带的免费翻译。填好后自动换成{SERVICE_NAMES[config.service]}。</p>}
          {real.service === 'chrome' && builtin && <p className={`hint ${builtin === 'missing' || builtin === 'unavailable' ? 'bad' : ''}`} role="status">{download === null ? BUILTIN_TEXT[builtin] : `正在下载语言包 ${Math.round(download * 100)}%`}</p>}
          {(test.state === 'ok' || test.state === 'bad') && <p className={`test-result ${test.state}`} role="status">{test.text}</p>}
        </section>
        <section>
          <Row label="译成"><Segmented label="译成" value={config.target} options={[['auto', '自动'], ['zh', '中文'], ['en', '英文']]} onChange={(t) => set({ target: t })} /></Row>
          {config.service === 'llm' && (
            <>
              <Row label="文体">
                <select aria-label="文体" value={config.style} onChange={(e) => set({ style: e.target.value as DocStyle })}>
                  {Object.entries(STYLE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Row>
              <Row label="先通读全文" hint="多发一次请求，统一全文的术语和语气"><Switch label="先通读全文" checked={config.survey} onChange={(survey) => set({ survey })} /></Row>
              <label className="glossary">
                <span>术语表{terms > 0 && `（${terms} 条）`}</span>
                <textarea aria-label="术语表" rows={4} value={config.glossary} placeholder={'每行一条，两个方向都能用\n令牌桶 = token bucket'} onChange={(e) => set({ glossary: e.target.value })} />
              </label>
            </>
          )}
        </section>
        {doc && size && (
          <section>
            <p>{size.segments ? <>{size.segments} 段需要翻译，{price()}</> : `没有需要译成${target === 'zh' ? '中文' : '英文'}的内容。`}</p>
            <p className="hint">{real.service === 'chrome' ? '正文只在这台电脑上处理，不会发送出去。' : `开始后，正文会发送给${real.service === 'llm' ? '你填写的接口' : SERVICE_NAMES[real.service]}。`}公式、代码和网址会原样保留，原文件不会改动。</p>
          </section>
        )}
      </div>
    </DialogBox>
  )
}

const BUILTIN_TEXT: Record<BuiltinStatus, string> = {
  missing: '这个浏览器没有自带翻译，需要桌面版 Chrome 138 或更新的版本。',
  unavailable: 'Chrome 报告这台电脑用不了自带的翻译，可能是硬件、磁盘空间或管理员的限制。请填写谷歌云或有道的密钥，或者用大模型接口。',
  downloadable: '第一次翻译时会下载中英语言包，之后不用再下载。',
  downloading: '语言包正在下载。',
  available: '语言包已经就绪，断网也能翻译。',
}

const money = (v: number) => (v < 0.01 ? '不到 0.01' : v.toFixed(2))
