import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Nodes } from 'mdast'
import { describe, expect, test } from 'vitest'
import { interleave, isTranslation } from '../src/core/bilingual'
import { parseDocument } from '../src/core/parse'
import { braceCodec, htmlCodec, xmlCodec, type Codec, type Encoded, type Piece } from '../src/translate/pieces'
import { assemble, assembleChecked, collectSegments, needsTranslation, renderSegment, skeleton, type Segment } from '../src/translate/segment'

const dir = resolve(import.meta.dirname, '../samples')
const samples = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(resolve(dir, f), 'utf8')] as const)
const CODECS: [string, (e: Encoded) => Codec][] = [['谷歌 HTML', () => htmlCodec], ['有道占位符', braceCodec], ['大模型标签', () => xmlCodec]]

/** 假翻译：换掉全部文字，记号原样保留。 */
const fake = (target: 'zh' | 'en') => (p: Piece[]): Piece[] => p.map((x) => (typeof x === 'string' ? x.replace(target === 'en' ? /\p{Script=Han}+/gu : /[A-Za-z]{2,}/g, (w) => (target === 'en' ? ` word${w.length} ` : '译文')) : x))
const run = (md: string, target: 'zh' | 'en', codec: (e: Encoded) => Codec, change: (p: Piece[], s: Segment) => Piece[]) => {
  const doc = parseDocument(md)
  const segments = collectSegments(doc, target)
  const results = new Map<number, string>()
  const errors: string[] = []
  for (const s of segments) {
    const c = codec(s)
    const back = c.decode(c.encode(s))
    const r = renderSegment(s, change(back, s))
    if ('error' in r) errors.push(`${r.error}：${s.text.slice(0, 40)}`)
    else results.set(s.id, r.markdown)
  }
  return { doc, segments, results, errors, text: assemble(doc, segments, results) }
}

describe('要不要翻译', () => {
  test.each([
    ['CPU', 'zh', false], ['3.14', 'zh', false], ['Hello world', 'zh', true], ['介绍一个基于 LSM-tree 的引擎', 'zh', false],
    ['中文', 'en', true], ['plain English', 'en', false], ['Uses the 令牌桶 algorithm for limiting', 'zh', true], ['磁盘', 'zh', false], ['P99', 'zh', false], ['Disk', 'zh', true],
  ] as const)('%s → %s：%s', (text, target, want) => expect(needsTranslation(text, target)).toBe(want))
})

describe('结构保护', () => {
  for (const [name, md] of samples)
    for (const [codecName, codec] of CODECS)
      test(`${name} · ${codecName}`, () => {
        const target = name.startsWith('02') ? 'zh' : 'en'
        const r = run(md, target, codec, fake(target))
        expect(r.errors).toEqual([])
        expect(r.segments.length).toBeGreaterThan(8)
        expect(skeleton(parseDocument(r.text))).toEqual(skeleton(r.doc))
        expect(r.text).not.toBe(md)
      })
  test('文字原样返回时，除折行外不改动原文', () => {
    const md = '# 标题\n\n正文 **粗体** 与 *斜体*，`code`、$x^2$、[链接](./a.md "说明") 和[脚注][^1]。\n\n- [ ] 一\n  1. 二\n\n> 引用\n\n| 甲 | 乙 |\n|:--|--:|\n| 含 \\| 竖线 | `a\\|b` 码 |\n\n![图注](图%201.png)\n\n[^1]: 脚注\n'
    expect(run(md, 'en', () => xmlCodec, (p) => p).text).toBe(md)
  })
  test('公式、代码、网址、编号逐字保留', () => {
    const md = '调用 `foo_bar()` 得到 $\\frac{a_1}{b}$，见 https://example.com/a_b?c=1 与 <https://x.org>，<kbd>Ctrl</kbd> 键，第 [3] 条[^注]，H<sub>2</sub>O。\n\n[^注]: 内容\n'
    const r = run(md, 'en', () => xmlCodec, fake('en'))
    expect(r.errors).toEqual([])
    for (const s of ['`foo_bar()`', '$\\frac{a_1}{b}$', 'https://example.com/a_b?c=1', '<https://x.org>', '<kbd>Ctrl</kbd>', '[^注]', '<sub>2</sub>', '[3]']) expect(r.text).toContain(s)
  })
  test('引用块、列表里的多行段落合成一行，前缀不混进译文', () => {
    const md = '> 第一行，\n> 第二行 **加\n> 粗**。\n\n- 列表第一行\n  第二行\n'
    const r = run(md, 'en', () => xmlCodec, fake('en'))
    expect(r.errors).toEqual([])
    expect(r.text).toMatch(/^> word\d.*\n\n- word\d.*\n$/)
  })
  test('提示块的标记独占一行', () => {
    for (const md of ['> [!NOTE]\n> 正文 `a`。\n', '> [!WARNING]\n>\n> 正文。\n', '- 项\n\n  > [!TIP]\n  > 甲\n  > 乙\n']) {
      const r = run(md, 'en', () => xmlCodec, fake('en'))
      expect(r.errors).toEqual([])
      expect(r.text).toMatch(/\[!\w+\]\n/)
      expect(skeleton(parseDocument(r.text))).toEqual(skeleton(r.doc))
      expect(r.text).not.toMatch(/\p{Script=Han}{2}/u)
    }
  })
  test('记号可以换位置', () => {
    const r = run('用 `a` 计算 $b$。', 'en', () => xmlCodec, (p) => ['Compute ', p.find((x) => typeof x === 'object' && x.t === 1)!, ' with ', p.find((x) => typeof x === 'object' && x.t === 0)!, '.'])
    expect(r.text).toBe('Compute $b$ with `a`.')
  })
  test('含空格的图片路径', () => {
    const r = run('![一张图](图片/图 1.png) 说明文字', 'en', () => xmlCodec, fake('en'))
    expect(r.text).toContain('](图片/图 1.png)')
    expect(skeleton(parseDocument(r.text))).toEqual(skeleton(r.doc))
  })
  test('元数据里的标题', () => {
    const r = run('---\ntitle: 总标题\nauthor: 某人\n---\n\n正文', 'en', () => xmlCodec, (p, s) => (s.kind === 'title' ? ['A: "B" title'] : p))
    expect(parseDocument(r.text).frontmatter).toEqual({ title: 'A: "B" title', author: '某人' })
  })
})

