<p align="center"><img src="public/icons/icon-128.png" width="88" alt="Inkfolio icon"></p>
<h1 align="center">Inkfolio · 墨笺</h1>
<p align="center">Read, edit and typeset local Markdown in Chrome, with LaTeX math, Mermaid diagrams, PDF export and Chinese–English translation.</p>
<p align="center">
  <a href="https://github.com/loorr/inkfolio/actions/workflows/ci.yml"><img src="https://github.com/loorr/inkfolio/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · English</p>

![Split view: Markdown source next to the live preview](docs/images/split.png)

> The interface and detailed documentation are currently in Chinese only.

## Features

- **Open local files**: `.md` files open in Chrome as formatted documents. Work with folders and multiple tabs.
- **Read and edit**: reading, split and source modes, with synchronized scrolling, draft recovery and saving back to the original file.
- **Math and diagrams**: LaTeX via KaTeX, diagrams via Mermaid.
- **PDF export**: a built-in Typst engine (WASM) typesets PDFs without the print dialog. Text and math stay selectable, and Chinese and English each have their own layout.
- **Translation**: uses Chrome's built-in translator by default, with no API key. Google Cloud, Youdao and OpenAI-compatible APIs are optional.
- **Private by default**: no account and no analytics. Text leaves your computer only when you translate with an online service you configured.

| PDF export | Mermaid diagrams |
| :-- | :-- |
| ![PDF preview and layout options](docs/images/pdf.png) | ![A Mermaid flowchart in reading mode](docs/images/mermaid.png) |

## Install

Requires desktop Chrome 116 or later; built-in translation requires Chrome 138 or later.

1. Download `inkfolio-extension-*.zip` from [Releases](https://github.com/loorr/inkfolio/releases) and unzip it somewhere permanent, or build from source as shown below.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `inkfolio-extension` folder (`dist` if you built it).
4. Open the extension's **Details** and turn on **Allow access to file URLs**.

## Build from source

Requires Node.js 22.22.2+ (22.x) or 24.15+.

```bash
git clone https://github.com/loorr/inkfolio.git
cd inkfolio
npm ci
npm run build
```

The extension is written to `dist/`. Run `npm run typecheck`, `npm test` and `npm run test:build` to check changes.

## Contributing

Issues and pull requests are welcome in English or Chinese. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for vulnerabilities.

## License

Inkfolio's own code is under the [MIT License](LICENSE). Bundled fonts and libraries keep their own licenses, listed in [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).
