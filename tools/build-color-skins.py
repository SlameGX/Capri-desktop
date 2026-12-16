#!/usr/bin/env python3
"""
Generate Miyori Desktop color skin asset packs under assets/miyori/skins/<id>/.

Uses skin-preserving multi-zone colorization so Miyori's natural peach skin,
blush, mouth, sclera, and crisp anime lineart remain untouched while hair,
eyes/metallic accents, dark outfit (jacket, skirt, stockings, boots), and
cream trim/shirt are cleanly recolored across all 18 assets (5 sprites, 8 faces,
5 cut-ins) with zero pixel alignment drift for miyoriRig().
"""

import os
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / 'assets' / 'miyori'
OUT_ROOT = SRC_DIR / 'skins'

ASSETS = [
    # Full-body sprites (540x960)
    ('sprite-front.png', 'sprite'),
    ('sprite-left.png', 'sprite'),
    ('sprite-right.png', 'sprite'),
    ('sprite-left-body.png', 'sprite'),
    ('sprite-right-body.png', 'sprite'),
    ('sprite-left-arm.png', 'sprite'),
    ('sprite-right-arm.png', 'sprite'),
    # Chat / panel faces (384x384)
    ('face-aside.png', 'face'),
    ('face-calm.png', 'face'),
    ('face-default.png', 'face'),
    ('face-laugh.png', 'face'),
    ('face-look.png', 'face'),
    ('face-many.png', 'face'),
    ('face-smug.png', 'face'),
    ('face-wide.png', 'face'),
    # Cut-in strips (720x480)
    ('cutin-eyes.png', 'cutin_eyes'),
    ('cutin-grin.png', 'cutin'),
    ('cutin-laugh.png', 'cutin'),
    ('cutin-look.png', 'cutin'),
    ('cutin-many.png', 'cutin'),
]

