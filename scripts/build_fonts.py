#!/usr/bin/env python3
"""从 npm 里的开源字体包生成插件自带的字体文件。

- 正文宋体保留全部字符；黑体和楷体只保留常用简繁字，生僻字回退到宋体。
- 不改动 Source Serif 4（许可证保留了 Source 这个字体名，只能原样分发）。

用法：npm run build:fonts    依赖：pip install fonttools brotli
"""
import glob, os, shutil, sys
from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NM = os.path.join(ROOT, "node_modules")
OUT = os.path.join(ROOT, "public", "fonts")
CARGO = os.environ.get("TYPST_ASSETS") or next(
    iter(glob.glob(os.path.expanduser("~/.cargo/registry/src/*/typst-assets-0.15.1/files/fonts"))), "")

def common_han():
    """GB 2312 全部字符 + Big5 常用字，再加上标点、符号和全角形式。"""
    chars = set(range(0x20, 0x7F)) | set(range(0xA0, 0x180)) | set(range(0x370, 0x400)) | set(range(0x400, 0x460))
    for hi in range(0xA1, 0xFF):
        for lo in range(0xA1, 0xFF):
            for codec in ("gb2312", "big5"):
                if codec == "big5" and not 0xA4 <= hi <= 0xC6:
                    continue
                try:
                    chars.add(ord(bytes([hi, lo]).decode(codec)))
                except (UnicodeDecodeError, TypeError):
                    pass
        if 0xA4 <= hi <= 0xC6:
            for lo in range(0x40, 0x7F):
                try:
                    chars.add(ord(bytes([hi, lo]).decode("big5")))
                except (UnicodeDecodeError, TypeError):
                    pass
    for a, b in ((0x2000, 0x2BFF), (0x3000, 0x33FF), (0xFE10, 0xFE6F), (0xFF00, 0xFFEF)):
        chars |= set(range(a, b + 1))
    # 现代汉语里常见但 GB 2312 没有的字
    chars |= {ord(c) for c in "镕喆堃瞭玥昇淼犇骉赟翀旸祎珺琎晞玹彧甯瑄沄頔陞垚煊炜嘅嘢啲咗嚟喺嗰冇佢哋咁揾攞睇諗瞓"}
    return chars

def make_subset(src, dst):
    font = TTFont(src)
    opt = subset.Options()
    opt.layout_features = ["ccmp", "locl", "liga", "kern", "mark", "mkmk"]
    opt.name_IDs = ["*"]
    opt.name_languages = ["*"]
    opt.notdef_outline = True
    opt.hinting = False
    opt.drop_tables += ["DSIG", "VORG", "vhea", "vmtx"]
    s = subset.Subsetter(opt)
    s.populate(unicodes=common_han())
    s.subset(font)
    font.save(dst)

def main():
    os.makedirs(OUT, exist_ok=True)
    expo = os.path.join(NM, "@expo-google-fonts")
    copy = {
        "NotoSerifSC-Regular.ttf": f"{expo}/noto-serif-sc/400Regular/NotoSerifSC_400Regular.ttf",
        "NotoEmoji-Regular.ttf": f"{expo}/noto-emoji/400Regular/NotoEmoji_400Regular.ttf",
        "JetBrainsMono-Regular.ttf": f"{expo}/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf",
        "JetBrainsMono-Bold.ttf": f"{expo}/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf",
        "JetBrainsMono-Italic.ttf": f"{expo}/jetbrains-mono/400Regular_Italic/JetBrainsMono_400Regular_Italic.ttf",
        "NewCMMath-Regular.otf": f"{CARGO}/NewCMMath-Regular.otf",
    }
    for name in ("400Regular", "400Regular_Italic", "600SemiBold", "600SemiBold_Italic"):
        label = {"400Regular": "Regular", "400Regular_Italic": "Italic", "600SemiBold": "SemiBold", "600SemiBold_Italic": "SemiBoldItalic"}[name]
        copy[f"SourceSerif4-{label}.ttf"] = f"{expo}/source-serif-4/{name}/SourceSerif4_{name}.ttf"
    for label in ("Regular", "Italic", "Bold", "BoldItalic"):
        copy[f"LibertinusSerif-{label}.otf"] = f"{CARGO}/LibertinusSerif-{label}.otf"
    for dst, src in copy.items():
        shutil.copyfile(src, os.path.join(OUT, dst))
    make_subset(f"{expo}/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf", f"{OUT}/NotoSansSC-Regular.ttf")
    make_subset(f"{expo}/noto-sans-sc/700Bold/NotoSansSC_700Bold.ttf", f"{OUT}/NotoSansSC-Bold.ttf")
    make_subset(f"{NM}/@fontpkg/lxgw-wen-kai-gb/LXGWWenKaiGB-Regular.ttf", f"{OUT}/LXGWWenKaiGB-Regular.ttf")
    total = 0
    for f in sorted(os.listdir(OUT)):
        size = os.path.getsize(os.path.join(OUT, f))
        total += size
        print(f"{size/1e6:7.2f} MB  {f}")
    print(f"{total/1e6:7.2f} MB  合计")

if __name__ == "__main__":
    sys.exit(main())
