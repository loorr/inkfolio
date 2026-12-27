import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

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
    plugins: [woff2Only, react()],
    worker: { format: 'es' },
    build: {
      outDir: 'dist', emptyOutDir: true, target: 'chrome116', assetsInlineLimit: 0, chunkSizeWarningLimit: 3000,
      // 扩展的文件都在本地，不需要预加载提示脚本。
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: { app: resolve(root, 'app.html'), selftest: resolve(root, 'selftest.html') },
        // pdf.js 的 Worker 是 .mjs；统一成 .js，不依赖浏览器对扩展名的识别。
        output: { assetFileNames: (a) => (a.names[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]') },
      },
    },
    test: { environment: 'node', include: ['tests/**/*.test.{ts,tsx}'], testTimeout: 30_000 },
  }
})
