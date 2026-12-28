/** 界面文字：每一句都有英文，没有漏掉的中文，占位和格式前后一致。 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync } from 'vite'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { EN } from '../src/platform/en'

const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/
/** 不属于界面的中文：给模型的提示词、导出的文档里的字、文档属性名、控制台日志。 */
const SKIP_FILES = ['src/pdf/template.ts', 'src/platform/en.ts', 'src/platform/i18n.ts']
const SKIP: Record<string, RegExp> = {
  'src/core/outline.ts': /^(注意|提示|重要|警告|当心)$/,
  'src/pdf/typeset.ts': /^(作者|日期)$|^#let gap/,
  'src/pdf/to-typst.ts': /^(公式有误 |图片未载入 |图表|目录)$/,
  'src/platform/prefs.ts': /^读取设置失败，使用默认值$/,
  'src/translate/config.ts': /^密钥没有加密成功/,
  'src/translate/prompt.ts': /./s,
  'src/selftest/main.ts': /^(草稿|图)$/,
}

const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []))
const keys = new Set<string>()
const stray: string[] = []
const dynamic: string[] = []
type Any = Record<string, any>
for (const file of files('src').filter((f) => !SKIP_FILES.includes(f))) {
  const src = readFileSync(file, 'utf8')
  const report = (list: string[], n: Any, text: string) => !SKIP[file]?.test(text) && list.push(`${file}:${src.slice(0, n.start).split('\n').length} ${text.trim().slice(0, 60)}`)
  const quasi = (n: Any): string => n.quasis.map((q: Any) => q.value.cooked).reduce((a: string, s: string, i: number) => `${a}{${i - 1}}${s}`)
  const walk = (n: any): void => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    if (n.type === 'TaggedTemplateExpression' && /^(msg|rich)$/.test(n.tag.name)) {
      keys.add(quasi(n.quasi))
      return walk(n.quasi.expressions)
    }
    if (n.type === 'CallExpression' && n.callee.name === 'msg') {
      if (n.arguments[0].type === 'Literal') keys.add(n.arguments[0].value)
      else report(dynamic, n, src.slice(n.start, n.end))
      return walk(n.arguments.slice(1))
    }
    if ((n.type === 'Literal' || n.type === 'JSXText') && typeof n.value === 'string' && CJK.test(n.value)) report(stray, n, n.value)
    if (n.type === 'TemplateLiteral' && n.quasis.some((q: Any) => CJK.test(q.value.cooked))) report(stray, n, quasi(n))
    for (const k in n) if (k !== 'type') walk(n[k])
  }
  walk(parseSync(file, src).program)
}

describe('英文界面文字', () => {
  test('界面里的中文都经过 msg 或 rich', () => {
    expect(stray).toEqual([])
    expect(dynamic).toEqual([])
  })
  test('每一句都有英文，也没有多余的条目', () => {
    expect(keys.size).toBeGreaterThan(400)
    expect([...keys].filter((k) => !(k in EN))).toEqual([])
    expect(Object.keys(EN).filter((k) => !keys.has(k))).toEqual([])
  })
  test('英文里没有中文，占位和格式与中文一致', () => {
    const holes = (s: string) => [...new Set([...s.matchAll(/\{(\d+)/g)].map((m) => m[1]))].sort().join()
    const marks = (s: string) => (s.match(/\*\*|`/g) ?? []).join('')
    for (const [zh, en] of Object.entries(EN)) {
      expect(en.replace(/令牌桶/g, ''), zh).not.toMatch(CJK)
      expect(holes(en), zh).toBe(holes(zh))
      expect(marks(en), zh).toBe(marks(zh))
      expect(en.trim(), zh).not.toBe('')
    }
  })
  test('扩展名称和简介两种语言都有，长度符合商店要求', () => {
    const read = (l: string) => JSON.parse(readFileSync(`public/_locales/${l}/messages.json`, 'utf8')) as Record<string, { message: string }>
    const [en, zh] = [read('en'), read('zh_CN')]
    const used = [...readFileSync('public/manifest.json', 'utf8').matchAll(/__MSG_(\w+)__/g)].map((m) => m[1]).sort()
    for (const l of [en, zh]) {
      expect(Object.keys(l).sort()).toEqual(used)
      expect(l.name.message.length).toBeLessThanOrEqual(75)
      expect(l.description.message.length).toBeLessThanOrEqual(132)
    }
  })
})

describe('按浏览器语言选择', () => {
  afterEach(() => vi.unstubAllGlobals())
  const load = async (language: string, ui?: string) => {
    vi.resetModules()
    vi.stubGlobal('navigator', { language, userAgent: '' })
    if (ui) vi.stubGlobal('chrome', { i18n: { getUILanguage: () => ui } })
    return import('../src/platform/i18n')
  }
  test('中文显示中文，其他语言显示英文', async () => {
    for (const l of ['zh-CN', 'zh-TW', 'zh', 'zh-Hant-HK']) expect((await load(l)).LANG, l).toBe('zh')
    for (const l of ['en-US', 'ja', 'de', 'zho-x']) expect((await load(l)).LANG, l).toBe('en')
    expect((await load('en-US', 'zh-CN')).LANG).toBe('zh')
    expect((await load('zh-CN', 'en-GB')).LANG).toBe('en')
  })
  test('填入内容、单复数和同词异译', async () => {
    const zh = await load('zh-CN')
    expect(zh.msg`已另存为 ${'{0}.md'}`).toBe('已另存为 {0}.md')
    expect(zh.msg('目录##PDF')).toBe('目录')
    const en = await load('en-US')
    expect(en.msg`已另存为 ${'$&.md'}`).toBe('Saved as $&.md')
    expect([en.msg('目录'), en.msg('目录##PDF')]).toEqual(['Outline', 'Table of contents'])
    expect([1, 2, 0].map((n) => en.msg`${n} 字`)).toEqual(['1 word', '2 words', '0 words'])
  })
})
