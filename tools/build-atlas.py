#!/usr/bin/env python3
"""从开源贴图包 Pixel Perfection 生成前端使用的方块图集。

来源：Pixel Perfection（作者 Hugh "XSSheep" Rutland，CC-BY-SA 4.0）
      https://github.com/minetest-texture-packs/Pixel-Perfection
说明：本项目**不使用** Mojang 官方素材；图集由本脚本从上述开源贴图包合成，
      产物为 frontend/public/textures/atlas.png（256x32，16 列 x 2 行，每格 16x16）。

用法：
    python3 tools/build-atlas.py                 # 下载原始贴图到 .cache/texpack/raw 并合成
    python3 tools/build-atlas.py --raw <目录>    # 复用已下载的原始贴图（离线）
    python3 tools/build-atlas.py --out <png>     # 指定输出路径

依赖：Python 3 + Pillow（pip install pillow）。
注意：图集内贴图顺序必须与 frontend/src/world/blocks.ts 的 TILE_NAMES 完全一致。
"""
import argparse
import os
import struct
import sys
import urllib.request

RAW_BASE = "https://raw.githubusercontent.com/minetest-texture-packs/Pixel-Perfection/master/"

# 图集槽位顺序（= frontend/src/world/blocks.ts 的 TILE_NAMES）
ORDER = [
    "stone",
    "dirt",
    "grass_top",
    "grass_side",
    "sand",
    "water",
    "log_side",
    "log_top",
    "leaves",
    "planks",
    "glass",
    "cobblestone",
    "bedrock",
    "gravel",
    "coal_ore",
    "iron_ore",
    "snow",
    "deepslate",
    "tuff",
    "diorite",
    "andesite",
    "granite",
    "copper_ore",
    "lava",
    "sandstone",
    "clay",
    "mossy_cobblestone",
    "stone_bricks",
    "ice",
    "obsidian",
    "gold_ore",
    "diamond_ore",
]

# 槽位名 -> 上游仓库内的相对路径
MAP = {
    "stone": "default/default_stone.png",
    "dirt": "default/default_dirt.png",
    "grass_top": "default/default_grass.png",
    "grass_side": "default/default_grass_side.png",
    "sand": "default/default_sand.png",
    "water": "default/default_water_source_animated.png",
    "log_side": "default/default_tree.png",
    "log_top": "default/default_tree_top.png",
    "leaves": "default/default_leaves.png",
    "planks": "default/default_wood.png",
    "glass": "default/default_glass.png",
    "cobblestone": "default/default_cobble.png",
    "bedrock": "bedrock/bedrock.png",
    "gravel": "default/default_gravel.png",
    "coal_ore": "default/default_mineral_coal.png",
    "iron_ore": "default/default_mineral_iron.png",
    "snow": "default/default_snow.png",
    # 以下 15 项：Pixel Perfection 无对应贴图时，用同包内相近贴图调色改编（CC-BY-SA 4.0 允许）
    "deepslate": "default/default_stone.png",
    "tuff": "default/default_gravel.png",
    "diorite": "default/default_clay.png",
    "andesite": "default/default_stone.png",
    "granite": "default/default_dirt.png",
    "copper_ore": "default/default_mineral_copper.png",
    "lava": "default/default_lava_source_animated.png",
    "sandstone": "default/default_sand.png",
    "clay": "default/default_clay.png",
    "mossy_cobblestone": "default/default_mossycobble.png",
    "stone_bricks": "default/default_stone_brick.png",
    "ice": "default/default_ice.png",
    "obsidian": "default/default_obsidian.png",
    "gold_ore": "default/default_mineral_gold.png",
    "diamond_ore": "default/default_mineral_diamond.png",
}

# 调色改编：槽位名 -> (r, g, b) 乘数（基于 MAP 里的源贴图）
TINT = {
    "deepslate": (0.55, 0.55, 0.62),
    "tuff": (0.78, 0.82, 0.76),
    "diorite": (1.12, 1.12, 1.12),
    "andesite": (1.12, 1.12, 1.14),
    "granite": (1.18, 0.95, 0.88),
    "sandstone": (0.93, 0.92, 0.88),
}

