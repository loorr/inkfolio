#!/usr/bin/env python3
"""打包交付物：一个是可以直接加载的扩展，一个是完整源码（含样例和文档）。用法：npm run zip [-- 输出目录]"""
import json, pathlib, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
version = json.loads((ROOT / 'public/manifest.json').read_text('utf8'))['version']
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ROOT.parent)
out.mkdir(parents=True, exist_ok=True)
SKIP = {'node_modules', 'dist', 'tmp', 'target', 'release', '__pycache__', '.git', '.DS_Store'}

def walk(folder, skip=()):
    for p in sorted(folder.iterdir()):
        if p.name in SKIP or p.name in skip: continue
        if p.is_dir(): yield from walk(p)
        else: yield p

if not (ROOT / 'dist/manifest.json').exists(): sys.exit('先运行 npm run build')
def pack(name, entries):
    target = out / name
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for path, arc in entries: z.write(path, arc)
    print(f'{target}  {target.stat().st_size / 1048576:.1f} MB')

guide = ROOT / 'docs/安装和使用.md'
ext = f'inkfolio-extension-{version}'
pack(f'{ext}.zip', [(p, f'{ext}/{p.relative_to(ROOT / "dist").as_posix()}') for p in sorted((ROOT / 'dist').rglob('*')) if p.is_file()] + [(guide, '安装和使用.md')])
src = f'inkfolio-source-{version}'
pack(f'{src}.zip', [(p, f'{src}/{p.relative_to(ROOT).as_posix()}') for p in walk(ROOT)])
