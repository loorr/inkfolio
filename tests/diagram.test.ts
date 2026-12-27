import { describe, expect, test } from 'vitest'
import { parseDocument } from '../src/core/parse'
import { isWord, sentenceAt } from '../src/core/sentence'
import { renderDiagram } from '../src/diagram/mermaid'
import { typeset } from '../src/pdf/typeset'
import { filterTree, scanFolder } from '../src/platform/tree'
import { joinPath } from '../src/platform/files'
import { collectSegments } from '../src/translate/segment'
import { NodeEngine } from './helpers/node-engine'

const KINDS: Record<string, string> = {
  流程图: 'flowchart TD\n  A[开始] -->|是| B{判断}\n  subgraph 组\n  B --> C[(库)]\n  end\n  style A fill:#f9f',
  时序图: 'sequenceDiagram\n  autonumber\n  甲->>+乙: 你好\n  Note over 乙: 备注\n  乙-->>-甲: 好',
  类图: 'classDiagram\n  Animal <|-- Duck : 继承\n  class Duck{ +swim() }',
  状态图: 'stateDiagram-v2\n  [*] --> 空闲\n  空闲 --> [*]',
  实体关系图: 'erDiagram\n  A ||--o{ B : 有\n  B { int id PK }',
  甘特图: 'gantt\n  dateFormat YYYY-MM-DD\n  section 甲\n  任务 :a, 2026-01-01, 5d',
  饼图: 'pie title 占比\n  "甲" : 4\n  "乙" : 6',
  思维导图: 'mindmap\n  root((中心))\n    分支',
  时间线: 'timeline\n  2024 : 立项',
  用户旅程: 'journey\n  section 早上\n    起床: 3: 我',
  Git图: 'gitGraph\n  commit\n  branch dev\n  commit',
  象限图: 'quadrantChart\n  x-axis 低 --> 高\n  A: [0.3, 0.6]',
  折线柱状图: 'xychart-beta\n  x-axis ["一", "二"]\n  bar [2, 5]\n  line [3, 4]',
  桑基图: 'sankey-beta\nA,B,10',
  框图: 'block-beta\n  columns 2\n  a["甲"] b["乙"]',
  需求图: 'requirementDiagram\n  requirement r1 {\n  id: 1\n  text: fast\n  }',
  架构图: 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[DB] in api',
  看板: 'kanban\n  待办\n    t1[写文档]',
  报文图: 'packet-beta\n0-15: "Port"',
  雷达图: 'radar-beta\n  axis a["甲"], b["乙"], c["丙"]\n  curve x{3,4,5}',
  C4图: 'C4Context\n  Person(u, "用户")\n  System(s, "系统")\n  Rel(u, s, "使用")',
}