# 透明底覆盖层，需叠在石头底上
ORE_OVERLAYS = ("coal_ore", "iron_ore", "copper_ore", "gold_ore", "diamond_ore")

TILE = 16
COLS = 16
ROWS = 2

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_RAW = os.path.join(REPO_ROOT, ".cache", "texpack", "raw")
DEFAULT_OUT = os.path.join(REPO_ROOT, "frontend", "public", "textures", "atlas.png")


def png_size(b):
    if b[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a png")
    return struct.unpack(">II", b[16:24])


def download(raw_dir):
    os.makedirs(raw_dir, exist_ok=True)
    for name in ORDER:
        dst = os.path.join(raw_dir, name + ".png")
        if os.path.exists(dst):
            print("%-12s cached" % name)
            continue
        url = RAW_BASE + MAP[name]
        req = urllib.request.Request(url, headers={"User-Agent": "mc-java-web-atlas/0.1"})
        with urllib.request.urlopen(req, timeout=30) as r:
            b = r.read()
        w, h = png_size(b)
        with open(dst, "wb") as f:
            f.write(b)
        print("%-12s %4dx%-4d %6d bytes  <- %s" % (name, w, h, len(b), MAP[name]))


def build(raw_dir, out_path):
    from PIL import Image

    atlas = Image.new("RGBA", (COLS * TILE, ROWS * TILE), (0, 0, 0, 0))
    for i, name in enumerate(ORDER):
        img = Image.open(os.path.join(raw_dir, name + ".png")).convert("RGBA")
        if img.size != (TILE, TILE):
            # 动画条（如 water 16x256）：取第一帧
            img = img.crop((0, 0, TILE, TILE))
        if name == "grass_side":
            # Pixel Perfection 的 grass_side 是带透明区的覆盖层（Minetest 风格），
            # 需叠在 dirt 上才是完整的草方块侧面
            base = Image.open(os.path.join(raw_dir, "dirt.png")).convert("RGBA")
            img = Image.alpha_composite(base, img)
        if name in ORE_OVERLAYS:
            # 矿石贴图同样是透明底 + 矿点覆盖层，需叠在 stone 上
            base = Image.open(os.path.join(raw_dir, "stone.png")).convert("RGBA")
            img = Image.alpha_composite(base, img)
        if name in TINT:
            mr, mg, mb = TINT[name]
            r, g, b, a = img.split()
            r = r.point(lambda v: max(0, min(255, int(v * mr))))
            g = g.point(lambda v: max(0, min(255, int(v * mg))))
            b = b.point(lambda v: max(0, min(255, int(v * mb))))
            img = Image.merge("RGBA", (r, g, b, a))
        if name == "sandstone":
            # 加水平层理，与沙子区分
            px = img.load()
            for y in range(TILE):
                if y % 4 == 0:
                    for x in range(TILE):
                        r, g, b, a = px[x, y]
                        px[x, y] = (max(0, r - 12), max(0, g - 12), max(0, b - 12), a)
        col, row = i % COLS, i // COLS
        atlas.paste(img, (col * TILE, row * TILE))
        print("%-12s -> col %2d row %d" % (name, col, row))
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    atlas.save(out_path, optimize=True)
    print("wrote", out_path, atlas.size, os.path.getsize(out_path), "bytes")


def main():
    ap = argparse.ArgumentParser(description="生成方块图集 atlas.png")
    ap.add_argument("--raw", default=DEFAULT_RAW, help="原始贴图目录（默认 .cache/texpack/raw）")
    ap.add_argument("--out", default=DEFAULT_OUT, help="输出 png 路径")
    ap.add_argument("--no-download", action="store_true", help="不下载，仅用已有原始贴图合成")
    args = ap.parse_args()

    if not args.no_download:
        download(args.raw)
    build(args.raw, args.out)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print("error:", e, file=sys.stderr)
        sys.exit(1)
