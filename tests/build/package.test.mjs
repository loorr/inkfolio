/** 对构建产物的静态检查：清单引用齐全、没有远程代码、权限最小。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createContext, runInContext } from 'node:vm'

const dist = resolve(import.meta.dirname, '../../dist')
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'))
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
const files = walk(dist)

test('清单里的文件都在', () => {
  assert.equal(manifest.manifest_version, 3)
  const refs = [manifest.background.service_worker, manifest.options_page, ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap((c) => c.js), ...manifest.web_accessible_resources.flatMap((w) => w.resources)]
  for (const r of refs) assert.ok(existsSync(join(dist, r)), r)
})
test('权限最小', () => {
  assert.deepEqual(manifest.permissions, ['storage'])
  assert.deepEqual(manifest.host_permissions, ['file:///*'])
})
test('页面里没有内联脚本，也不引用远程资源', () => {
  for (const f of files.filter((f) => f.endsWith('.html'))) {
    const html = readFileSync(f, 'utf8')
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i)
    assert.doesNotMatch(html, /(?:src|href)="https?:/i)
  }
  for (const f of files.filter((f) => f.endsWith('.css'))) assert.doesNotMatch(readFileSync(f, 'utf8'), /url\(["']?https?:|@import/i, f)
})
test('脚本不加载远程代码，不使用 eval', () => {
  for (const f of files.filter((f) => /\.m?js$/.test(f))) {
    const code = readFileSync(f, 'utf8')
    assert.doesNotMatch(code, /import\(\s*["'`]https?:/, f)
    assert.doesNotMatch(code, /importScripts\(\s*["'`]https?:/, f)
    assert.doesNotMatch(code, /(?<![\w.$])eval\s*\(/, f)
  }
})
test('CSS 引用的字体都随包提供', () => {
  for (const f of files.filter((f) => f.endsWith('.css')))
    for (const m of readFileSync(f, 'utf8').matchAll(/url\(([^)]+)\)/g)) {
      const u = m[1].replace(/["']/g, '')
      if (u.startsWith('data:')) continue
      assert.ok(existsSync(join(f, '..', u)) || existsSync(join(dist, u)), `${f} → ${u}`)
    }
})

/** 在模拟的页面里执行真正的 content script。 */
async function runRedirect({ url, type = 'text/plain', prefs, frame = false, reachable = true, merged = false }) {
  const calls = []
  const asked = []
  const style = { visibility: '', removeProperty() { this.visibility = '' } }
  const ctx = {
    location: { href: url, replace: (u) => calls.push(u) },
    document: { contentType: type, documentElement: { style } },
    chrome: { runtime: { getURL: (p) => 'chrome-extension://id/' + p, sendMessage: async (m) => (m.type === 'merge' ? (asked.push(m.url), merged) : void calls.push(['后台', m.url])) }, storage: { local: { get: async () => ({ prefs }) } } },
    encodeURIComponent,
    fetch: async () => (reachable ? { ok: true } : Promise.reject(new TypeError('blocked'))),
  }
  ctx.window = ctx
  ctx.top = frame ? {} : ctx
  runInContext(readFileSync(join(dist, 'redirect.js'), 'utf8'), createContext(ctx))
  await new Promise((r) => setTimeout(r, 5))
  return { calls, hidden: style.visibility === 'hidden', asked, scheme: style.colorScheme }
}
test('content script：中文路径、锚点、关闭开关、目录', async () => {
  const url = 'file:///Users/j/%E6%A1%8C%E9%9D%A2/a%20b.md'
  assert.deepEqual((await runRedirect({ url: url + '#x' })).calls, [`chrome-extension://id/app.html?file=${encodeURIComponent(url)}#x`])
  assert.equal(new URL((await runRedirect({ url })).calls[0]).searchParams.get('file'), url)
  assert.deepEqual(await runRedirect({ url, prefs: { autoOpen: false } }), { calls: [], hidden: false, asked: [], scheme: undefined })
  assert.deepEqual((await runRedirect({ url, type: 'text/html' })).calls, [])
  assert.deepEqual((await runRedirect({ url, frame: true })).calls, [])
  assert.equal((await runRedirect({ url, type: 'text/markdown' })).calls.length, 1)
  assert.deepEqual((await runRedirect({ url, reachable: false })).calls, [['后台', `chrome-extension://id/app.html?file=${encodeURIComponent(url)}`]])
})
test('content script：合并标签时先问后台脚本，已经交出去就不再载入阅读页', async () => {
  const url = 'file:///a.md'
  const moved = await runRedirect({ url: url + '#x', merged: true, prefs: { theme: 'dark' } })
  assert.deepEqual(moved, { calls: [], hidden: true, asked: [url + '#x'], scheme: 'dark' })
  const alone = await runRedirect({ url })
  assert.deepEqual([alone.calls.length, alone.asked], [1, [url]])
  const off = await runRedirect({ url, prefs: { tabs: false } })
  assert.deepEqual([off.calls.length, off.asked], [1, []])
})
test('阅读页：深浅色在第一帧之前定好', () => {
  const html = readFileSync(join(dist, 'app.html'), 'utf8')
  assert.ok(html.indexOf('theme.js') > 0 && html.indexOf('theme.js') < html.indexOf('type="module"'))
  const run = (saved, dark) => {
    const dataset = {}
    runInContext(readFileSync(join(dist, 'theme.js'), 'utf8'), createContext({ localStorage: { getItem: () => saved }, matchMedia: () => ({ matches: dark }), document: { documentElement: { dataset } } }))
    return dataset.theme
  }
  assert.deepEqual([run(null, true), run('system', false), run('dark', false), run('light', true)], ['dark', 'light', 'dark', 'light'])
})
test('后台脚本：首次安装打开引导，点图标打开主页', () => {
  const opened = []
  const moved = []
  let click, install, message
  const ctx = { chrome: { tabs: { create: async (o) => opened.push(o.url), update: async (id, o) => moved.push([id, o.url]) }, action: { onClicked: { addListener: (f) => (click = f) } }, runtime: { id: 'id', getURL: (p) => 'chrome-extension://id/' + p, onInstalled: { addListener: (f) => (install = f) }, onMessage: { addListener: (f) => (message = f) } } } }
  runInContext(readFileSync(join(dist, 'background.js'), 'utf8'), createContext(ctx))
  install({ reason: 'update' })
  install({ reason: 'install' })
  click()
  assert.deepEqual(opened, ['app.html?view=guide', 'app.html'])
  // 只替本地文件页面跳转，而且只能跳到自己的阅读页。
  const good = 'chrome-extension://id/app.html?file=x'
  message({ type: 'open', url: good }, { id: 'id', tab: { id: 7 }, url: 'https://evil.example/' })
  message({ type: 'open', url: 'https://evil.example/' }, { id: 'id', tab: { id: 7 }, url: 'file:///a.md' })
  message({ type: 'open', url: good }, { id: 'id', tab: { id: 7 }, url: 'file:///a.md' })
  assert.deepEqual(moved, [[7, good]])
})

test('字体压缩存放；包里没有套着的压缩文件，否则 Edge 商店会拒收', () => {
  assert.deepEqual(files.filter((f) => /\.(ttf|otf)$/.test(f)), [])
  const engine = files.filter((f) => f.endsWith('.wasm'))
  assert.equal(engine.length, 1)
  assert.equal(readFileSync(engine[0]).subarray(0, 4).toString('latin1'), '\0asm')
  const packed = ['1f8b', '504b0304', '425a68', '377abcaf', '28b52ffd', 'fd377a58', '52617221']
  for (const f of files) {
    const head = readFileSync(f).subarray(0, 4).toString('hex')
    assert.ok(!packed.some((p) => head.startsWith(p)) && !/\.(gz|zip|br|7z|rar|tar|tgz|xz|zst)$/i.test(f), f)
  }
})