describe('译文里的特殊字符', () => {
  const one = (md: string, out: string) => {
    const r = run(md, 'en', () => xmlCodec, (p) => [out, ...p.filter((x) => typeof x === 'object')])
    expect(r.errors).toEqual([])
    const doc = parseDocument(r.text)
    expect(skeleton(doc)).toEqual(skeleton(r.doc))
    return r.text
  }
  test.each(['a * b * c', '1. First', '- item', '# not heading', 'cost $5 and $6 for $x$', 'use <div> & &copy; here', '[link](x)', '`tick', 'snake_case and _under_', '~~x~~', '> quote', '\\( x \\)', 'a | b', '=== ', '+1', '![x](y)', '*'])('%s', (s) => {
    expect(one('中文段落', s)).toBeTruthy()
    expect(one('- 中文列表\n', s)).toBeTruthy()
    expect(one('| 甲 |\n|---|\n| 乙 |\n', s)).toBeTruthy()
    expect(one('## 中文标题\n', s)).toBeTruthy()
  })
  test('不需要转义时保持干净', () => expect(one('中文', 'It costs $5, snake_case, 3 * 4 = 12 [1].')).toBe('It costs $5, snake_case, 3 * 4 = 12 [1].'))
})

describe('坏译文不会写进文档', () => {
  const doc = parseDocument('调用 `foo()` 和 **重点** 内容。')
  const [seg] = collectSegments(doc, 'en')
  const xml = (s: string) => renderSegment(seg, xmlCodec.decode(s))
  test('正常', () => expect(xml('Call <x1>foo()</x1> and the <g2>key</g2> part.')).toEqual({ markdown: 'Call `foo()` and the **key** part.' }))
  test('提示内容被改过也无妨', () => expect(xml('Call <x1>bar</x1> and <g2>key</g2>.')).toEqual({ markdown: 'Call `foo()` and **key**.' }))
  test('强调里侧的空格', () => expect(xml('Call <x1/> and<g2> key </g2>part.')).toEqual({ markdown: 'Call `foo()` and **key** part.' }))
  test.each([['少了记号', 'Call and <g2>key</g2>.'], ['重复', '<x1/> <x1/> <g2>k</g2>'], ['多余', '<x1/><x9/><g2>k</g2>'], ['没有结束', '<x1/><g2>k'], ['嵌套错误', '<x1/></g2>k<g2>'], ['空', '<x1/><g2></g2>']])('%s', (_, s) => expect(xml(s)).toHaveProperty('error'))
  test('整篇复核会退回结构不符的段落', () => {
    const d = parseDocument('# 一\n\n段落甲\n\n段落乙\n\n- 列表')
    const segs = collectSegments(d, 'en')
    const r = assembleChecked(d, segs, new Map([[0, 'One'], [1, '# injected'], [2, 'B'], [3, 'List']]))
    expect(r.reverted).toEqual([1])
    expect(r.text).toBe('# One\n\n段落甲\n\nB\n\n- List')
  })
})

test('双语对照：图片不重复，图注并列', () => {
  const doc = interleave(parseDocument('# 标题\n\n段落。\n\n![图注](a.png)\n\n```\ncode\n```\n'), parseDocument('# Title\n\nParagraph.\n\n![Caption](a.png)\n\n```\ncode\n```\n'))
  expect(doc.blocks.map((b) => [b.node.type, isTranslation(b.node as Nodes)])).toEqual([['heading', false], ['paragraph', true], ['paragraph', false], ['paragraph', true], ['paragraph', false], ['code', false]])
  expect(JSON.stringify(doc.blocks[4].node)).toContain('图注\u2003Caption')
})

test('占位符与原文里的 {1} 不冲突', () => {
  const r = run('模板 {1} 和 {2} 与 `code` 一起用', 'en', braceCodec, fake('en'))
  expect(r.errors).toEqual([])
  expect(r.text).toMatch(/\{1\}.*\{2\}.*`code`/)
})
