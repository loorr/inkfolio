import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { toWoff } from './scripts/woff'

const root = import.meta.dirname

/** Chrome 只需要 woff2，去掉 KaTeX 样式里另外两套重复的字体格式。 */
const woff2Only: Plugin = {
  name: 'katex-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/katex(\.min)?\.css/.test(id)) return
    return { code: code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g, ''), map: null }
  },
}

/** 引擎和字体占了扩展的九成体积，在产物里无损压缩存放，用的时候由浏览器解开（src/pdf/woff.ts）。 */
const packed: Plugin = {
  name: 'packed-assets',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      for (const f of Object.values(bundle))
        if (f.type === 'asset' && f.fileName.endsWith('.css')) f.source = String(f.source).replace(/(fonts\/[\w-]+)\.[to]tf\b/g, '$1.woff')
    },
  },
  writeBundle({ dir }) {
    const fonts = join(dir!, 'fonts')
    for (const f of readdirSync(fonts).filter((f) => /\.[to]tf$/.test(f))) {
      writeFileSync(join(fonts, f.replace(/\.[to]tf$/, '.woff')), toWoff(readFileSync(join(fonts, f))))
      rmSync(join(fonts, f))
    }
    const assets = join(dir!, 'assets')
    for (const f of readdirSync(assets).filter((f) => f.endsWith('.wasm.gz'))) writeFileSync(join(assets, f), gzipSync(readFileSync(join(assets, f)), { level: 9 }))
  },
}

const assetFileNames = (a: { names: string[] }) =>
  /\.mjs$/.test(a.names[0] ?? '') ? 'assets/[name]-[hash].js' : /\.wasm$/.test(a.names[0] ?? '') ? 'assets/[name]-[hash][extname].gz' : 'assets/[name]-[hash][extname]'

/** 默认构建扩展页面；--mode background / redirect 各构建一个不含 import 的脚本。 */
export default defineConfig(({ mode }) => {
  if (mode === 'background' || mode === 'redirect')
    return {
      root,
      publicDir: false,
      build: {
        outDir: 'dist', emptyOutDir: false, target: 'chrome116', minify: false,
        lib: { entry: resolve(root, `src/extension/${mode}.ts`), formats: ['iife'], name: `quokkadown_${mode}`, fileName: () => `${mode}.js` },
      },
    }
  return {
    root,
    base: './',
    plugins: [woff2Only, react(), packed],
    worker: { format: 'es', rollupOptions: { output: { assetFileNames } } },
    build: {
      outDir: 'dist', emptyOutDir: true, target: 'chrome116', assetsInlineLimit: 0, chunkSizeWarningLimit: 3000,
      // 扩展的文件都在本地，不需要预加载提示脚本。
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: { app: resolve(root, 'app.html'), selftest: resolve(root, 'selftest.html') },
        // pdf.js 的 Worker 是 .mjs；统一成 .js，不依赖浏览器对扩展名的识别。
        output: { assetFileNames },
      },
    },
    test: { environment: 'node', include: ['tests/**/*.test.{ts,tsx}'], setupFiles: ['tests/helpers/zh.ts'], testTimeout: 30_000 },
  }
})
