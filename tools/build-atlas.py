#!/usr/bin/env python3
"""从 Minecraft Java Edition 官方客户端生成前端使用的方块图集 atlas.png。

来源：Mojang / Microsoft 官方 Minecraft Java Edition 1.21.4 客户端 jar
      （https://piston-meta.mojang.com/mc/game/version_manifest_v2.json → 1.21.4 client.jar）
      资源路径 assets/minecraft/textures/block/*.png
说明：图集直接取游戏原版方块贴图（草顶 / 树叶 / 水为原版灰度 tint 贴图，
      按游戏内默认 biome 色乘算，渲染观感与原版一致）。不使用任何第三方材质包。
      产物 frontend/public/textures/atlas.png（256x64，16 列 x 4 行，每格 16x16）。

用法：
    python3 tools/build-atlas.py                 # 下载官方 1.21.4 jar 到 .cache/texpack/ 并合成
    python3 tools/build-atlas.py --jar <路径>    # 复用本地官方客户端 jar（离线）
    python3 tools/build-atlas.py --out <png>     # 指定输出路径

依赖：Python 3 + Pillow（pip install pillow）。
注意：图集内贴图顺序必须与 frontend/src/world/blocks.ts 的 TILE_NAMES 完全一致。
"""
import argparse
import hashlib
import io
import json
import os
import sys
import urllib.request
import zipfile

VERSION = "1.21.4"
MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"

# 图集槽位顺序（= frontend/src/world/blocks.ts 的 TILE_NAMES）
ORDER = [
    "stone", "dirt", "grass_top", "grass_side",
    "sand", "water", "log_side", "log_top",
    "leaves", "planks", "glass", "cobblestone",
    "bedrock", "gravel", "coal_ore", "iron_ore",
    "snow", "deepslate", "tuff", "diorite",
    "andesite", "granite", "copper_ore", "lava",
    "sandstone", "clay", "mossy_cobblestone", "stone_bricks",
    "ice", "obsidian", "gold_ore", "diamond_ore",
    "lapis_ore", "redstone_ore", "emerald_ore", "bricks",
    "bookshelf", "crafting_table_top", "crafting_table_side", "furnace_top",
    "furnace_side", "smooth_stone", "cracked_stone_bricks", "chiseled_stone_bricks",
    "coarse_dirt", "glowstone", "netherrack", "blackstone",
    "calcite", "white_wool",
]

# 槽位名 -> 官方客户端 jar 内的原版贴图文件名
MAP = {
    "stone": "stone.png",
    "dirt": "dirt.png",
    "grass_top": "grass_block_top.png",
    "grass_side": "grass_block_side.png",
    "sand": "sand.png",
    "water": "water_still.png",
    "log_side": "oak_log.png",
    "log_top": "oak_log_top.png",
    "leaves": "oak_leaves.png",
    "planks": "oak_planks.png",
    "glass": "glass.png",
    "cobblestone": "cobblestone.png",
    "bedrock": "bedrock.png",
    "gravel": "gravel.png",
    "coal_ore": "coal_ore.png",
    "iron_ore": "iron_ore.png",
    "snow": "snow.png",
    "deepslate": "deepslate.png",
    "tuff": "tuff.png",
    "diorite": "diorite.png",
    "andesite": "andesite.png",
    "granite": "granite.png",
    "copper_ore": "copper_ore.png",
    "lava": "lava_still.png",
    "sandstone": "sandstone.png",
    "clay": "clay.png",
    "mossy_cobblestone": "mossy_cobblestone.png",
    "stone_bricks": "stone_bricks.png",
    "ice": "ice.png",
    "obsidian": "obsidian.png",
    "gold_ore": "gold_ore.png",
    "diamond_ore": "diamond_ore.png",
    "lapis_ore": "lapis_ore.png",
    "redstone_ore": "redstone_ore.png",
    "emerald_ore": "emerald_ore.png",
    "bricks": "bricks.png",
    "bookshelf": "bookshelf.png",
    "crafting_table_top": "crafting_table_top.png",
    "crafting_table_side": "crafting_table_side.png",
    "furnace_top": "furnace_top.png",
    "furnace_side": "furnace_side.png",
    "smooth_stone": "smooth_stone.png",
    "cracked_stone_bricks": "cracked_stone_bricks.png",
    "chiseled_stone_bricks": "chiseled_stone_bricks.png",
    "coarse_dirt": "coarse_dirt.png",
    "glowstone": "glowstone.png",
    "netherrack": "netherrack.png",
    "blackstone": "blackstone.png",
    "calcite": "calcite.png",
    "white_wool": "white_wool.png",
}

