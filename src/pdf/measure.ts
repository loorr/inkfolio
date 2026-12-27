/** 粗略估算文字宽度（单位 em），用来分配表格列宽和给代码折行。 */
import type { Nodes } from 'mdast'

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3fffd}]/u

export function charEm(ch: string): number {
  if (WIDE.test(ch)) return 1
  if (/[iljt.,;:'!|()[\]\/ ]/.test(ch)) return 0.29
  if (/[mwMW@%—…]/.test(ch)) return 0.86
  if (/[A-Z]/.test(ch)) return 0.63
  if (/[0-9]/.test(ch)) return 0.53
  return 0.49
}

export const textEm = (s: string) => {
  let w = 0
  for (const ch of s) w += charEm(ch)
  return w
}

/** 等宽字体里的列数；全角字符占 1 / 0.6 列。 */
export const monoColumns = (s: string) => {
  let w = 0
  for (const ch of s) w += ch === '\t' ? 4 : WIDE.test(ch) ? 5 / 3 : 1
  return w
}

export interface CellWidth {
  /** 不折行所需宽度 */
  max: number
  /** 最长的不可断单元 */
  min: number
}

const mathEm = (tex: string) => tex.replace(/\\(?:left|right|big|Big|text|mathrm|mathbf|frac|begin|end)\b/g, '').replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}^_\s&]/g, '').length * 0.56 + 0.3

export function measureInline(nodes: Nodes[]): CellWidth {
  let max = 0
  let min = 0
  let line = 0
  const token = (w: number) => (min = Math.max(min, w))
  const walk = (list: Nodes[], k: number) => {
    for (const n of list) {
      switch (n.type) {
        case 'text':
          line += textEm(n.value) * k
          for (const word of n.value.split(/[\s\-/_—]+|(?<=[\u2e80-\uffef])|(?=[\u2e80-\uffef])/u)) token(Math.min(textEm(word) * k, 9))
          break
        case 'inlineCode':
          line += monoColumns(n.value) * 0.53 + 0.2
          // 标识符断开了很难读：二十来个字符以内整体当作一个单元，更长的才允许在分隔符后折行。
          for (const word of n.value.split(/\s+/)) {
            if (monoColumns(word) <= 24) token(monoColumns(word) * 0.53)
            else for (const part of word.split(/(?<=[/_.\-:=&?,(){}[\]])/)) token(Math.min(monoColumns(part) * 0.53, 12))
          }
          break
        case 'inlineMath': {
          const w = mathEm(n.value)
          line += w
          token(Math.min(w, 14))
          break
        }
        case 'image':
          line += 6
          token(4)
          break
        case 'break':
          max = Math.max(max, line)
          line = 0
          break
        default:
          if ('children' in n) walk(n.children as Nodes[], n.type === 'strong' ? k * 1.05 : k)
      }
    }
  }
  walk(nodes, 1)
  const widest = Math.max(max, line)
  // 很短的内容（“华东”“是否”）拆成两行很难看，整体当作一个单元。
  return { max: widest, min: widest <= 5 ? widest : Math.min(Math.max(min, 3), widest) }
}

export interface ColumnPlan {
  /** 每列宽度（磅）；null 表示内容放得下，交给引擎自动分配 */
  widths: number[] | null
  scale: number
  /** 需要横放页面 */
  landscape: boolean
}

const PAD = 1.25

/**
 * 在“每列放得下最长单词”的前提下，找让整张表总行数最少的列宽：
 * 先按比例给一个起点，再一点点把宽度从宽松的列挪给折行多的列。
 */
function distribute(rows: CellWidth[][], min: number[], max: number[], room: number): number[] {
  const n = min.length
  const widths = min.map((m, i) => Math.min(m, max[i]))
  const want = max.map((m, i) => m - widths[i])
  const spare = room - widths.reduce((a, b) => a + b, 0)
  const total = want.reduce((a, b) => a + b, 0) || 1
  for (let i = 0; i < n; i++) widths[i] += Math.max(0, spare) * Math.min(1, want[i] / total)

  // 行数很多时取最长的几十行就够了。
  const sample = rows.length <= 60 ? rows : [...rows].sort((a, b) => Math.max(...b.map((c) => c.max)) - Math.max(...a.map((c) => c.max))).slice(0, 60)
  const cost = (w: number[]) => {
    let sum = 0
    for (const row of sample) {
      let tallest = 1
      row.forEach((c, i) => {
        const need = (c.max * 1.04 + 0.1) / w[i]
        // 折行会在行尾留空，按多占 8% 估算；小数部分让搜索在台阶之间也有方向。
        const lines = need <= 1 ? 1 : Math.max(2, Math.ceil(need * 1.08))
        sum += (lines - 1) * 0.12 + Math.max(0, need - 1) * 0.02
        tallest = Math.max(tallest, lines)
      })
      sum += tallest
    }
    return sum
  }
  let best = cost(widths)
  for (const step of [4, 2, 1, 0.5, 0.25]) {
    for (let moved = true, guard = 0; moved && guard < 40; guard++) {
      moved = false
      let pick: [number, number] | null = null
      for (let i = 0; i < n; i++) {
        if (widths[i] - step < Math.min(min[i], max[i])) continue
        for (let j = 0; j < n; j++) {
          if (i === j || widths[j] >= max[j]) continue
          widths[i] -= step
          widths[j] += step
          const c = cost(widths)
          widths[i] += step
          widths[j] -= step
          if (c < best - 1e-6) {
            best = c
            pick = [i, j]
          }
        }
      }
      if (pick) {
        widths[pick[0]] -= step
        widths[pick[1]] += step
        moved = true
      }
    }
  }
  return widths
}

/**
 * 分配列宽：先按正文字号，放不下时逐级缩小；连最长单词都放不下才横放。
 * 每列先保证最长单词完整，剩余空间按“还想要多少”分配。
 */
export function planColumns(cells: CellWidth[][], available: number, flipped: number, base: number): ColumnPlan {
  const n = Math.max(...cells.map((r) => r.length))
  const max = Array.from({ length: n }, (_, i) => Math.max(1, ...cells.map((r) => r[i]?.max ?? 0)))
  const min = Array.from({ length: n }, (_, i) => Math.max(1, ...cells.map((r) => r[i]?.min ?? 0)))
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const attempt = (room: number): Omit<ColumnPlan, 'landscape'> | null => {
    for (const scale of [1, 0.92, 0.85, 0.78]) {
      const em = 0.93 * base * scale
      const inner = room / em - PAD * n
      if (sum(max) * 1.04 <= inner) return { widths: null, scale }
      // 列太挤时折行过多，读起来还不如缩小一级字号。
      const crowded = scale > 0.8 && sum(max) / inner > 6 && n > 4
      if (sum(min) * 1.06 <= inner && !crowded) {
        const widths = distribute(cells, min.map((m) => m * 1.06), max.map((m) => m * 1.04 + 0.1), inner)
        return { widths: widths.map((w) => (w + PAD) * em), scale }
      }
    }
    return null
  }
  const portrait = attempt(available)
  if (portrait) return { ...portrait, landscape: false }
  if (flipped > available * 1.15) {
    const wide = attempt(flipped)
    if (wide) return { ...wide, landscape: true }
  }
  const landscape = flipped > available * 1.15
  const room = landscape ? flipped : available
  const total = sum(min.map((m) => m + PAD))
  return { widths: min.map((m) => ((m + PAD) / total) * room), scale: 0.72, landscape }
}