PALETTES = {
    'sakura': {
        'hair':   {'h': 340, 's': 0.43, 'v_scale': 1.32, 'v_lift': 0.08, 'h_hi_shift': 8.0},
        'accent': {'h': 338, 's_mul': 1.35, 's_add': 0.16, 'v_scale': 1.06, 'h_hi_shift': 10.0},
        'outfit': {'h': 325, 's': 0.44, 'v_scale': 1.28, 'v_lift': 0.03},
        'trim':   {'h': 342, 's': 0.10, 'v_scale': 1.03},
    },
    'crimson': {
        'hair':   {'h': 354, 's': 0.62, 'v_scale': 1.12, 'v_lift': 0.00, 'h_hi_shift': 6.0},
        'accent': {'h': 355, 's_mul': 1.45, 's_add': 0.20, 'v_scale': 1.06, 'h_hi_shift': 14.0},
        'outfit': {'h': 352, 's': 0.56, 'v_scale': 1.30, 'v_lift': 0.02},
        'trim':   {'h': 20,  's': 0.10, 'v_scale': 1.03},
    },
    'midnight': {
        'hair':   {'h': 224, 's': 0.44, 'v_scale': 1.12, 'v_lift': 0.02, 'h_hi_shift': -10.0},
        'accent': {'h': 212, 's_mul': 1.40, 's_add': 0.20, 'v_scale': 1.10, 'h_hi_shift': -16.0},
        'outfit': {'h': 225, 's': 0.56, 'v_scale': 1.28, 'v_lift': 0.02},
        'trim':   {'h': 212, 's': 0.10, 'v_scale': 1.03},
    },
    'emerald': {
        'hair':   {'h': 158, 's': 0.44, 'v_scale': 1.18, 'v_lift': 0.02, 'h_hi_shift': -8.0},
        'accent': {'h': 150, 's_mul': 1.42, 's_add': 0.20, 'v_scale': 1.08, 'h_hi_shift': -12.0},
        'outfit': {'h': 164, 's': 0.50, 'v_scale': 1.26, 'v_lift': 0.02},
        'trim':   {'h': 154, 's': 0.09, 'v_scale': 1.03},
    },
    'amethyst': {
        'hair':   {'h': 268, 's': 0.42, 'v_scale': 1.22, 'v_lift': 0.04, 'h_hi_shift': 12.0},
        'accent': {'h': 276, 's_mul': 1.42, 's_add': 0.20, 'v_scale': 1.08, 'h_hi_shift': 16.0},
        'outfit': {'h': 264, 's': 0.48, 'v_scale': 1.26, 'v_lift': 0.02},
        'trim':   {'h': 272, 's': 0.10, 'v_scale': 1.03},
    },
    'frost': {
        'hair':   {'h': 214, 's': 0.15, 'v_scale': 1.46, 'v_lift': 0.12, 'h_hi_shift': -8.0},
        'accent': {'h': 196, 's_mul': 1.45, 's_add': 0.22, 'v_scale': 1.10, 'h_hi_shift': -10.0},
        'outfit': {'h': 210, 's': 0.42, 'v_scale': 1.62, 'v_lift': 0.07},
        'trim':   {'h': 202, 's': 0.06, 'v_scale': 1.05},
    },
    'sunset': {
        'hair':   {'h': 22,  's': 0.62, 'v_scale': 1.22, 'v_lift': 0.03, 'h_hi_shift': 10.0},
        'accent': {'h': 28,  's_mul': 1.45, 's_add': 0.20, 'v_scale': 1.08, 'h_hi_shift': 12.0},
        'outfit': {'h': 18,  's': 0.50, 'v_scale': 1.24, 'v_lift': 0.02},
        'trim':   {'h': 32,  's': 0.12, 'v_scale': 1.03},
    },
    'cyber': {
        'hair':   {'h': 188, 's': 0.54, 'v_scale': 1.20, 'v_lift': 0.03, 'h_hi_shift': -8.0},
        'accent': {'h': 184, 's_mul': 1.50, 's_add': 0.24, 'v_scale': 1.12, 'h_hi_shift': -8.0},
        'outfit': {'h': 196, 's': 0.54, 'v_scale': 1.22, 'v_lift': 0.02},
        'trim':   {'h': 186, 's': 0.11, 'v_scale': 1.04},
    },
    'rose': {
        'hair':   {'h': 8,   's': 0.42, 'v_scale': 1.28, 'v_lift': 0.06, 'h_hi_shift': 12.0},
        'accent': {'h': 10,  's_mul': 1.38, 's_add': 0.16, 'v_scale': 1.08, 'h_hi_shift': 16.0},
        'outfit': {'h': 350, 's': 0.36, 'v_scale': 1.24, 'v_lift': 0.03},
        'trim':   {'h': 16,  's': 0.10, 'v_scale': 1.03},
    },
    'starlight': {
        'hair':   {'h': 40,  's': 0.46, 'v_scale': 1.38, 'v_lift': 0.08, 'h_hi_shift': 6.0},
        'accent': {'h': 45,  's_mul': 1.45, 's_add': 0.18, 'v_scale': 1.10, 'h_hi_shift': 5.0},
        'outfit': {'h': 38,  's': 0.28, 'v_scale': 1.12, 'v_lift': 0.01},
        'trim':   {'h': 46,  's': 0.16, 'v_scale': 1.04},
    },
}


def rgb_to_hsv_np(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    v = maxc
    deltac = maxc - minc
    s = np.where(maxc > 1e-6, deltac / np.maximum(maxc, 1e-6), 0.0)
    h = np.zeros_like(maxc)
    mask = deltac > 1e-6
    rmask = mask & (maxc == r)
    gmask = mask & (maxc == g) & (~rmask)
    bmask = mask & (maxc == b) & (~rmask) & (~gmask)
    h[rmask] = ((g[rmask] - b[rmask]) / deltac[rmask]) % 6.0
    h[gmask] = ((b[gmask] - r[gmask]) / deltac[gmask]) + 2.0
    h[bmask] = ((r[bmask] - g[bmask]) / deltac[bmask]) + 4.0
    h = (h / 6.0) % 1.0
    return h * 360.0, s, v


def hsv_to_rgb_np(h_deg, s, v):
    h = (h_deg % 360.0) / 60.0
    c = v * s
    x = c * (1.0 - np.abs((h % 2.0) - 1.0))
    m = v - c
    zeros = np.zeros_like(h)
    hi = np.floor(h).astype(np.int32) % 6
    r = np.select([hi == 0, hi == 1, hi == 2, hi == 3, hi == 4, hi == 5], [c, x, zeros, zeros, x, c]) + m
    g = np.select([hi == 0, hi == 1, hi == 2, hi == 3, hi == 4, hi == 5], [x, c, c, x, zeros, zeros]) + m
    b = np.select([hi == 0, hi == 1, hi == 2, hi == 3, hi == 4, hi == 5], [zeros, zeros, x, c, c, x]) + m
    return np.stack([r, g, b], axis=-1)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def blur_mask(m, radius=1.0):
    if radius <= 0:
        return m
    img = Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8), mode='L')
    img = img.filter(ImageFilter.GaussianBlur(radius=radius))
    return np.asarray(img, dtype=np.float32) / 255.0