# 原版灰度 tint 贴图：按游戏内 biome 默认色乘算（保留 alpha）
TINT = {
    "grass_top": (0.84, 1.24, 0.55),  # Plains 草色
    "leaves": (0.86, 1.36, 0.46),     # Oak 树叶色
    "water": (0.33, 0.66, 1.20),      # 原版水色
}

TILE = 16
COLS = 16
ROWS = 4

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_CACHE = os.path.join(REPO_ROOT, ".cache", "texpack")
DEFAULT_OUT = os.path.join(REPO_ROOT, "frontend", "public", "textures", "atlas.png")


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "mc-java-web-atlas/0.2"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def get_jar(cache_dir):
    os.makedirs(cache_dir, exist_ok=True)
    jar = os.path.join(cache_dir, VERSION + ".jar")
    if os.path.exists(jar):
        return jar
    manifest = json.loads(fetch(MANIFEST_URL))
    ver = next(v for v in manifest["versions"] if v["id"] == VERSION)
    meta = json.loads(fetch(ver["url"]))
    client = meta["downloads"]["client"]
    print("downloading official client jar:", client["url"])
    data = fetch(client["url"])
    digest = hashlib.sha1(data).hexdigest()
    if digest != client["sha1"]:
        raise ValueError("client.jar sha1 mismatch")
    with open(jar, "wb") as f:
        f.write(data)
    print("verified sha1:", digest, len(data), "bytes")
    return jar


def build(jar_path, out_path):
    from PIL import Image

    assert len(ORDER) == 50
    with zipfile.ZipFile(jar_path) as z:
        atlas = Image.new("RGBA", (COLS * TILE, ROWS * TILE), (0, 0, 0, 0))
        for i, name in enumerate(ORDER):
            data = z.read("assets/minecraft/textures/block/" + MAP[name])
            img = Image.open(io.BytesIO(data)).convert("RGBA")
            if img.size[0] == TILE and img.size[1] > TILE and img.size[1] % TILE == 0:
                img = img.crop((0, 0, TILE, TILE))  # 动画贴图取第 1 帧
            assert img.size == (TILE, TILE), (name, img.size)
            if name in TINT:
                mr, mg, mb = TINT[name]
                r, g, b, a = img.split()
                r = r.point(lambda v: max(0, min(255, int(v * mr))))
                g = g.point(lambda v: max(0, min(255, int(v * mg))))
                b = b.point(lambda v: max(0, min(255, int(v * mb))))
                img = Image.merge("RGBA", (r, g, b, a))
            col, row = i % COLS, i // COLS
            atlas.paste(img, (col * TILE, row * TILE))
            print("%-18s <- %-26s col %2d row %d" % (name, MAP[name], col, row))
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    atlas.save(out_path, optimize=True)
    print("wrote", out_path, atlas.size, os.path.getsize(out_path), "bytes")


def main():
    ap = argparse.ArgumentParser(description="从官方客户端 jar 生成方块图集 atlas.png")
    ap.add_argument("--jar", help="本地官方客户端 jar 路径（离线；缺省自动下载到 .cache/texpack/）")
    ap.add_argument("--out", default=DEFAULT_OUT, help="输出 png 路径")
    args = ap.parse_args()

    jar = args.jar or get_jar(DEFAULT_CACHE)
    build(jar, args.out)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print("error:", e, file=sys.stderr)
        sys.exit(1)
