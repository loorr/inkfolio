/**
 * 在 Node 里把「构建产物」跑起来的最小浏览器环境：jsdom + 真实磁盘 + 真实 Worker 线程。
 *
 * 是真的：dist/ 里的全部脚本、WASM 引擎、IndexedDB 语义（fake-indexeddb）、对磁盘文件的读写。
 * 是替身：页面布局（jsdom 不排版，尺寸都是 0）、chrome.* 接口、系统的文件选择框。
 */
import { resolveObjectURL } from 'node:buffer'
import { Worker as Thread } from 'node:worker_threads'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { JSDOM, VirtualConsole } from 'jsdom'
import { createCanvas, DOMMatrix, Path2D, ImageData } from '@napi-rs/canvas'
import 'fake-indexeddb/auto'

export const DIST = resolve(import.meta.dirname, '../../dist')
export const ORIGIN = 'chrome-extension://quokkadowntest'

const realFetch = globalThis.fetch
const RealChannel = globalThis.BroadcastChannel
/** 上一个页面留下的频道；测试中途失败没关页面时，也不连累后面的 */
const openChannels = []
const NodeEvent = globalThis.Event
const NodeEventTarget = globalThis.EventTarget
/** 测试可以接管对外请求；没有接管时一律拒绝，保证不会访问真实网络。 */
export const net = { fetch: null }
export async function fetchShim(input, init) {
  const url = String(input?.url ?? input)
  let path = null
  if (url.startsWith(ORIGIN)) path = join(DIST, decodeURIComponent(new URL(url).pathname))
  else if (url.startsWith('file:')) path = fileURLToPath(url)
  if (path === null) {
    if (/^(blob|data):/.test(url)) return realFetch(input)
    if (net.fetch) return net.fetch(input, init)
    throw new TypeError('Failed to fetch')
  }
  if (!existsSync(path)) throw new TypeError('Failed to fetch')
  const type = path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
  return new Response(readFileSync(path), { status: 200, headers: { 'content-type': type } })
}

