#!/usr/bin/env python3
"""
Extract pixel-clean isolated side-profile arm sprites (sprite-left-arm.png and
sprite-right-arm.png) from assets/miyori/sprite-left.png and sprite-right.png.

Eliminates all adjacent jacket hem, zipper pocket, pleated skirt, and thigh
pixels so side-profile arm swings and climbing animations have zero clothing
bleed-through.
"""

from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
MIYORI_DIR = ROOT / 'assets' / 'miyori'


def make_poly_mask(size, pts):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return np.asarray(m, dtype=np.float32) / 255.0


def extract_arm(src_path, sleeve_poly, cuff_y_cut, skirt_hem_y, hand_upper_poly, finger_tip_polys):
    im = Image.open(src_path).convert('RGBA')
    W, H = im.size
    arr = np.asarray(im, dtype=np.float32) / 255.0
    rgb = arr[..., :3]
    alpha = arr[..., 3]

    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    v = np.maximum(np.maximum(r, g), b)
    # Warm peach hand skin (excludes dark charcoal pleated skirt & gaps between fingers)
    is_skin = (r > 0.48) & (r >= g - 0.02) & (g >= b - 0.02) & (v > 0.46) & (alpha > 0.2)

    # 1. Crisp traced sleeve + cuff polygon
    sleeve_m = make_poly_mask((W, H), sleeve_poly)

    # 2. Upper hand (wrist, palm, thumb, upper fingers over dark skirt):
    #    skin + 1px ink outline dilation clipped strictly to hand_upper_poly & y <= skirt_hem_y
    y_grid = np.arange(H)[:, None]
    upper_poly_m = make_poly_mask((W, H), hand_upper_poly)
    upper_zone = (y_grid >= cuff_y_cut) & (y_grid <= skirt_hem_y) & (upper_poly_m > 0.5)
    skin_upper = (is_skin & upper_zone).astype(np.uint8) * 255
    # 3x3 MaxFilter = 1px outline around skin (keeps crisp anime ink line, zero skirt bleed)
    skin_dil = Image.fromarray(skin_upper, mode='L').filter(ImageFilter.MaxFilter(3))
    upper_hand_m = np.where(upper_zone, np.asarray(skin_dil, dtype=np.float32) / 255.0, 0.0)

    # 3. Fingertips extending below skirt hem over bare thigh: exact per-finger polygons
    tips_m = np.zeros((H, W), dtype=np.float32)
    for fp in finger_tip_polys:
        tips_m = np.maximum(tips_m, make_poly_mask((W, H), fp))
    # Intersect with y >= skirt_hem_y - 2 so they seamlessly join upper_hand_m
    lower_hand_m = np.where(y_grid >= skirt_hem_y - 2, tips_m, 0.0)

    comb = np.maximum(sleeve_m, np.maximum(upper_hand_m, lower_hand_m))

    # Subtle 0.5px anti-aliased edge smoothing
    comb_img = Image.fromarray((np.clip(comb, 0, 1) * 255).astype(np.uint8), mode='L')
    comb_img = comb_img.filter(ImageFilter.GaussianBlur(radius=0.5))
    comb_aa = np.clip((np.asarray(comb_img, dtype=np.float32) / 255.0 - 0.14) / 0.72, 0.0, 1.0)

    out_rgba = arr.copy()
    out_rgba[..., 3] = alpha * comb_aa
    out_rgba[out_rgba[..., 3] < 0.005, :3] = 0.0
    return Image.fromarray((np.clip(out_rgba, 0, 1) * 255.0 + 0.5).astype(np.uint8), mode='RGBA')


# Traced on 540x960 assets/miyori/sprite-left.png (shoulder dome covers armless body socket up to y=236)
LEFT_SLEEVE = [
    (271, 282), (274, 264), (279, 248), (288, 239), (298, 235), (308, 236), (317, 244), (323, 258), (327, 280),
    (329, 300), (330, 325), (329, 355), (329, 385), (330, 415), (330, 434),
    (326, 444), (320, 452), (316, 458), (313, 463),
    (313, 474), (310, 483), (303, 484),
    (292, 479), (279, 479), (273, 483), (269, 478),
    (269, 460), (268, 454),
    (264, 444), (260, 434), (260, 422), (265, 405), (268, 394),
    (269, 375), (269, 355), (270, 330), (269, 305),
]

LEFT_HAND_UPPER = [
    (274, 477), (304, 477), (309, 500), (310, 524), (307, 530),
    (278, 530), (266, 525), (267, 505), (270, 490),
]

LEFT_FINGER_TIPS = [
    # Index finger tip
    [(281, 527), (289, 527), (289, 544), (286, 547), (283, 545), (281, 538)],
    # Middle finger tip
    [(290, 527), (298, 527), (298, 546), (295, 550), (292, 549), (290, 542)],
    # Ring finger tip
    [(298, 527), (305, 527), (303, 541), (300, 545), (298, 543)],
]

# Traced on 540x960 assets/miyori/sprite-right.png (shoulder dome covers armless body socket up to y=236)
RIGHT_SLEEVE = [
    (277, 282), (274, 264), (268, 248), (259, 239), (249, 235), (239, 236), (230, 244), (224, 258), (220, 280),
    (219, 300), (219, 325), (219, 355), (220, 385), (220, 415), (218, 434),
    (222, 444), (228, 452), (231, 458), (234, 463),
    (234, 474), (237, 483), (244, 484),
    (255, 479), (268, 479), (274, 483), (277, 478),
    (277, 460), (278, 454),
    (282, 444), (286, 434), (286, 422), (281, 405), (278, 394),
    (277, 375), (277, 355), (276, 330), (277, 305),
]

RIGHT_HAND_UPPER = [
    (273, 477), (243, 477), (238, 500), (237, 524), (240, 530),
    (269, 530), (281, 525), (280, 505), (277, 490),
]

RIGHT_FINGER_TIPS = [
    # Index finger tip (front-most finger next to thumb)
    [(267, 527), (259, 527), (259, 544), (262, 547), (265, 545), (267, 538)],
    # Middle finger tip
    [(258, 527), (250, 527), (250, 546), (253, 550), (256, 549), (258, 542)],
    # Ring finger tip
    [(250, 527), (243, 527), (245, 541), (248, 545), (250, 543)],
]


def main():
    left_arm = extract_arm(
        MIYORI_DIR / 'sprite-left.png',
        LEFT_SLEEVE, 476, 529, LEFT_HAND_UPPER, LEFT_FINGER_TIPS,
    )
    left_out = MIYORI_DIR / 'sprite-left-arm.png'
    left_arm.save(left_out, format='PNG')

    right_arm = extract_arm(
        MIYORI_DIR / 'sprite-right.png',
        RIGHT_SLEEVE, 476, 529, RIGHT_HAND_UPPER, RIGHT_FINGER_TIPS,
    )
    right_out = MIYORI_DIR / 'sprite-right-arm.png'
    right_arm.save(right_out, format='PNG')

    print(f'[ok] Saved {left_out.name} and {right_out.name}')


if __name__ == '__main__':
    main()
