"""
Cuts Gowun Batang (SIL OFL 1.1, npm package @fontsource/gowun-batang) down to the characters this piece shows.

  $env:UV_CACHE_DIR="$env:USERPROFILE\\.cache\\uv"
  uv run --no-project --with fonttools --with brotli python tools/fonts/subset.py

Reads index.html and src/**/*.ts (without src/dev) and writes
  public/fonts/gowun-batang.woff2   Latin and Hangul in one small file
  public/fonts/OFL.txt              the licence that has to travel with it
  tools/fonts/glyphs.txt            what the file covers; tests/ui.test.ts compares it with the texts in the source
Run it again whenever a text gains a new syllable.
"""

import re
import shutil
import tempfile
from pathlib import Path

from fontTools import merge, subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
PKG = ROOT / "node_modules/@fontsource/gowun-batang"
OUT = ROOT / "public/fonts"
HANGUL = re.compile("[\u3131-\u318e\uac00-\ud7a3]")
LATIN = "".join(map(chr, range(0x20, 0x7F))) + "\u00a0·×–—‘’“”…"
# notices that are always there, wherever their text ends up being kept
ALWAYS = "이 밖으로 나가는 건 위험하다... 남의 집에는 들어갈 수 없다. 그림을 터치해보세요."


def used() -> str:
    """Every Hangul character in the page and the program."""
    files = [ROOT / "index.html", *(p for p in (ROOT / "src").rglob("*.ts") if "dev" not in p.parts)]
    found = set(HANGUL.findall(ALWAYS))
    for p in files:
        found.update(HANGUL.findall(p.read_text(encoding="utf-8")))
    return "".join(sorted(found))


def cut(name: str, text: str, to: Path) -> str:
    o = subset.Options()
    o.layout_features = ["kern", "liga", "ccmp", "mark"]
    o.hinting = False
    o.drop_tables += ["vhea", "vmtx", "gasp"]
    font = subset.load_font(str(PKG / "files" / name), o)
    font.flavor = None
    s = subset.Subsetter(o)
    s.populate(text=text)
    s.subset(font)
    font.save(str(to))
    return str(to)


def main() -> None:
    hangul = used()
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        parts = [
            cut("gowun-batang-latin-400-normal.woff2", LATIN, Path(d) / "latin.ttf"),
            cut("gowun-batang-korean-400-normal.woff2", hangul, Path(d) / "hangul.ttf"),
        ]
        font = merge.Merger().merge(parts)
    font.flavor = "woff2"
    file = OUT / "gowun-batang.woff2"
    font.save(str(file))
    shutil.copyfile(PKG / "LICENSE", OUT / "OFL.txt")
    (ROOT / "tools/fonts/glyphs.txt").write_text(hangul + "\n", encoding="utf-8", newline="\n")
    have = TTFont(str(file)).getBestCmap()
    missing = [c for c in LATIN + hangul if ord(c) not in have]
    print(f"{file.name}: {file.stat().st_size / 1024:.1f} KB, {len(hangul)} Hangul, {len(have)} characters, missing: {missing or 'none'}")


if __name__ == "__main__":
    main()
