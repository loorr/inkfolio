/** 把 samples/ 里的文档导出为 PDF，走的是扩展里同一套代码。用法：npm run samples [-- 文件名片段] */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { NodeEngine, diskImages } from '../tests/helpers/node-engine'
import { parseDocument } from '../src/core/parse'
import { typeset } from '../src/pdf/typeset'

globalThis.DOMParser = new JSDOM('').window.DOMParser
const dir = resolve(import.meta.dirname, '../samples')
const out = join(dir, 'pdf')
mkdirSync(out, { recursive: true })
const engine = new NodeEngine()
const want = process.argv[2] ?? ''
for (const name of readdirSync(dir).filter((f) => f.endsWith('.md') && f.includes(want)).sort()) {
  const t = performance.now()
  const doc = parseDocument(readFileSync(join(dir, name), 'utf8'))
  try {
    const r = await typeset(engine, { doc, fileName: name, options: { toc: /长篇/.test(name) }, loadImage: diskImages(dir) })
    writeFileSync(join(out, name.replace(/\.md$/, '.pdf')), r.pdf)
    console.log(`${name}  ${r.lang}  ${r.pages} 页  ${(r.pdf.length / 1024).toFixed(0)} KB  ${(performance.now() - t).toFixed(0)} ms`)
    for (const i of r.issues) console.log(`   · ${i.kind}: ${i.message}`)
  } catch (e) {
    console.log(name, '失败', (e as Error).message, (e as Error).stack?.split("\n").slice(1,4).join("\n"), JSON.stringify((e as { diagnostics?: unknown[] }).diagnostics?.slice(0, 3)))
  }
}