/** 用独立线程执行构建出来的 Worker 脚本。 */
class WorkerShim extends NodeEventTarget {
  constructor(url) {
    super()
    let href = String(url)
    if (href.startsWith(ORIGIN)) href = pathToFileURL(join(DIST, decodeURIComponent(new URL(href).pathname))).href
    this.queue = []
    WorkerShim.all.add(this)
    // 测试里脚本来自 file://，与页面不同源，pdf.js 会改用一层 blob 包装；这里把它拆开。
    if (href.startsWith('blob:')) void resolveObjectURL(href).text().then((t) => this.start(/import\(["'](.+?)["']\)/.exec(t)[1]))
    else this.start(href)
  }
  start(href) {
    this.thread = new Thread(new URL('./worker-boot.mjs', import.meta.url), { workerData: { href, origin: ORIGIN, dist: DIST } })
    this.thread.on('message', (data) => this.emit('message', { data }))
    this.thread.on('error', (error) => this.emit('error', { message: error.message, error }))
    this.queue.forEach(([d, t]) => this.thread.postMessage(d, t))
  }
  static all = new Set()
  emit(type, init) {
    const e = Object.assign(new NodeEvent(type), init)
    this['on' + type]?.(e)
    this.dispatchEvent(e)
  }
  postMessage(data, transfer) {
    const list = Array.isArray(transfer) ? transfer : transfer?.transfer
    if (this.thread) this.thread.postMessage(data, list)
    else this.queue.push([data, list])
  }
  terminate() {
    WorkerShim.all.delete(this)
    void this.thread?.terminate()
  }
}

export class DiskFile {
  kind = 'file'
  permission = 'granted'
  constructor(path) {
    this.path = path
    this.name = basename(path)
  }
  async getFile() {
    if (!existsSync(this.path)) throw new DOMException('gone', 'NotFoundError')
    return new File([readFileSync(this.path)], this.name, { lastModified: statSync(this.path).mtimeMs })
  }
  async queryPermission() { return this.permission }
  async requestPermission() { return (this.permission = this.answer ?? 'granted') }
  async isSameEntry(o) { return o.path === this.path }
  async createWritable() {
    const parts = []
    return {
      write: async (d) => void parts.push(Buffer.from(d instanceof Blob ? await d.arrayBuffer() : d)),
      close: async () => writeFileSync(this.path, Buffer.concat(parts)),
      abort: async () => {},
    }
  }
}
export class DiskFolder {
  kind = 'directory'
  constructor(path) {
    this.path = path
    this.name = basename(path)
  }
  permission = 'granted'
  async queryPermission() { return this.permission }
  async requestPermission() { return (this.permission = this.answer ?? 'granted') }
  async isSameEntry(o) { return o.path === this.path }
  async *values() {
    for (const e of readdirSync(this.path, { withFileTypes: true })) yield e.isDirectory() ? new DiskFolder(join(this.path, e.name)) : new DiskFile(join(this.path, e.name))
  }
  async getDirectoryHandle(n) {
    const p = join(this.path, n)
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new DOMException('no', 'NotFoundError')
    return new DiskFolder(p)
  }
  async getFileHandle(n, o) {
    const p = join(this.path, n)
    if (o?.create && !existsSync(p)) writeFileSync(p, '')
    if (!existsSync(p)) throw new DOMException('no', 'NotFoundError')
    return new DiskFile(p)
  }
  async resolve(h) {
    const r = relative(this.path, h.path)
    return r.startsWith('..') ? null : r.split(sep)
  }
}

/** 真实浏览器能把文件句柄原样存进 IndexedDB；替身是普通对象，复制时要重新包装。 */
export const reopened = { permission: 'granted' }
const rawClone = globalThis.structuredClone
globalThis.structuredClone = (value, options) => {
  const found = []
  const strip = (v) => {
    if (v instanceof DiskFile || v instanceof DiskFolder) return { $handle: found.push(v) - 1 }
    if (Array.isArray(v)) return v.map(strip)
    if (v && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]))
    return v
  }
  const revive = (v) => {
    if (Array.isArray(v)) return v.map(revive)
    if (!v || typeof v !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(v))) return v
    if ('$handle' in v) {
      const h = found[v.$handle]
      return Object.assign(new h.constructor(h.path), { permission: reopened.permission })
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]))
  }
  return found.length || value instanceof DiskFile || value instanceof DiskFolder || (value && typeof value === 'object') ? revive(rawClone(strip(value), options)) : rawClone(value, options)
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(test, what, ms = 4000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await test()
    if (v) return v
    if (Date.now() > end) throw new Error('等不到：' + what)
    await sleep(15)
  }
}

