// 从 KaTeX 源码导出「命令 → Unicode 字符」表，供 PDF 公式转换使用。
// KaTeX 升级后重新运行：npm run gen:symbols
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = join(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'katex-symbols-'))
await build({
  configFile: false,
  logLevel: 'error',
  root,
  build: {
    outDir: dir,
    emptyOutDir: false,
    minify: false,
    lib: { entry: join(root, 'node_modules/katex/src/symbols.ts'), formats: ['es'], fileName: 'symbols' },
  },
})
const mod = await import(pathToFileURL(join(dir, 'symbols.js')).href)
const symbols = mod.default
const table = { math: {}, text: {} }
for (const mode of ['math', 'text'])
  for (const [name, def] of Object.entries(symbols[mode]))
    if (def.replace && def.replace !== name) table[mode][name] = def.replace
writeFileSync(join(root, 'src/math/katex-symbols.json'), JSON.stringify(table) + '\n')
rmSync(dir, { recursive: true })
console.log(Object.keys(table.math).length, Object.keys(table.text).length)
