# 墨笺（Inkfolio）

本地 Markdown 阅读、编辑、PDF 排版与中英互译的 Chrome 扩展（Manifest V3）。支持 LaTeX 公式、Mermaid 图表、文件夹和多标签。

- **只想使用**：看 [docs/安装和使用.md](docs/安装和使用.md)。
- **想改代码**：往下看，设计说明在 [docs/开发文档.md](docs/开发文档.md)。
- **做到什么程度、有什么限制**：看 [docs/验收清单.md](docs/验收清单.md)。
- **第三方许可**：看 [docs/第三方许可.md](docs/第三方许可.md)。

## 从源码构建

需要 Node.js 22 或更新版本。

```bash
npm ci
npm run build
```

成品在 `dist/`。打开 `chrome://extensions`，开启开发者模式，点“加载已解压的扩展程序”，选中 `dist` 文件夹。改完代码后重新运行 `npm run build`，再点扩展卡片上的刷新按钮。

PDF 引擎（Rust 编译成的 WASM）和字体已经放在仓库里，平时不用重新生成。

## 常用命令

| 命令 | 作用 |
| :-- | :-- |
| `npm run typecheck` | 类型检查 |
| `npm test` | 单元测试：解析、公式、图表、PDF 排版、翻译、文件夹 |
| `npm run test:build` | 对 `dist/` 做流程测试，先运行 `npm run build` |
| `npm run samples` | 把 `samples/` 里的文档导出为 PDF |
| `npm run verify:pdf` | 核对导出的 PDF（需要 `pip install pypdf pdfplumber`） |
| `npm run bench` | 长文档性能 |
| `npm run build:engine` | 重新编译 PDF 引擎（需要 Rust，见 `scripts/build-engine.sh`） |
| `npm run build:fonts` | 重新生成字体子集（需要 `pip install fonttools brotli`） |
| `npm run licenses` | 重新汇总第三方许可证 |
| `npm run gen:diagram-font` | 重新生成图表的字宽表，换了思源黑体后运行 |
| `npm run zip` | 把扩展、源码、文档和样例打成一个压缩包 |

## 目录

| 位置 | 内容 |
| :-- | :-- |
| `src/core/` | Markdown 解析（micromark、mdast）、目录、语言判断、HTML 渲染 |
| `src/math/` | KaTeX 渲染，以及从 KaTeX 语法树到 Typst 公式的转换 |
| `src/diagram/` | Mermaid 图表，以及它用的字宽表 |
| `src/pdf/` | 排版模板、语法树到 Typst 的转换、引擎调用、分页预览 |
| `src/translate/` | 分段、公式和代码保护、翻译服务、译后校验 |
| `src/editor/`、`src/preview/` | CodeMirror 6 编辑器、预览区 |
| `src/platform/` | 文件读写、文件夹扫描、IndexedDB、偏好设置 |
| `src/app/` | React 界面，标签、文件夹和每篇文档的状态 |
| `src/extension/` | 后台脚本，以及接管本地 Markdown 页面的脚本 |
| `src/selftest/` | 自检页 |
| `engine/`、`vendor/engine/` | PDF 引擎的 Rust 源码、编译好的 WASM |
| `public/` | 扩展清单、图标、字体、第三方许可证 |
| `samples/`、`tests/` | 样例文档和导出的 PDF、测试 |
