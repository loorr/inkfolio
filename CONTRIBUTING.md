# 参与贡献

欢迎提交问题、建议和代码。中文或英文都可以（English is welcome）。

## 反馈问题

在 [Issues](https://github.com/loorr/quokkadown-markdown/issues) 里新建一条，附上能重现问题的最小 Markdown，以及主页底部“自检”生成的报告。不要贴出密钥或私密文档。安全问题请看 [SECURITY.md](SECURITY.md)。

## 修改代码

1. 较大的改动先开一个 Issue 讨论方向。
2. 准备环境：Node.js 22.22.2 以上的 22.x，或 24.15 以上，然后运行 `npm ci`。
3. 设计说明和注意事项见 [开发文档](docs/开发文档.md)。
4. 提交前运行：

```bash
npm run typecheck
npm test
npm run build
npm run test:build
```

改动 PDF 排版时，再运行 `npm run samples` 和 `npm run verify:pdf`，并逐页看一遍样例。更新依赖或字体后，运行 `npm run licenses`。

提交的代码按本项目的 [MIT 许可证](LICENSE) 发布。

## 发布新版本（维护者）

1. 同步修改 `package.json`、`package-lock.json` 和 `public/manifest.json` 的版本号，更新 [CHANGELOG.md](CHANGELOG.md)。
2. 合并到 `main` 后，推送同名标签，例如 `git tag v1.2.0 && git push origin v1.2.0`。GitHub Actions 会测试、打包并发布到 Releases。
