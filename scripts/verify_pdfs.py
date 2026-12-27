"""逐份核对导出的 PDF：字体是否嵌入、文字能否提取和搜索、书签、链接、重复表头、版心越界。
用法：python3 scripts/verify_pdfs.py [samples/pdf]    依赖：pypdf、pdfplumber"""
import re, sys, pathlib
import pdfplumber
from pypdf import PdfReader

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parent.parent / 'samples/pdf')
# 每份样例里必须能原样提取出来的文字
EXPECT = {
    '01': ['纸张、字体与阅读的节奏', '禁则', 'Donald Knuth'],
    '02': ['Sequential Persuasion with Costly Attention', 'Brownian motion', 'numerically'],
    '03': ['令牌桶', 'SO_MAX_PACING_RATE', 'poll_write', 'microburst'],
    '04': ['数学公式排版测试', '欧拉方程为'],
    '05': ['表格与图片测试', 'heartbeat_interval_ms', '服务端发送 ping 的间隔'],
    '06': ['日志结构键值存储引擎设计说明', 'compaction_rate_limit', 'matches_reference_model', '协同遗漏'],
    '07': ['Mermaid 图表样例', '令牌桶还有余量', '101 Switching Protocols', '编解码', 'BinaryCodec', 'A[没有闭合', '断线后按序号补发'],
}
squash = lambda s: re.sub(r'\s+', '', s)
bad = 0
for path in sorted(root.glob('*.pdf')):
    reader = PdfReader(path)
    errors, fonts = [], {}
    def walk(res):
        for f in (res.get('/Font') or {}).values():
            f = f.get_object()
            d = f.get('/DescendantFonts')
            d = d[0].get_object() if d else f
            desc = (d.get('/FontDescriptor') or {})
            desc = desc.get_object() if hasattr(desc, 'get_object') else desc
            fonts[str(f['/BaseFont'])] = (any(k in desc for k in ('/FontFile', '/FontFile2', '/FontFile3')), '/ToUnicode' in f)
        for x in (res.get('/XObject') or {}).values():
            x = x.get_object()
            if x.get('/Subtype') == '/Form' and '/Resources' in x: walk(x['/Resources'].get_object())
    links = {'uri': 0, 'goto': 0}
    images = 0
    for p in reader.pages:
        walk(p['/Resources'].get_object())
        for a in p.get('/Annots') or []:
            a = a.get_object()
            if a.get('/Subtype') != '/Link': continue
            links['uri' if '/A' in a and a['/A'].get_object().get('/S') == '/URI' else 'goto'] += 1
    for n, (emb, uni) in fonts.items():
        if not emb: errors.append(f'字体没有嵌入 {n}')
        if not uni: errors.append(f'字体缺少文字映射 {n}')
    def count(o): return sum(count(x) if isinstance(x, list) else 1 for x in o)
    marks = count(reader.outline)
    if not marks: errors.append('没有书签')
    with pdfplumber.open(path) as pdf:
        texts = [p.extract_text() or '' for p in pdf.pages]
        out = [(i + 1, c['text'], round(c['x1'])) for i, p in enumerate(pdf.pages) for c in p.chars if c['text'].strip() and (c['x1'] > p.width - 20 or c['x0'] < 20 or c['bottom'] > p.height - 15)]
        if out: errors.append(f'有文字超出页面边距：{out[:3]}')
        blank = [i + 1 for i, t in enumerate(texts) if len(squash(t)) < 12]
        if blank: errors.append(f'空白页 {blank}')
    whole = squash(''.join(texts))
    for w in EXPECT.get(path.name[:2], []):
        if squash(w) not in whole: errors.append(f'提取不到“{w}”')
    if re.search('[\ue000-\uf8ff\ufffd]', whole): errors.append('提取出私用区或无效字符')
    extra = ''
    if path.name.startswith('05'):
        n = sum('序号' in t and '指标名称' in t for t in texts)
        extra = f'，长表表头重复 {n} 页'
        if n != 2: errors.append('长表表头没有逐页重复')
    if path.name.startswith('06'):
        n = sum('调大的好处' in t for t in texts)
        extra = f'，参数表表头出现在 {n} 页'
        if n < 2: errors.append('参数表表头没有重复')
    if path.name.startswith('07'):
        # 图表必须是矢量图形，不能是贴上去的位图。
        n = sum(1 for p in reader.pages for x in (p['/Resources'].get_object().get('/XObject') or {}).values() if x.get_object().get('/Subtype') == '/Image')
        if n: errors.append(f'有 {n} 张位图')
    meta = reader.metadata
    if not (meta and meta.title): errors.append('没有写入标题')
    print(f"{'✗' if errors else '✓'} {path.name}：{len(reader.pages)} 页，{path.stat().st_size // 1024} KB，{len(fonts)} 个嵌入字体，{marks} 个书签，外链 {links['uri']}、内部跳转 {links['goto']}{extra}；标题“{meta.title if meta else ''}”")
    for e in errors: print('   -', e)
    bad += bool(errors)
sys.exit(1 if bad else 0)
