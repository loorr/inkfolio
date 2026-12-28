#!/usr/bin/env python3
"""把交付物打成一个压缩包：可以直接加载的扩展、文档、样例和导出的 PDF。加 --source 时附上完整源码（体积翻倍）。
加 --store 时改为只打一个上传应用商店用的包，根目录直接是 manifest.json。
用法：npm run zip [-- 输出目录]。先运行 npm run build 和 npm run samples。"""
import json, pathlib, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
version = json.loads((ROOT / 'public/manifest.json').read_text('utf8'))['version']
source = '--source' in sys.argv
args = [a for a in sys.argv[1:] if not a.startswith('--')]
out = pathlib.Path(args[0] if args else ROOT.parent)
out.mkdir(parents=True, exist_ok=True)
SKIP = {'node_modules', 'dist', 'tmp', 'target', 'release', 'todo', '__pycache__', '.git', '.DS_Store'}

def walk(folder):
    for p in sorted(folder.iterdir()):
        if p.name in SKIP: continue
        if p.is_dir(): yield from walk(p)
        else: yield p

built = ROOT / 'dist/manifest.json'
if not built.exists(): sys.exit('先运行 npm run build')
if json.loads(built.read_text('utf8'))['version'] != version: sys.exit('dist 不是当前版本，先运行 npm run build')

if '--store' in sys.argv:
    target = out / f'quokkadown-store-{version}.zip'
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in sorted((ROOT / 'dist').rglob('*')):
            if p.is_file() and p.name != '.DS_Store': z.write(p, p.relative_to(ROOT / 'dist').as_posix())
        z.write(ROOT / 'LICENSE', 'LICENSE')
    sys.exit(print(f'{target}  {target.stat().st_size / 1048576:.1f} MB'))

INTRO = f"""# Quokkadown {version}

| 文件夹 | 内容 |
| :-- | :-- |
| `quokkadown-extension` | 扩展本体，直接加载到 Chrome |
| `文档` | 安装和使用、开发文档、验收清单、第三方许可 |
| `样例` | 7 份 Markdown 样例，以及用 Quokkadown 导出的 PDF |
{'| `quokkadown-source` | 完整源代码工程，构建方法见里面的 README.zh-CN.md |' if source else chr(10) + '源代码：https://github.com/loorr/quokkadown-markdown'}

## 第一次安装

1. 把 `quokkadown-extension` 文件夹放到一个不会移动的位置。
2. 在 Chrome 打开 `chrome://extensions`，开启右上角的开发者模式。
3. 点“加载已解压的扩展程序”，选中 `quokkadown-extension` 文件夹。
4. 点 Quokkadown 的“详细信息”，打开“允许访问文件网址”。

## 从旧版本更新

把旧版本文件夹里的内容删掉，换成新的 `quokkadown-extension` 里的全部内容，再到 `chrome://extensions` 点 Quokkadown 卡片上的刷新按钮。旧文件夹的位置和名字不要变，设置、密钥和草稿才会保留。

其余用法见 `文档/安装和使用.md`。
"""
top = f'quokkadown-{version}'
entries = [(p, f'quokkadown-extension/{p.relative_to(ROOT / "dist").as_posix()}') for p in sorted((ROOT / 'dist').rglob('*')) if p.is_file()]
entries += [(p, f'文档/{p.name}') for p in sorted((ROOT / 'docs').glob('*.md'))]
entries += [(p, f'样例/{p.relative_to(ROOT / "samples").as_posix()}') for p in walk(ROOT / 'samples')]
if source: entries += [(p, f'quokkadown-source/{p.relative_to(ROOT).as_posix()}') for p in walk(ROOT)]
target = out / f'{top}.zip'
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    z.writestr(zipfile.ZipInfo(f'{top}/先看这里.md', (2026, 12, 27, 0, 0, 0)), INTRO)
    for path, arc in entries: z.write(path, f'{top}/{arc}')
print(f'{target}  {target.stat().st_size / 1048576:.1f} MB，{len(entries) + 1} 个文件')
