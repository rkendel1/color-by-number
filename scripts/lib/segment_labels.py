"""Region maps from external packages, for the conversion comparison. No photo data lives here.

usage: segment_labels.py <method> <in.png> <out.png> '<json params>'
Writes an RGBA PNG whose R,G channels hold a uint16 region id per pixel (id = R + 256*G).
methods: vtracer (watershed or color-cluster, cutout), felzenszwalb (scikit-image)
"""
import json, re, sys
import numpy as np
from PIL import Image

method, src, dst, params = sys.argv[1], sys.argv[2], sys.argv[3], json.loads(sys.argv[4] if len(sys.argv) > 4 else "{}")
img = Image.open(src).convert("RGB")
w, h = img.size
rgb = np.asarray(img)

def tokens(d):
    for m in re.finditer(r"([MmLlHhVvZz])|(-?\d*\.?\d+(?:e-?\d+)?)", d):
        yield m.group(1) or float(m.group(2))

def rings(d):
    """Subpaths of an SVG path made of straight segments (VTracer polygon mode), as lists of (x, y)."""
    out, cur, x, y, cmd, nums = [], [], 0.0, 0.0, None, []
    def flush():
        nonlocal cur
        if len(cur) >= 3: out.append(cur)
        cur = []
    def apply(cmd, n):
        nonlocal x, y
        if cmd in "Mm": x, y = (n[0], n[1]) if cmd == "M" else (x + n[0], y + n[1])
        elif cmd in "Ll": x, y = (n[0], n[1]) if cmd == "L" else (x + n[0], y + n[1])
        elif cmd == "H": x = n[0]
        elif cmd == "h": x += n[0]
        elif cmd == "V": y = n[0]
        elif cmd == "v": y += n[0]
        cur.append((x, y))
    need = {"M": 2, "m": 2, "L": 2, "l": 2, "H": 1, "h": 1, "V": 1, "v": 1}
    for t in tokens(d):
        if isinstance(t, str):
            if t in "Zz": flush(); cmd = None
            else:
                if t in "Mm": flush()
                cmd, nums = t, []
            continue
        nums.append(t)
        if cmd and len(nums) == need[cmd]:
            apply(cmd, nums); nums = []
            if cmd == "M": cmd = "L"
            elif cmd == "m": cmd = "l"
    flush()
    return out

if method == "vtracer":
    import vtracer, tempfile, os
    cfg = vtracer.Config(**params)
    svg = cfg.convert_bytes(open(src, "rb").read(), format="png")
    from skimage.draw import polygon as skpoly
    labels = np.zeros((h, w), dtype=np.int64)
    n = 0
    for m in re.finditer(r"<path\b([^>]*)>", svg):
        attrs = m.group(1)
        d = re.search(r'\bd="([^"]*)"', attrs).group(1)
        t = re.search(r'translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)', attrs)
        dx, dy = (float(t.group(1)), float(t.group(2))) if t else (0.0, 0.0)
        mask = np.zeros((h, w), dtype=bool)
        for ring in rings(d):  # even-odd: later rings (holes) cut earlier ones out
            xs = np.array([p[0] + dx for p in ring]); ys = np.array([p[1] + dy for p in ring])
            rr, cc = skpoly(ys, xs, (h, w))
            mask[rr, cc] ^= True
        n += 1
        labels[mask] = n
elif method == "felzenszwalb":
    from skimage.segmentation import felzenszwalb
    labels = felzenszwalb(rgb, **params)
else:
    raise SystemExit(f"unknown method {method}")

labels = labels.astype(np.uint32)
out = np.zeros((h, w, 4), dtype=np.uint8)
out[..., 0] = labels & 255
out[..., 1] = (labels >> 8) & 255
out[..., 3] = 255
Image.fromarray(out, "RGBA").save(dst)
print(int(labels.max()) + 1)
