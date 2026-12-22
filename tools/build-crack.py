#!/usr/bin/env python3
"""程序化生成方块破坏裂纹贴图（10 格 x 16px = 160x16）。

为什么自己生成：本项目不使用 Mojang 官方素材，开源贴图包（Pixel Perfection）
里也没有 destroy_stage_* 裂纹图，因此用确定性算法生成一套等效的裂纹序列。

产物：frontend/public/textures/crack.png（160x16，RGBA，10 格横向排列）
     第 0 格全透明（无裂纹），第 1..9 格裂纹逐级加深，对应挖掘进度 0%..100%。

用法：
    python3 tools/build-crack.py                 # 输出到 frontend/public/textures/crack.png
    python3 tools/build-crack.py --out <png>     # 指定输出路径

依赖：Python 3 + Pillow。
"""
import argparse
import os
import random

STAGES = 10
TILE = 16
SEED = 20261222


def build_paths(rng: random.Random):
    """生成一组裂纹路径：每条路径 = (出现阶段, [(x, y), ...])。

    路径从方块中心附近出发，随机游走并带轻微分叉，模拟原版裂纹的放射状外观。
    """
    paths = []
    for i in range(14):
        # 出现阶段：越靠后的路径越晚出现（1..9）
        stage = 1 + int(i * 9 / 14)
        x = TILE / 2 + rng.uniform(-1.5, 1.5)
        y = TILE / 2 + rng.uniform(-1.5, 1.5)
        angle = rng.uniform(0, 6.28318)
        pts = [(x, y)]
        steps = rng.randint(4, 9)
        for _ in range(steps):
            angle += rng.uniform(-0.9, 0.9)
            x += rng.uniform(1.0, 2.2) * (1 if rng.random() < 0.5 else -1) * abs(__import__("math").cos(angle))
            y += rng.uniform(1.0, 2.2) * (1 if rng.random() < 0.5 else -1) * abs(__import__("math").sin(angle))
            x = min(TILE - 1, max(0, x))
            y = min(TILE - 1, max(0, y))
            pts.append((x, y))
        paths.append((stage, pts))
    return paths


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join("frontend", "public", "textures", "crack.png"))
    args = ap.parse_args()

    from PIL import Image, ImageDraw

    rng = random.Random(SEED)
    paths = build_paths(rng)

    sheet = Image.new("RGBA", (TILE * STAGES, TILE), (0, 0, 0, 0))
    for stage in range(STAGES):
        tile = Image.new("RGBA", (TILE, TILE), (0, 0, 0, 0))
        if stage > 0:
            draw = ImageDraw.Draw(tile)
            # 阶段越高，裂纹越黑越实（原版也是逐级加深）
            alpha = int(90 + 150 * stage / (STAGES - 1))
            for need, pts in paths:
                if need > stage:
                    continue
                draw.line([(round(px), round(py)) for px, py in pts], fill=(0, 0, 0, alpha), width=1)
        sheet.paste(tile, (stage * TILE, 0))

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    sheet.save(args.out)
    print(f"wrote {args.out} ({sheet.width}x{sheet.height})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