def compute_zone_masks(rgb, alpha, kind):
    """Compute smooth, skin-preserving segmentation masks once per source image."""
    H, _W = alpha.shape
    h, s, v = rgb_to_hsv_np(rgb)
    lum = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]

    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    if kind == 'sprite':
        hair_y_gate = 1.0 - smoothstep(0.245, 0.285, yy)
        iris_radius = 5.0
        hair_dilate = 5.0
        skin_radius = 4.0
        trim_dilate = 8.0
    elif kind == 'cutin_eyes':
        hair_y_gate = np.ones((H, 1), dtype=np.float32)
        iris_radius = 28.0
        hair_dilate = 12.0
        skin_radius = 9.0
        trim_dilate = 0.0
    elif kind == 'face':
        hair_y_gate = np.ones((H, 1), dtype=np.float32)
        iris_radius = 12.0
        hair_dilate = 7.0
        skin_radius = 5.5
        trim_dilate = 8.0
    else:  # cutin
        hair_y_gate = np.ones((H, 1), dtype=np.float32)
        iris_radius = 16.0
        hair_dilate = 9.0
        skin_radius = 6.5
        trim_dilate = 10.0

    # 1. SKIN, BLUSH, EAR, MOUTH & WHITE SCLERA PROTECTION MASK
    hue_is_peach = np.clip((1.0 - smoothstep(30.5, 33.0, h)) + smoothstep(338.0, 345.0, h), 0.0, 1.0)
    hue_is_pink = np.clip((1.0 - smoothstep(20.0, 23.5, h)) + smoothstep(336.0, 344.0, h), 0.0, 1.0)

    skin_bright = hue_is_peach * smoothstep(0.845, 0.90, v) * smoothstep(0.04, 0.10, s)
    mouth_pink = hue_is_pink * smoothstep(0.60, 0.72, v) * smoothstep(0.24, 0.36, s)
    white_eye = smoothstep(0.90, 0.955, v) * (1.0 - smoothstep(0.05, 0.11, s))

    skin_near = blur_mask(np.clip(skin_bright + mouth_pink, 0, 1), radius=skin_radius)
    skin_shadow = hue_is_pink * smoothstep(0.66, 0.76, v) * smoothstep(0.18, 0.28, s) * smoothstep(0.08, 0.24, skin_near)
    skin_soft_edge = (
        np.clip((1.0 - smoothstep(27.0, 30.0, h)) + smoothstep(340.0, 346.0, h), 0.0, 1.0)
        * smoothstep(0.79, 0.86, v)
        * smoothstep(0.10, 0.20, s)
        * smoothstep(0.14, 0.32, skin_near)
    )
    skin_w = np.clip(np.maximum.reduce([skin_bright, mouth_pink, skin_shadow, skin_soft_edge, white_eye]), 0.0, 1.0)
    skin_w = np.clip(blur_mask(skin_w, 0.5), 0.0, 1.0)

    # 2. GOLD / EYE IRIS / HARDWARE ACCENT MASK
    hue_gold = smoothstep(26.5, 32.5, h) * (1.0 - smoothstep(52.0, 62.0, h))
    accent_core = hue_gold * smoothstep(0.30, 0.42, s) * smoothstep(0.32, 0.46, v) * (1.0 - skin_w * 0.95)
    accent_near = blur_mask(accent_core, radius=iris_radius)
    hue_iris_upper = smoothstep(14.0, 22.0, h) * (1.0 - smoothstep(50.0, 58.0, h))
    iris_upper = (
        hue_iris_upper
        * smoothstep(0.28, 0.40, s)
        * smoothstep(0.14, 0.25, v) * (1.0 - smoothstep(0.75, 0.88, v))
        * smoothstep(0.015, 0.08, accent_near)
        * (1.0 - skin_w)
    )
    iris_glow = (
        hue_gold
        * smoothstep(0.16, 0.30, s)
        * smoothstep(0.65, 0.82, v)
        * smoothstep(0.06, 0.20, accent_near)
        * (1.0 - skin_w * 0.8)
    )
    accent_w = np.clip(np.maximum.reduce([accent_core, iris_upper, iris_glow]), 0.0, 1.0)
    accent_w = np.clip(blur_mask(accent_w, 0.5), 0.0, 1.0) * (1.0 - skin_w * 0.92)

    # 3. HAIR MASK
    hue_hair_wide = np.clip((1.0 - smoothstep(33.5, 40.0, h)) + smoothstep(338.0, 348.0, h), 0.0, 1.0)
    sat_hair = smoothstep(0.09, 0.16, s) * (1.0 - smoothstep(0.37, 0.46, s))
    val_hair = smoothstep(0.28, 0.39, v) * (1.0 - smoothstep(0.84, 0.91, v))
    not_cream_trim = 1.0 - (smoothstep(32.5, 36.5, h) * smoothstep(0.72, 0.82, v))
    hair_core = hue_hair_wide * sat_hair * val_hair * not_cream_trim * hair_y_gate * (1.0 - skin_w) * (1.0 - accent_w)

    hair_near = blur_mask(hair_core, radius=hair_dilate)
    hair_shine = (
        hue_hair_wide
        * (1.0 - smoothstep(0.35, 0.44, s))
        * smoothstep(0.54, 0.68, v) * (1.0 - smoothstep(0.93, 0.99, v))
        * smoothstep(0.07, 0.22, hair_near)
        * not_cream_trim * hair_y_gate * (1.0 - skin_w) * (1.0 - accent_w)
    )
    hair_tips = (
        (1.0 - smoothstep(0.36, 0.46, s))
        * smoothstep(0.18, 0.30, v) * (1.0 - smoothstep(0.85, 0.92, v))
        * smoothstep(0.07, 0.22, hair_near)
        * not_cream_trim * hair_y_gate * (1.0 - skin_w) * (1.0 - accent_w)
    )
    hair_w = np.clip(np.maximum.reduce([hair_core, hair_shine, hair_tips]), 0.0, 1.0)
    hair_w = np.clip(blur_mask(hair_w, 0.65), 0.0, 1.0) * (1.0 - skin_w) * (1.0 - accent_w)

    # 4. CREAM TRIM, STRAPS, SOLES & INNER SHIRT MASK
    hue_trim = smoothstep(31.5, 35.5, h) * (1.0 - smoothstep(48.0, 56.0, h))
    trim_core = (
        hue_trim
        * smoothstep(0.05, 0.11, s) * (1.0 - smoothstep(0.30, 0.39, s))
        * smoothstep(0.52, 0.64, v)
        * (1.0 - skin_w) * (1.0 - hair_w) * (1.0 - accent_w)
    )
    # Include shadowed cream folds directly adjacent to lit cream shirt/stripes/soles (strictly outside skin & hair)
    if trim_dilate > 0:
        trim_near = blur_mask(trim_core, radius=trim_dilate)
        trim_shadow = (
            smoothstep(22.0, 27.0, h) * (1.0 - smoothstep(48.0, 56.0, h))
            * smoothstep(0.04, 0.10, s) * (1.0 - smoothstep(0.30, 0.38, s))
            * smoothstep(0.46, 0.58, v) * (1.0 - smoothstep(0.86, 0.94, v))
            * smoothstep(0.10, 0.26, trim_near)
            * (1.0 - skin_w) * (1.0 - hair_w) * (1.0 - accent_w)
        )
        trim_w = np.clip(np.maximum(trim_core, trim_shadow), 0.0, 1.0)
    else:
        trim_w = trim_core

    # 5. DARK OUTFIT MASK (Jacket, Skirt, Stockings, Boots — excludes deep black ink lineart)
    outfit_v = smoothstep(0.10, 0.15, v) * (1.0 - smoothstep(0.48, 0.58, v))
    outfit_s = 1.0 - smoothstep(0.32, 0.42, s)
    outfit_w = outfit_v * outfit_s * (1.0 - skin_w) * (1.0 - hair_w) * (1.0 - accent_w) * (1.0 - trim_w)

    # Normalize overlapping non-skin weights
    w_sum = hair_w + accent_w + trim_w + outfit_w
    scale = np.where(w_sum > 1.0, 1.0 / np.maximum(w_sum, 1e-6), 1.0)
    return {
        'h': h, 's': s, 'v': v, 'lum': lum,
        'hair_w': hair_w * scale,
        'accent_w': accent_w * scale,
        'trim_w': trim_w * scale,
        'outfit_w': outfit_w * scale,
    }


