#!/usr/bin/env python3
"""汇总随扩展分发的第三方组件及许可证，生成 public/THIRD_PARTY_NOTICES.txt。
只统计真正打进成品的运行时依赖。用法：python3 scripts/licenses.py"""
import glob, hashlib, json, os, pathlib, re, subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
os.chdir(ROOT)
texts, out = {}, []

def text_of(folder):
    names = sorted(p for p in pathlib.Path(folder).iterdir() if p.is_file() and re.match(r'(licen[cs]e|copying|notice|unlicense|third_party_notices)', p.name, re.I))
    return [n.read_text('utf8', 'replace').strip() for n in names]

def add(name, version, licence, folder):
    refs = []
    for t in text_of(folder):
        k = hashlib.sha1(re.sub(r'\s+', ' ', t).encode()).hexdigest()
        texts.setdefault(k, (len(texts) + 1, t))
        refs.append(f'[{texts[k][0]}]')
    out.append(f'{name} {version} — {licence} {" ".join(refs)}'.rstrip())

def section(title):
    out.extend(['', title, '-' * 40])

section('字体')
for name, licence in [
    ('Noto Serif SC、Noto Sans SC（子集）', 'SIL Open Font License 1.1，© Adobe'), ('LXGW WenKai GB 霞鹜文楷 GB（子集）', 'SIL Open Font License 1.1，© LXGW、The Klee Project Authors'),
    ('Source Serif 4（未修改）', 'SIL Open Font License 1.1，© Adobe，保留字体名 Source'), ('Libertinus Serif', 'SIL Open Font License 1.1，© The Libertinus Project Authors'),
    ('New Computer Modern Math', 'GUST Font License（LPPL 1.3c 或更新版本），© Antonis Tsolomitis'), ('JetBrains Mono', 'SIL Open Font License 1.1，© The JetBrains Mono Project Authors'),
    ('Noto Emoji（单色）', 'SIL Open Font License 1.1，© Google LLC'), ('KaTeX 字体', 'MIT，随 KaTeX 分发'),
]:
    out.append(f'{name} — {licence}')
ofl = pathlib.Path('node_modules/@expo-google-fonts/noto-serif-sc/LICENSE_FONT').read_text('utf8').strip()
texts['ofl'] = (len(texts) + 1, ofl)
out.append(f'OFL 1.1 全文见 [{texts["ofl"][0]}]；GUST Font License 全文：http://www.gust.org.pl/fonts/licenses/GUST-FONT-LICENSE.txt')

section('JavaScript')
paths = subprocess.run(['npm', 'ls', '--omit=dev', '--all', '--parseable'], capture_output=True, text=True).stdout.split('\n')[1:]
seen = set()
for p in sorted(filter(None, paths)):
    meta = pathlib.Path(p, 'package.json')
    if not meta.exists(): continue
    j = json.loads(meta.read_text('utf8'))
    # 可选的原生依赖（pdf.js 在 Node 里用的画布）不会进入成品。
    if (j['name'], j['version']) in seen or j['name'].startswith(('@types/', '@napi-rs/')): continue
    seen.add((j['name'], j['version']))
    licence = j.get('license') or ' 或 '.join(l.get('type') or l.get('url', '') for l in j.get('licenses', []))
    add(j['name'], j['version'], 'MIT' if 'mit-license' in licence else licence, p)

section('Rust（PDF 引擎）')
out.append('typst-assets 的声明里提到的 NewCM10-Regular（GPL3 加字体例外）没有编译进引擎，也没有随扩展分发。')
meta = json.loads(subprocess.run(['cargo', 'metadata', '--offline', '--format-version', '1', '--filter-platform', 'wasm32-unknown-unknown'], cwd='engine', capture_output=True, text=True).stdout)
by = {p['id']: p for p in meta['packages']}
nodes = {n['id']: n for n in meta['resolve']['nodes']}
todo, used = [meta['resolve']['root']], set()
while todo:
    i = todo.pop()
    if i in used: continue
    used.add(i)
    for d in nodes[i]['deps']:
        if any(k['kind'] is None for k in d['dep_kinds']): todo.append(d['pkg'])
for p in sorted((by[i] for i in used if i != meta['resolve']['root']), key=lambda p: p['name']):
    add(p['name'], p['version'], p['license'] or '见许可文本', os.path.dirname(p['manifest_path']))

body = ['墨笺（Inkfolio）使用的第三方组件', '方括号里的数字对应文末的许可证原文。', *out, '', '=' * 72]
for n, t in sorted(texts.values()):
    body += ['', f'[{n}]', t, '', '=' * 72]
pathlib.Path('public/THIRD_PARTY_NOTICES.txt').write_text('\n'.join(body), 'utf8')
print(len(out), '项，许可证文本', len(texts), '份')
