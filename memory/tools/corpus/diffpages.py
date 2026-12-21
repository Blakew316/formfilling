"""Pixel difference between the original form and its flattened copy, page by page (both rendered by poppler at
72 dpi, gray). Large differences mean the flattened page lost or gained something. Run with python3 -I.
usage: diffpages.py <corpus_dir> <slug>"""
import glob, os, re, subprocess, sys, tempfile
import numpy as np
from PIL import Image
C, s = sys.argv[1], sys.argv[2]
with tempfile.TemporaryDirectory(dir=f'{C}/work') as t:
    subprocess.run(['pdftoppm', '-r', '72', '-gray', '-png', f'{C}/raw/{s}/form.pdf', f'{t}/o'], stderr=subprocess.DEVNULL)
    subprocess.run(['pdftoppm', '-r', '72', '-gray', '-png', f'{C}/flat/{s}.pdf', f'{t}/f'], stderr=subprocess.DEVNULL)
    key = lambda p: int(re.search(r'-(\d+)\.png$', p).group(1))
    os_, fs = sorted(glob.glob(f'{t}/o-*.png'), key=key), sorted(glob.glob(f'{t}/f-*.png'), key=key)
    out = []
    for a, b in zip(os_, fs):
        A, B = np.asarray(Image.open(a), dtype=np.int16), np.asarray(Image.open(b), dtype=np.int16)
        if A.shape != B.shape:
            out.append('shape'); continue
        d = np.abs(A - B) > 60
        out.append(f'{d.mean() * 100:.2f}%')
    print(s, len(os_), len(fs), ' '.join(out))
