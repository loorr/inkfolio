<p align="center"><img src="public/icons/icon-128.png" width="116" alt="Quokkadown icon"></p>
<h1 align="center">Quokkadown: Markdown Viewer, Editor &amp; PDF Exporter</h1>
<p align="center">Read, edit and typeset local Markdown in Chrome, with LaTeX math, Mermaid diagrams, PDF export and Chinese–English translation.</p>
<p align="center">
  <a href="https://github.com/loorr/quokkadown-markdown/actions/workflows/ci.yml"><img src="https://github.com/loorr/quokkadown-markdown/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
</p>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>

![Split view: Markdown source next to the live preview](docs/images/en/split.png)

## Features

- **Open local files**: `.md` files open in Chrome as formatted documents. Work with folders and multiple tabs.
- **Read and edit**: reading, split and source modes, with synchronized scrolling, draft recovery and saving back to the original file.
- **Math and diagrams**: LaTeX via KaTeX, diagrams via Mermaid.
- **PDF export**: a built-in Typst engine (WASM) typesets PDFs without the print dialog. Text and math stay selectable, and Chinese and English each have their own layout.
- **Translation**: uses Chrome's built-in translator by default, with no API key. Google Cloud, Youdao and OpenAI-compatible APIs are optional.
- **Private by default**: no account and no analytics. Text leaves your computer only when you translate with an online service you configured.

| PDF export | Mermaid diagrams |
| :-- | :-- |
| ![An English paper typeset as PDF](docs/images/en/pdf.png) | ![A Mermaid sequence diagram in reading mode](docs/images/en/mermaid.png) |

## Install

> [!NOTE]
> The interface follows your browser language: Chinese in a Chinese browser, English in any other. The detailed guides are in Chinese.

Requires desktop Chrome 116 or later; built-in translation requires Chrome 138 or later.

1. Download the extension `.zip` from [Releases](https://github.com/loorr/quokkadown-markdown/releases) and unzip it somewhere permanent, or build from source as shown below.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder that contains `manifest.json` (`dist` if you built it).
4. Open the extension's **Details** and turn on **Allow access to file URLs**.

## Build from source

Requires Node.js 22.22.2+ (22.x) or 24.15+.

```bash
git clone https://github.com/loorr/quokkadown-markdown.git
cd quokkadown-markdown
npm ci
npm run build
```

The extension is written to `dist/`. After changing code, run `npm run build` again and click the refresh button on the extension's card. The PDF engine (Rust compiled to WASM) and fonts are already in the repository, so you do not need to rebuild them.

## Commands

| Command | Purpose |
| :-- | :-- |
| `npm run typecheck` | Type check |
| `npm test` | Unit tests |
| `npm run test:build` | Workflow tests against `dist/`; run `npm run build` first |
| `npm run samples` | Export the documents in `samples/` to PDF |
| `npm run verify:pdf` | Check the exported PDFs (needs `pip install pypdf pdfplumber`) |
| `npm run bench` | Benchmark long documents |
| `npm run build:engine` | Rebuild the PDF engine (needs Rust, see `scripts/build-engine.sh`) |
| `npm run build:fonts` | Regenerate font subsets (needs `pip install fonttools brotli`) |
| `npm run licenses` | Regenerate the third-party notices |
| `npm run icons` | Redraw the pixel-art icons |
| `npm run gen:diagram-font` | Regenerate the diagram font metrics after changing Noto Sans SC |
| `npm run zip` | Bundle the extension, docs and samples into one archive (add `-- --source` to include the source) |
| `npm run zip:store` | Build the archive to upload to extension stores |

## Project structure

| Path | Contents |
| :-- | :-- |
| `src/core/` | Markdown parsing, outline, language detection and HTML rendering |
| `src/math/` | KaTeX rendering and conversion to Typst math |
| `src/diagram/` | Mermaid diagrams and their font metrics |
| `src/pdf/` | Page templates, Typst generation, engine client and preview |
| `src/translate/` | Segmentation, protection of math and code, services and validation |
| `src/editor/`, `src/preview/` | CodeMirror 6 editor and the preview pane |
| `src/platform/` | File access, folder scanning, IndexedDB and preferences |
| `src/app/` | React interface, tabs and per-document state |
| `src/extension/` | Background script and the redirect for local Markdown files |
| `src/selftest/` | In-browser self-test page |
| `engine/`, `vendor/engine/` | Rust source of the PDF engine and the compiled WASM |
| `public/` | Manifest, icons, fonts and third-party notices |
| `samples/`, `tests/` | Sample documents with exported PDFs, and tests |

## Documentation

These documents are in Chinese:

- [User guide](docs/安装和使用.md)
- [Development guide](docs/开发文档.md)
- [Test results and known limitations](docs/验收清单.md)
- [Changelog](CHANGELOG.md)

The [privacy policy](PRIVACY.md) is in English and Chinese.

## Contributing

Issues and pull requests are welcome in English or Chinese. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for vulnerabilities.

## License

Quokkadown's own code is under the [MIT License](LICENSE). Bundled fonts and libraries keep their own licenses, listed in [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).
