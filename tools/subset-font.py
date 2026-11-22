"""Subsets Jason Handwriting to the characters the game actually uses.

usage: python tools/subset-font.py <JasonHandwriting1-Medium.ttf> <JasonHandwriting1-SemiBold.ttf>
Re-run after adding new UI text, or those characters fall back to a system font.
"""
import pathlib
import string
import sys

from fontTools import subset

ROOT = pathlib.Path('src')
text = set(string.printable) | set('×·—…⋯◀▶●「」，。、！？：；（）')
for f in ROOT.rglob('*'):
    if f.suffix in ('.ts', '.tsx'):
        text |= {c for c in f.read_text(encoding='utf8') if ord(c) > 127}

out = pathlib.Path('public/assets/fonts')
out.mkdir(parents=True, exist_ok=True)
for src, weight in zip(sys.argv[1:3], (500, 700)):
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['kern', 'liga', 'palt']
    opts.hinting = False
    font = subset.load_font(src, opts)
    s = subset.Subsetter(opts)
    s.populate(text=''.join(sorted(text)))
    s.subset(font)
    dest = out / f'tideline-hand-{weight}.woff2'
    subset.save_font(font, str(dest), opts)
    print(dest, dest.stat().st_size // 1024, 'KB', len(text), 'chars')
