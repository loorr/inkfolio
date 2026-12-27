import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { DocumentParser, blockEnd, blockLine, blockStart, parseDocument } from '../src/core/parse'
import type { RootContent } from 'mdast'

const shape = (text: string, split: boolean) =>
  new DocumentParser().parse(text, split).blocks.map((b) => [b.node.type, text.slice(blockStart(b), blockEnd(b)), blockLine(b), kids(b.node)])
function kids(n: RootContent): unknown {
  const any = n as { type: string; value?: string; url?: string; children?: RootContent[] }
  return any.children ? [any.type, any.children.map(kids)] : [any.type, any.value ?? any.url ?? '']
}
const inline = (text: string) => {
  const p = parseDocument(text).blocks[0].node as { children: { type: string; value?: string }[] }
  return p.children.map((c) => `${c.type}:${c.value ?? ''}`)
}

describe('分段解析', () => {
  const cases: Record<string, string> = {
    定义在后面: '[a][x] 与 [^n]\n\n段落\n\n[x]: https://e.com\n\n[^n]: 注\n',
    列表里的围栏: '- a\n\n  ```\n  code\n\n  x\n  ```\n\n后文\n',
    围栏里的空行: '```js\na\n\nb\n\n# not\n```\n\n文\n',
    未闭合围栏: '文\n\n```js\na\n\nb\n\n[^n]: x',
    HTML注释: '<!-- a\n\nb\n\n-->\n\n文\n',
    独立公式: '甲\n\n$$\na\n\n- b\n$$\n\n乙\n',
    引用里的公式: '> $$\n> a = b\n> $$\n\n文',
    松散列表: '1. a\n\n2. b\n\n   c\n\n文\n\n- x\n- y\n',
    表格: '文\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n文',
    不闭合的公式: '价格 $$\n\n文\n\n$$ 没有结束\n\n# 标题\n\n文',
    CRLF: '# 标题\r\n\r\n段落\r\n\r\n$$\r\na\r\n$$\r\n\r\n文\r\n',
  }
  for (const f of readdirSync('samples').filter((f) => f.endsWith('.md'))) cases[f] = readFileSync('samples/' + f, 'utf8')
  for (const [name, text] of Object.entries(cases))
    it(`${name}：与整篇解析一致`, () => expect(shape(text, true)).toEqual(shape(text, false)))

  it('只重新解析改动的一段', () => {
    const p = new DocumentParser()
    const a = p.parse('甲\n\n乙\n\n丙')
    const b = p.parse('甲\n\n乙改\n\n丙')
    expect(b.blocks[0].node).toBe(a.blocks[0].node)
    expect(b.blocks[2].node).toBe(a.blocks[2].node)
    expect(b.blocks[1].node).not.toBe(a.blocks[1].node)
  })
  it('内容相同的几段共用节点，再次解析时都不算新的', () => {
    const p = new DocumentParser()
    const text = '甲\n\n---\n\n乙\n\n---\n\n甲\n'
    const a = p.parse(text)
    const b = p.parse(text)
    expect(b.blocks.every((x, i) => x.node === a.blocks[i].node)).toBe(true)
  })
  it.each([
    '[文][A  b] 与 ![图][c\\]d]，[e]，[f][]\n\n段\n\n[a b]: https://a.com\n[c\\]d]: https://c.com\n[e]: https://e.com\n[F]: https://f.com\n',
    '[外 [内] 文][x][^脚 注]\n\n段 \\[y]\n\n[x]: https://x.com\n[y]: https://y.com\n[内]: https://n.com\n\n[^脚 注]: 注\n',
    '[跨\n行]\n\n段\n\n[跨 行]: https://e.com\n',
  ])('定义在别处的各种引用写法：与整篇解析一致 %#', (text) => expect(shape(text, true)).toEqual(shape(text, false)))
  it('分批解析：先给开头，走完后与一次解析的结果相同，开头的节点不变', () => {
    const text = Array.from({ length: 300 }, (_, i) => `## 第 ${i} 节\n\n见[文][r${i}]和[^n]。`).join('\n\n') + '\n\n' + Array.from({ length: 300 }, (_, i) => `[r${i}]: https://e.com/${i}`).join('\n') + '\n\n[^n]: 注\n'
    const p = new DocumentParser()
    const head = p.parse(text, true, 500)
    expect(head.partial).toBe(true)
    expect(head.blocks.length).toBeLessThan(100)
    let steps = 0
    for (const _ of p.warm(text)) steps++
    expect(steps).toBeGreaterThan(300)
    const all = p.parse(text)
    expect(all.partial).toBeUndefined()
    expect(all).toEqual(new DocumentParser().parse(text))
    expect(head.blocks.every((b, i) => b.node === all.blocks[i].node)).toBe(true)
  })
  it('未闭合的 $$ 不影响后文', () => {
    const d = parseDocument('$$ 没有结束\n\n# 标题\n\n文')
    expect(d.blocks.map((b) => b.node.type)).toEqual(['paragraph', 'heading', 'paragraph'])
  })
  it('front matter', () => {
    const d = parseDocument('---\ntitle: "测试"\nauthor: Jove\n---\n\n# A')
    expect(d.frontmatter).toEqual({ title: '测试', author: 'Jove' })
    expect(blockLine(d.blocks[0])).toBe(5)
  })
})

