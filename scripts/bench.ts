/** 长文档性能：全量解析、编辑后的增量解析、生成 HTML、导出 PDF。用法：npm run bench */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { DocumentParser } from '../src/core/parse'
import { renderNode } from '../src/core/render-html'
import { typeset } from '../src/pdf/typeset'
import { NodeEngine, diskImages } from '../tests/helpers/node-engine'

globalThis.DOMParser = new JSDOM('').window.DOMParser
const dir = resolve(import.meta.dirname, '../samples')
const body = readFileSync(`${dir}/06-长篇技术文档.md`, 'utf8').replace(/^---[\s\S]*?---\n/, '')
const engine = new NodeEngine()
const ms = (t: number) => `${(performance.now() - t).toFixed(0)} ms`
for (const copies of [1, 10, 40]) {
  const text = Array.from({ length: copies }, (_, i) => body.replaceAll('[^rum]', `[^rum${i}]`).replaceAll('[^co]', `[^co${i}]`).replace('# 日志', `# 第 ${i + 1} 部 日志`)).join('\n')
  const parser = new DocumentParser()
  let t = performance.now()
  let doc = parser.parse(text)
  const full = ms(t)
  t = performance.now()
  for (const b of doc.blocks) renderNode(b.node, { definitions: doc.definitions, footnotes: new Map(), macros: new Map() })
  const html = ms(t)
  const at = Math.floor(text.length / 2)
  t = performance.now()
  doc = parser.parse(text.slice(0, at) + '改' + text.slice(at))
  const edit = ms(t)
  t = performance.now()
  const pdf = await typeset(engine, { doc, fileName: 'x.md', options: { toc: true }, loadImage: diskImages(dir) })
  console.log(`${text.length.toLocaleString()} 字符：全量解析 ${full}，全部渲染 ${html}，改一个字后重新解析 ${edit}，导出 ${pdf.pages} 页 PDF ${ms(t)}（${(pdf.pdf.length / 1048576).toFixed(1)} MB）`)
}