def apply_palette(rgb, alpha, masks, palette):
    h, s, v, lum = masks['h'], masks['s'], masks['v'], masks['lum']
    hair_w = masks['hair_w']
    accent_w = masks['accent_w']
    trim_w = masks['trim_w']
    outfit_w = masks['outfit_w']

    out = rgb.copy()

    if 'hair' in palette:
        hp = palette['hair']
        cur_v = np.clip(lum * hp.get('v_scale', 1.15) + hp.get('v_lift', 0.0), 0.0, 1.0)
        s_mod = hp['s'] * (1.0 - 0.55 * smoothstep(0.72, 1.0, cur_v)) * (0.58 + 0.42 * smoothstep(0.10, 0.38, cur_v))
        h_shift = hp.get('h_hi_shift', 0.0) * smoothstep(0.45, 0.85, cur_v)
        col = hsv_to_rgb_np(np.full_like(h, hp['h']) + h_shift, np.clip(s_mod, 0.0, 1.0), cur_v)
        out = out * (1.0 - hair_w[..., None]) + col * hair_w[..., None]

    if 'accent' in palette:
        ap = palette['accent']
        acc_s = np.clip(s * ap.get('s_mul', 1.35) + ap.get('s_add', 0.14), 0.0, 1.0) * (1.0 - 0.50 * smoothstep(0.84, 1.0, v))
        acc_v = np.clip(v * ap.get('v_scale', 1.06) + ap.get('v_lift', 0.0), 0.0, 1.0)
        acc_h = np.full_like(h, ap['h']) + ap.get('h_hi_shift', 0.0) * smoothstep(0.55, 0.92, v)
        acc_col = hsv_to_rgb_np(acc_h, acc_s, acc_v)
        out = out * (1.0 - accent_w[..., None]) + acc_col * accent_w[..., None]

    if 'outfit' in palette:
        op = palette['outfit']
        o_v = np.clip(lum * op.get('v_scale', 1.28) + op.get('v_lift', 0.02), 0.0, 1.0)
        o_s = op['s'] * (0.45 + 0.55 * smoothstep(0.12, 0.34, lum))
        outfit_col = hsv_to_rgb_np(np.full_like(h, op['h']), np.clip(o_s, 0.0, 1.0), o_v)
        out = out * (1.0 - outfit_w[..., None]) + outfit_col * outfit_w[..., None]

    if 'trim' in palette:
        tp = palette['trim']
        t_v = np.clip(v * tp.get('v_scale', 1.03) + tp.get('v_lift', 0.0), 0.0, 1.0)
        t_s = np.clip(tp['s'] * (0.6 + 0.4 * smoothstep(0.65, 0.95, v)), 0.0, 1.0)
        trim_col = hsv_to_rgb_np(np.full_like(h, tp['h']), t_s, t_v)
        out = out * (1.0 - trim_w[..., None]) + trim_col * trim_w[..., None]

    out_rgba = np.concatenate([np.clip(out, 0.0, 1.0), alpha[..., None]], axis=-1)
    return Image.fromarray((out_rgba * 255.0 + 0.5).astype(np.uint8), mode='RGBA')


