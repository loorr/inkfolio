<p align="center"><img src="public/icons/icon-128.png" width="116" alt="Quokkadown 图标"></p>
<h1 align="center">Quokkadown：Markdown 阅读、编辑与 PDF 排版</h1>
<p align="center">在 Chrome 里阅读、编辑和排版本地 Markdown，支持 LaTeX 公式、Mermaid 图表、PDF 导出和中英互译。</p>
<p align="center">
  <a href="https://github.com/loorr/quokkadown-markdown/actions/workflows/ci.yml"><img src="https://github.com/loorr/quokkadown-markdown/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT 许可证"></a>
</p>
<p align="center"><a href="README.md">English</a> · 简体中文</p>

![分屏模式：左边源码，右边实时预览](docs/images/zh-CN/split.png)

## 功能

- **直接打开本地文件**：`.md` 文件在 Chrome 里打开就是排好版的文档，支持文件夹和多标签。
- **阅读和编辑**：阅读、分屏、编辑三种模式，同步滚动，草稿恢复，可以保存回原文件。
- **公式和图表**：LaTeX 公式用 KaTeX 渲染，图表用 Mermaid 绘制。
- **导出 PDF**：内置 Typst 引擎（WASM），不经过打印窗口。文字和公式可以选中，中英文各有一套版式。
- **中英互译**：默认用 Chrome 自带的翻译，不需要密钥；也可以接入谷歌云、有道或兼容 OpenAI 的大模型接口。
- **默认只在本机处理**：没有账号，没有统计。只有你用自己配置的在线服务翻译时，正文才会发送出去。

| 导出 PDF | Mermaid 图表 |
| :-- | :-- |
| ![PDF 分页预览和版式选项](docs/images/zh-CN/pdf.png) | ![阅读模式里的 Mermaid 流程图](docs/images/zh-CN/mermaid.png) |

## 安装

需要桌面版 Chrome 116 或更新的版本；自带的翻译需要 Chrome 138 或更新的版本。界面语言跟随浏览器：中文浏览器显示中文，其他显示英文。

1. 从 [Releases](https://github.com/loorr/quokkadown-markdown/releases) 下载扩展的 `.zip`，解压到一个不会移动的位置。也可以按下一节从源码构建。
2. 打开 `chrome://extensions`，开启**开发者模式**。
3. 点**加载已解压的扩展程序**，选中解压后直接包含 `manifest.json` 的文件夹（自己构建的选 `dist`）。
4. 在扩展的**详细信息**里，打开**允许访问文件网址**。

双击打开、保存授权、翻译设置等用法，见[安装和使用](docs/安装和使用.md)。

## 从源码构建

需要 Node.js 22.22.2 以上的 22.x，或 24.15 以上。

```bash
git clone https://github.com/loorr/quokkadown-markdown.git
cd quokkadown-markdown
npm ci
npm run build
```

成品在 `dist/`。改完代码后重新运行 `npm run build`，再点扩展卡片上的刷新按钮。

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
| `npm run icons` | 重新生成像素图标 |
| `npm run gen:diagram-font` | 重新生成图表的字宽表，换了思源黑体后运行 |
| `npm run zip` | 把扩展、文档和样例打成一个压缩包（加 `-- --source` 附上源码） |
| `npm run zip:store` | 打一个上传应用商店用的包 |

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

## 文档和参与

- [开发文档](docs/开发文档.md)：设计说明，以及改动时要留意什么。
- [验收清单](docs/验收清单.md)：测试结果和已知限制。
- [更新记录](CHANGELOG.md)
- [隐私政策](PRIVACY.md)
- [参与贡献](CONTRIBUTING.md)、[报告安全问题](SECURITY.md)

## 许可

Quokkadown 自身的代码采用 [MIT 许可证](LICENSE)。随附的字体和组件沿用各自的许可证，见[第三方许可](docs/第三方许可.md)。
