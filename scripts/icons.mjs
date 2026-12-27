/**
 * 生成扩展图标：一只抱着 Markdown 文档的像素短尾矮袋鼠（quokka）。
 * 用法：npm run icons。图案只写左半边，右半边自动镜像；每个尺寸都是网格的整数倍，边缘不会模糊。
 */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'

const COLORS = {
  t: '#7cc8ea', // 底色
  o: '#4a2a1a', // 描边
  b: '#b0733f', // 毛
  l: '#c98d55', // 额头
  c: '#f3d9ae', // 口鼻
  k: '#2a1a14', // 眼睛、鼻子
  p: '#ef9a94', // 耳朵、腮红、舌头
  w: '#ffffff',
  m: '#2b5c8f', // 文档上的字
}

const LARGE = [
  '...ttttttttttttt',
  '.ttttttttttttttt',
  '.ttttttttttttttt',
  'ttttttooootttttt',
  'tttttobbbbottttt',
  'ttttobbppbbotooo',
  'ttttobppppboobbb',
  'ttttobppppbbbbbb',
  'ttttobbppbbbbbbl',
  'tttttobbbbbbbbll',
  'tttttobbbbbbbbll',
  'ttttobbbbbbbbbll',
  'ttttobbbkkkbbbll',
  'ttttobbbwkkbbbll',
  'tttobbbbkkkbbccc',
  'tttobbbbbbbbcckk',
  'tttobbbbbbbcckkk',
  'tttobppbbbcccckk',
  'tttobppbbcocccck',
  'tttobbbbbccooook',
  'ttttobbbbcccoppp',
  'ttttobbbbbcccooo',
  'tttttoobbbbccccc',
  'ttttoooooooooooo',
  'tttowwwwwwwwwwww',
  'tttowwwwwwwwwwww',
  'tttowwwwwwwwwwww',
  'tttowwwwwwwwwwww',
  'tttowwwwwwwwwwww',
  '.ttowwwwwwwwwwww',
  '.ttowwwwwwwwwwww',
  '...owwwwwwwwwwww',
]
/** 不对称的部分：Markdown 标志“M↓” */
const MARK = ['m...m....m..', 'mm.mm....m..', 'm.m.m..m.m.m', 'm...m...mmm.', 'm...m....m..']

const SMALL = [
  '..tttttt',
  '.tooottt',
  'tobbbott',
  'tobppboo',
  'tobpbbbb',
  'ttobbbbb',
  'tobbbbbb',
  'tobbkbcc',
  'tobbkbck',
  'tobpbcck',
  'tobpcocc',
  'tobbccoo',
  'ttobbccc',
  'tooooooo',
  'towwmmmm',
  '..wwwwww',
]

function draw(half, size, overlay) {
  const n = half.length
  const px = size / n
  if (!Number.isInteger(px)) throw new Error(`${size} 不是 ${n} 的整数倍`)
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  const put = (x, y, key) => {
    if (key === '.') return
    ctx.fillStyle = COLORS[key]
    ctx.fillRect(x * px, y * px, px, px)
  }
  half.forEach((row, y) => {
    if (row.length !== n / 2) throw new Error(`第 ${y} 行长度不对`)
    ;[...row].forEach((key, x) => { put(x, y, key); put(n - 1 - x, y, key) })
  })
  overlay?.rows.forEach((row, y) => [...row].forEach((key, x) => put(overlay.x + x, overlay.y + y, key)))
  return canvas.toBuffer('image/png')
}

const out = resolve(import.meta.dirname, '../public/icons')
const mark = { rows: MARK, x: 10, y: 25 }
for (const [size, half, overlay] of [[16, SMALL], [32, LARGE, mark], [48, SMALL], [128, LARGE, mark]])
  writeFileSync(resolve(out, `icon-${size}.png`), draw(half, size, overlay))