describe('公式与货币', () => {
  it('行内公式', () => expect(inline('设 $x^2$ 与 \\(y\\)。')).toEqual(['text:设 ', 'inlineMath:x^2', 'text: 与 ', 'inlineMath:y', 'text:。']))
  it.each([
    '花了 $5 和 $10。', 'It costs $5 and $10 today.', '价格从$100涨到$200。', '$5-$10', '一共 $20', '转义 \\$x\\$ 不是公式', '每股 $3，市值 $4亿',
  ])('金额不是公式：%s', (t) => expect(inline(t).every((x) => x.startsWith('text:'))).toBe(true))
  it.each(['$5x + 3$', '$x$', '$ \\alpha $', '$1$', '$\\$5$', '$a$-$b$', '$n$个', '(${x}$)'])('是公式：%s', (t) =>
    expect(inline(t).some((x) => x.startsWith('inlineMath:'))).toBe(true))
  it('金额后面仍能识别公式', () => expect(inline('costs $5 and $x$ too')).toEqual(['text:costs $5 and ', 'inlineMath:x', 'text: too']))
  it('代码里的 $ 不动', () => expect(inline('`$x$` 和 `a`')[0]).toBe('inlineCode:$x$'))
  it.each(['$$ x $$', '$$\nx\n$$', '\\[x\\]', '\\[\nx\n\\]', '$$x\n$$'])('独立公式：%j', (t) => {
    const b = parseDocument(t).blocks
    expect(b).toHaveLength(1)
    expect(b[0].node).toMatchObject({ type: 'math', value: 'x' })
  })
  it('裸写的 align 环境', () => {
    const b = parseDocument('文\n\n\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}\n\n文').blocks
    expect(b.map((x) => x.node.type)).toEqual(['paragraph', 'math', 'paragraph'])
  })
  it('公式紧跟段落，不需要空行', () => {
    expect(parseDocument('文\n$$\nx\n$$\n文').blocks.map((x) => x.node.type)).toEqual(['paragraph', 'math', 'paragraph'])
  })
  it('公式里的列表符号不会变成列表', () => {
    const b = parseDocument('$$\na\n- b\n+ c\n$$').blocks
    expect(b[0].node).toMatchObject({ type: 'math', value: 'a\n- b\n+ c' })
  })
  it('列表里的公式', () => {
    const b = parseDocument('- 甲\n\n  $$\n  x\n  $$\n\n- 乙').blocks
    expect(JSON.stringify(b[0].node)).toContain('"type":"math"')
  })
})

describe('中文强调', () => {
  it.each(['**“引号”**后文', '前文**（括号）**后文', '**注意：**后文'])('%s', (t) => expect(inline(t).some((x) => x.startsWith('strong'))).toBe(true))
})