const KEEP = new Set(['window', 'self', 'undefined', 'NaN', 'Infinity', 'globalThis', 'fetch', 'Response', 'Request', 'Headers', 'Blob', 'File', 'TextEncoder', 'TextDecoder', 'performance', 'atob', 'btoa', 'crypto', 'queueMicrotask', 'structuredClone', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'indexedDB', 'WebAssembly', 'console', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal', 'DOMException'])
process.setMaxListeners(50)
// pdf.js 会探测 Node 并改走另一套代码；这里要测的是浏览器里的那一套。
globalThis.process = Object.create(process, { [Symbol.toStringTag]: { value: 'browser' } })
let storage = {}
const sessionData = {}

const copies = mkdtempSync(join(tmpdir(), 'quokkadown-dist-'))
let count = 0
function freshCopy() {
  const to = join(copies, String(++count))
  mkdirSync(join(to, 'assets'), { recursive: true })
  writeFileSync(join(to, 'package.json'), '{"type":"module"}')
  symlinkSync(join(DIST, 'fonts'), join(to, 'fonts'))
  for (const f of readdirSync(join(DIST, 'assets')))
    if (/\.m?js$/.test(f)) copyFileSync(join(DIST, 'assets', f), join(to, 'assets', f))
    else symlinkSync(join(DIST, 'assets', f), join(to, 'assets', f))
  return to
}

/** 打开一个扩展页面，执行构建出来的入口脚本。 */
export async function openPage(path, { chromeStorage, fileAccess = true, picker, width = 1280, sessionStorage: kept, others = 0, translator, language = 'zh-CN' } = {}) {
  if (chromeStorage) storage = chromeStorage
  const html = readFileSync(join(DIST, path.split(/[?#]/)[0]), 'utf8')
  const errors = []
  const vc = new VirtualConsole()
  vc.on('jsdomError', (e) => !/Not implemented|Could not parse CSS/.test(e.message) && errors.push(e.message))
  const dom = new JSDOM(html.replace(/<script[^>]*><\/script>|<link rel="(?:stylesheet|modulepreload)"[^>]*>/g, ''), { url: `${ORIGIN}/${path}`, pretendToBeVisual: true, virtualConsole: vc })
  const { window } = dom

  // jsdom 没有布局，补上 CodeMirror 和预览区要用的测量接口。
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} }
  window.Range.prototype.getClientRects = () => []
  window.Range.prototype.getBoundingClientRect = () => rect
  window.Element.prototype.scrollIntoView = function () { window.lastScrolled = this }
  // 给出固定的视口尺寸，预览才会认为有内容可见。
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 700], ['offsetHeight', 1100]]) Object.defineProperty(window.HTMLElement.prototype, k, { configurable: true, get: () => v })
  window.HTMLElement.prototype.setPointerCapture = () => {}
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  delete window.IntersectionObserver
  window.HTMLCanvasElement.prototype.getContext = function (kind) {
    if (kind !== '2d') return null
    this._c ??= createCanvas(this.width || 1, this.height || 1)
    if (this._c.width !== this.width || this._c.height !== this.height) this._c = createCanvas(this.width, this.height)
    const ctx = this._c.getContext('2d')
    return ctx
  }
  if (!window.HTMLDialogElement.prototype.showModal) window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  window.confirm = () => (window.confirms = (window.confirms ?? 0) + 1, window.answer ?? true)
  window.opened = []
  window.open = (u) => void window.opened.push(u)
  Object.defineProperty(window.document, 'fonts', { value: new Set(), configurable: true })
  window.document.fonts.ready = Promise.resolve()
  window.document.fonts.load = async () => []
  window.document.fonts.check = () => true
  window.innerWidth = width
  Object.assign(window, picker ?? {})
  // jsdom 不让扩展地址改地址栏；这里只记下来。
  window.history.replaceState = (_, __, u) => void (window.address = new URL(u, window.location.href).href)
  // jsdom 把扩展地址当成没有来源的页面，不给 sessionStorage；真实的扩展页面有。
  const bag = { ...kept }
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem: (k) => bag[k] ?? null, setItem: (k, v) => void (bag[k] = String(v)), removeItem: (k) => void delete bag[k] } })
  window.prompt = (text, value) => (window.prompted = text, window.reply === undefined ? value : window.reply)
  if (translator) globalThis.Translator = translator
  else delete globalThis.Translator
  const clip = { text: '', async writeText(t) { this.text = t } }
  Object.defineProperty(window.navigator, 'clipboard', { value: clip, configurable: true })

  const listeners = new Set()
  const chrome = {
    runtime: { id: 'quokkadowntest', getURL: (p) => `${ORIGIN}/${p}`, getManifest: () => JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8')) },
    i18n: { getUILanguage: () => language },
    extension: { isAllowedFileSchemeAccess: async () => (typeof fileAccess === 'function' ? fileAccess() : fileAccess) },
    storage: {
      local: {
        async get(k) { return k == null ? structuredClone(storage) : { [k]: structuredClone(storage[k]) } },
        async set(o) {
          const changes = {}
          for (const [k, v] of Object.entries(o)) changes[k] = { oldValue: storage[k], newValue: structuredClone(v) }
          Object.assign(storage, structuredClone(o))
          listeners.forEach((f) => f(changes, 'local'))
        },
        async remove(k) { delete storage[k] },
      },
      session: { async get(k) { return { [k]: structuredClone(sessionData[k]) } }, async set(o) { Object.assign(sessionData, structuredClone(o)) }, async remove(k) { delete sessionData[k] } },
      onChanged: { addListener: (f) => listeners.add(f) },
    },
    permissions: { granted: new Set(), async contains({ origins }) { return origins.every((o) => this.granted.has(o)) }, async request({ origins }) { origins.forEach((o) => this.granted.add(o)); return true } },
    tabs: { created: [], removed: [], updated: [], async create(o) { this.created.push(o.url) }, async getCurrent() { return { id: 11, windowId: 3 } }, async update(id, o) { this.updated.push([id, o]) }, async remove(id) { this.removed.push(id) } },
    windows: { updated: [], async update(id, o) { this.updated.push([id, o]) } },
  }
  chrome.runtime.getContexts = async () => Array.from({ length: 1 + others }, () => ({ contextType: 'TAB', documentUrl: `${ORIGIN}/app.html` }))
  // 页面之间的广播用 Node 自带的实现；页面关闭时一并关掉，不影响后面的测试。
  for (const c of openChannels.splice(0)) c.close()
  const channels = openChannels
  const Channel = class extends RealChannel {
    constructor(name) {
      super(name)
      channels.push(this)
    }
  }

  for (const key of Object.getOwnPropertyNames(window)) {
    if (KEEP.has(key) || /^\d+$/.test(key)) continue
    try {
      Object.defineProperty(globalThis, key, { configurable: true, get: () => window[key], set: (v) => { window[key] = v } })
    } catch { /* 只读的跳过 */ }
  }
  Object.assign(globalThis, { BroadcastChannel: Channel, chrome, Worker: WorkerShim, DOMMatrix, Path2D, ImageData })
  globalThis.fetch = fetchShim
  for (const f of ['addEventListener', 'removeEventListener', 'dispatchEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) globalThis[f] = window[f].bind(window)
  for (const k of ['window', 'self']) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: window })

  const entry = /<script type="module"[^>]*src="\.?\/?([^"]+)"/.exec(html)[1]
  // 每个页面用一份独立的脚本副本，模块状态互不相干，等同于新开一个标签页。
  const href = pathToFileURL(join(freshCopy(), entry)).href
  const onReject = (e) => errors.push(String(e?.stack ?? e))
  process.on('unhandledRejection', onReject)
  await import(href)

  const $ = (s) => window.document.querySelector(s)
  const $$ = (s) => [...window.document.querySelectorAll(s)]
  return {
    window, chrome, errors, sessionStorage: () => ({ ...bag }), $, $$, clip, storage: () => storage,
    text: (s = 'body') => ($(s)?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    button: (label) => $$('button').find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label || b.textContent.trim().startsWith(label)),
    async click(target) {
      const el = typeof target === 'string' ? ($$('button').find((b) => b.textContent.trim() === target || b.getAttribute('aria-label') === target) ?? $(target)) : target
      if (!el) throw new Error('找不到按钮：' + target)
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
      await sleep(20)
    },
    async key(key, mods = {}, target = window.document.body) {
      const code = mods.code ?? (/^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key)
      const e = new window.KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...mods })
      target.dispatchEvent(e)
      await sleep(20)
      return e
    },
    /** 往输入框里填内容，触发 React 的 onChange。 */
    async fill(label, value) {
      const el = $$('input, textarea, select').find((x) => x.getAttribute('aria-label') === label)
      if (!el) throw new Error('找不到输入框：' + label)
      const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement : el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      await sleep(20)
    },
    /** 在编辑器光标处粘贴文字，走的是 CodeMirror 正常的输入流程。 */
    async paste(text) {
      const e = new window.Event('paste', { bubbles: true, cancelable: true })
      e.clipboardData = { getData: (t) => (t === 'text/plain' || t === 'Text' ? text : ''), files: [], types: ['text/plain'] }
      $('.cm-content').dispatchEvent(e)
      await sleep(20)
    },
    async close() {
      process.off('unhandledRejection', onReject)
      for (const w of WorkerShim.all) w.terminate()
      for (const c of channels) c.close()
      window.close()
    },
  }
}