def main():
    selected = sys.argv[1:] or list(PALETTES.keys())
    for key in selected:
        if key not in PALETTES:
            raise SystemExit(f'Unknown skin palette: {key}')
        (OUT_ROOT / key).mkdir(parents=True, exist_ok=True)

    total_files = 0
    for filename, kind in ASSETS:
        src_path = SRC_DIR / filename
        if not src_path.exists():
            raise SystemExit(f'Missing source asset: {src_path}')
        im = Image.open(src_path).convert('RGBA')
        arr = np.asarray(im, dtype=np.float32) / 255.0
        rgb = arr[..., :3]
        alpha = arr[..., 3]
        masks = compute_zone_masks(rgb, alpha, kind)
        out_name = Path(filename).with_suffix('.webp').name

        for key in selected:
            out_img = apply_palette(rgb, alpha, masks, PALETTES[key])
            out_path = OUT_ROOT / key / out_name
            out_img.save(out_path, format='WEBP', quality=92, method=4)
            total_files += 1
        print(f'[ok] {filename} -> {len(selected)} color skins')

    total_bytes = sum(p.stat().st_size for key in selected for p in (OUT_ROOT / key).glob('*.webp'))
    print(f'Generated {total_files} files across {len(selected)} skins ({total_bytes / (1024 * 1024):.2f} MB total).')


if __name__ == '__main__':
    main()