describe('Mermaid', () => {
  test.each(Object.entries(KINDS))('%s：画得出来，只用 PDF 引擎认识的写法', async (_, code) => {
    for (const theme of ['light', 'dark'] as const) {
      const r = await renderDiagram(code, theme)
      expect(r).not.toHaveProperty('error')
      if (!('svg' in r)) return
      expect(r.width).toBeGreaterThan(20)
      expect(r.svg).not.toMatch(/foreignObject|<style|<script|var\(--|filter=|url\(["']?http/)
    }
  })
  test('写错时给出行号；空图有说明；相同源码只画一次', async () => {
    expect(await renderDiagram('flowchart LR\n A[ -->', 'light')).toMatchObject({ line: 2 })
    expect(await renderDiagram('不是图表', 'light')).toHaveProperty('error')
    expect(await renderDiagram('  ', 'light')).toHaveProperty('error')
    expect(renderDiagram(KINDS.饼图, 'light')).toBe(renderDiagram(KINDS.饼图, 'light'))
  })
  test('脚本和危险链接不会留下', async () => {
    const r = await renderDiagram('flowchart LR\n  A["<img src=x onerror=alert(1)><script>alert(1)</script>x"] --> B\n  click A href "javascript:alert(1)"\n  click B call alert()', 'light')
    expect('svg' in r ? r.svg : '').toMatch(/<svg/)
    expect('svg' in r ? r.svg : '').not.toMatch(/<script|<img|javascript:|\sonerror=["']/i)
  })
  test('PDF：矢量图形，文字可以提取；画不出来的保留源码并列出', async () => {
    const doc = parseDocument('# T\n\n```mermaid\nflowchart LR\n  A[开始处理] --> B[Finished]\n```\n\n- 列表里\n\n  ```mermaid\n  pie\n    "甲类" : 1\n  ```\n\n```mermaid\nflowchart LR\n A[没闭合 -->\n```\n')
    const r = await typeset(new NodeEngine(), { doc, fileName: 't.md', options: {}, loadImage: async () => null })
    expect(r.issues.map((i) => i.kind)).toEqual(['diagram'])
    expect(r.source.match(/image\("\/img\/diagram-/g)).toHaveLength(2)
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = await getDocument({ data: r.pdf.slice() }).promise
    let text = ''
    for (let i = 1; i <= pdf.numPages; i++) text += (await (await pdf.getPage(i)).getTextContent()).items.map((x) => ('str' in x ? x.str : '')).join('')
    for (const w of ['开始处理', 'Finished', '甲类', '没闭合']) expect(text).toContain(w)
    expect(new TextDecoder('latin1').decode(r.pdf)).not.toMatch(/\/Subtype\s*\/Image/)
  })
  test('英文文档里的图表也有中文字体可用', async () => {
    const doc = parseDocument('# Title\n\nPlain English text here.\n\n```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```\n')
    const r = await typeset(new NodeEngine(), { doc, fileName: 't.md', options: {}, loadImage: async () => null })
    expect(r.lang).toBe('en')
    expect(r.issues).toEqual([])
  })
  test('太大的图提醒字会很小', async () => {
    const code = 'flowchart LR\n' + Array.from({ length: 14 }, (_, i) => `  A${i}[步骤 ${i}] --> A${i + 1}[步骤 ${i + 1}]`).join('\n')
    const r = await typeset(new NodeEngine(), { doc: parseDocument('```mermaid\n' + code + '\n```\n'), fileName: 't.md', options: {}, loadImage: async () => null })
    expect(r.issues[0].message).toMatch(/图表很大/)
  })
  test('翻译时不动图表源码', () => {
    expect(collectSegments(parseDocument('正文。\n\n```mermaid\nflowchart LR\n甲-->乙\n```\n'), 'en').map((s) => s.text)).toEqual(['正文。'])
  })
})

describe('划词', () => {
  test('是不是一个词', () => {
    for (const w of ['token', 'token bucket', "it's", '令牌桶', '背压']) expect(isWord(w), w).toBe(true)
    for (const w of ['', '第一句。第二句', 'This is a whole sentence here', '令牌桶用来限制请求速度', 'a\nb']) expect(isWord(w), w).toBe(false)
  })
  test('找到所在的整句', () => {
    const zh = '第一句话。第二句讲 令牌桶！第三句？'
    expect(sentenceAt(zh, zh.indexOf('令牌桶'))?.text).toBe('第二句讲 令牌桶！')
    const en = 'First one. The second sentence, e.g. this, ends here. Third.'
    const s = sentenceAt(en, en.indexOf('second'))!
    expect(s.text).toMatch(/^The second sentence/)
    expect(en.slice(s.from, s.to)).toBe(s.text)
    expect(sentenceAt('  ', 0)).toBeNull()
    expect(sentenceAt('只有一句', 99)?.text).toBe('只有一句')
  })
})

describe('文件夹', () => {
  type Entry = string | [string, Entry[]]
  const fake = ([name, items]: [string, Entry[]]): FileSystemDirectoryHandle =>
    ({
      kind: 'directory', name,
      async *values() {
        for (const i of items) yield typeof i === 'string' ? { kind: 'file', name: i } : fake(i)
      },
    }) as unknown as FileSystemDirectoryHandle
  test('只留有 Markdown 的部分，自然排序，跳过依赖和隐藏文件夹', async () => {
    const { root, files, truncated } = await scanFolder(fake(['项目', ['b.md', 'a.txt', 'A10.md', 'A2.markdown', '.hidden.md', ['空', ['x.png']], ['node_modules', ['r.md']], ['.git', ['r.md']], ['深', [['更深', ['底.md']]]]]]))
    expect(files).toBe(4)
    expect(truncated).toBe(false)
    expect(root.children.map((c) => c.name)).toEqual(['深', 'A2.markdown', 'A10.md', 'b.md'])
    expect(filterTree(root, '更深 底').children[0].path).toBe('深')
    expect(filterTree(root, 'zzz').children).toEqual([])
  })
  test('数量和层级有上限，不会一直扫下去', async () => {
    const wide = await scanFolder(fake(['大', Array.from({ length: 50 }, (_, i) => `${i}.md`)]), () => false, { files: 10, entries: 1000, depth: 5 })
    expect([wide.files, wide.truncated]).toEqual([10, true])
    let deep: [string, Entry[]] = ['底', ['x.md']]
    for (let i = 0; i < 10; i++) deep = [`${i}`, [deep]]
    expect((await scanFolder(fake(deep), () => false, { files: 10, entries: 1000, depth: 3 })).truncated).toBe(true)
  })
  test('相对路径不能跑到文件夹外面', () => {
    expect(joinPath(['章节'], '../图/a%20b.png')).toEqual(['图', 'a b.png'])
    expect(joinPath(['章节'], './第2章.md#小节')).toEqual(['章节', '第2章.md'])
    expect(joinPath(['章节'], '/根.md')).toEqual(['根.md'])
    expect(joinPath(['章节'], '..\\..\\外.md')).toBeNull()
    expect(joinPath([], '100%.md')).toEqual(['100%.md'])
  })
})
