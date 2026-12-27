#!/usr/bin/env python3
"""从 Minecraft Java Edition 官方客户端生成前端使用的方块图集 atlas.png。

来源：Mojang / Microsoft 官方 Minecraft Java Edition 1.21.4 客户端 jar
      （https://piston-meta.mojang.com/mc/game/version_manifest_v2.json → 1.21.4 client.jar）
      资源路径 assets/minecraft/textures/block/*.png
说明：图集直接取游戏原版方块贴图（草顶 / 树叶 / 水为原版灰度 tint 贴图，
      按游戏内默认 biome 色乘算，渲染观感与原版一致）。不使用任何第三方材质包。
      产物 frontend/public/textures/atlas.png（256x176，16 列 x 11 行，每格 16x16，共 163 槽位）。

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
    "calcite", "white_wool", "spruce_log_side", "spruce_log_top",
    "spruce_planks", "spruce_leaves", "birch_log_side", "birch_log_top",
    "birch_planks", "birch_leaves", "jungle_log_side", "jungle_log_top",
    "jungle_planks", "jungle_leaves", "acacia_log_side", "acacia_log_top",
    "acacia_planks", "acacia_leaves", "dark_oak_log_side", "dark_oak_log_top",
    "dark_oak_planks", "dark_oak_leaves", "cherry_log_side", "cherry_log_top",
    "cherry_planks", "cherry_leaves", "red_sand", "red_sandstone",
    "smooth_sandstone", "mud", "packed_mud", "basalt_side",
    "basalt_top", "soul_sand", "soul_soil", "end_stone",
    "purpur_block", "prismarine", "sea_lantern", "moss_block",
    "dripstone_block", "quartz_block", "amethyst_block", "terracotta",
    "packed_ice", "blue_ice", "nether_bricks", "red_nether_bricks",
    "nether_wart_block", "hay_block_side", "hay_block_top", "pumpkin_side",
    "pumpkin_top", "melon_side", "melon_top", "bone_block_side",
    "bone_block_top", "barrel_side", "barrel_top", "smoker_front",
    "smoker_side", "smoker_top", "blast_furnace_front", "blast_furnace_side",
    "blast_furnace_top", "crying_obsidian", "black_wool", "blue_wool",
    "brown_wool", "cyan_wool", "gray_wool", "green_wool",
    "light_blue_wool", "light_gray_wool", "lime_wool", "magenta_wool",
    "orange_wool", "pink_wool", "purple_wool", "red_wool",
    "yellow_wool", "short_grass", "tall_grass", "fern",
    "dead_bush", "dandelion", "poppy", "blue_orchid",
    "allium", "azure_bluet", "red_tulip", "orange_tulip",
    "white_tulip", "pink_tulip", "oxeye_daisy", "cornflower",
    "lily_of_the_valley", "wither_rose", "torchflower", "sunflower",
    "lilac", "rose_bush", "peony", "vine",
    "cactus_side", "cactus_top", "bamboo", "sugar_cane",
    "brown_mushroom", "red_mushroom", "torch", "crimson_fungus",
    "warped_fungus", "seagrass", "pink_petals",
]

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
    "spruce_log_side": "spruce_log.png",
    "spruce_log_top": "spruce_log_top.png",
    "spruce_planks": "spruce_planks.png",
    "spruce_leaves": "spruce_leaves.png",
    "birch_log_side": "birch_log.png",
    "birch_log_top": "birch_log_top.png",
    "birch_planks": "birch_planks.png",
    "birch_leaves": "birch_leaves.png",
    "jungle_log_side": "jungle_log.png",
    "jungle_log_top": "jungle_log_top.png",
    "jungle_planks": "jungle_planks.png",
    "jungle_leaves": "jungle_leaves.png",
    "acacia_log_side": "acacia_log.png",
    "acacia_log_top": "acacia_log_top.png",
    "acacia_planks": "acacia_planks.png",
    "acacia_leaves": "acacia_leaves.png",
    "dark_oak_log_side": "dark_oak_log.png",
    "dark_oak_log_top": "dark_oak_log_top.png",
    "dark_oak_planks": "dark_oak_planks.png",
    "dark_oak_leaves": "dark_oak_leaves.png",
    "cherry_log_side": "cherry_log.png",
    "cherry_log_top": "cherry_log_top.png",
    "cherry_planks": "cherry_planks.png",
    "cherry_leaves": "cherry_leaves.png",
    "red_sand": "red_sand.png",
    "red_sandstone": "red_sandstone.png",
    "smooth_sandstone": "sandstone_top.png",
    "mud": "mud.png",
    "packed_mud": "packed_mud.png",
    "basalt_side": "basalt_side.png",
    "basalt_top": "basalt_top.png",
    "soul_sand": "soul_sand.png",
    "soul_soil": "soul_soil.png",
    "end_stone": "end_stone.png",
    "purpur_block": "purpur_block.png",
    "prismarine": "prismarine.png",
    "sea_lantern": "sea_lantern.png",
    "moss_block": "moss_block.png",
    "dripstone_block": "dripstone_block.png",
    "quartz_block": "quartz_block_side.png",
    "amethyst_block": "amethyst_block.png",
    "terracotta": "terracotta.png",
    "packed_ice": "packed_ice.png",
    "blue_ice": "blue_ice.png",
    "nether_bricks": "nether_bricks.png",
    "red_nether_bricks": "red_nether_bricks.png",
    "nether_wart_block": "nether_wart_block.png",
    "hay_block_side": "hay_block_side.png",
    "hay_block_top": "hay_block_top.png",
    "pumpkin_side": "pumpkin_side.png",
    "pumpkin_top": "pumpkin_top.png",
    "melon_side": "melon_side.png",
    "melon_top": "melon_top.png",
    "bone_block_side": "bone_block_side.png",
    "bone_block_top": "bone_block_top.png",
    "barrel_side": "barrel_side.png",
    "barrel_top": "barrel_top.png",
    "smoker_front": "smoker_front.png",
    "smoker_side": "smoker_side.png",
    "smoker_top": "smoker_top.png",
    "blast_furnace_front": "blast_furnace_front.png",
    "blast_furnace_side": "blast_furnace_side.png",
    "blast_furnace_top": "blast_furnace_top.png",
    "crying_obsidian": "crying_obsidian.png",
    "black_wool": "black_wool.png",
    "blue_wool": "blue_wool.png",
    "brown_wool": "brown_wool.png",
    "cyan_wool": "cyan_wool.png",
    "gray_wool": "gray_wool.png",
    "green_wool": "green_wool.png",
    "light_blue_wool": "light_blue_wool.png",
    "light_gray_wool": "light_gray_wool.png",
    "lime_wool": "lime_wool.png",
    "magenta_wool": "magenta_wool.png",
    "orange_wool": "orange_wool.png",
    "pink_wool": "pink_wool.png",
    "purple_wool": "purple_wool.png",
    "red_wool": "red_wool.png",
    "yellow_wool": "yellow_wool.png",
    "short_grass": "short_grass.png",
    "tall_grass": "tall_grass_top.png",
    "fern": "fern.png",
    "dead_bush": "dead_bush.png",
    "dandelion": "dandelion.png",
    "poppy": "poppy.png",
    "blue_orchid": "blue_orchid.png",
    "allium": "allium.png",
    "azure_bluet": "azure_bluet.png",
    "red_tulip": "red_tulip.png",
    "orange_tulip": "orange_tulip.png",
    "white_tulip": "white_tulip.png",
    "pink_tulip": "pink_tulip.png",
    "oxeye_daisy": "oxeye_daisy.png",
    "cornflower": "cornflower.png",
    "lily_of_the_valley": "lily_of_the_valley.png",
    "wither_rose": "wither_rose.png",
    "torchflower": "torchflower.png",
    "sunflower": "sunflower_front.png",
    "lilac": "lilac_top.png",
    "rose_bush": "rose_bush_top.png",
    "peony": "peony_top.png",
    "vine": "vine.png",
    "cactus_side": "cactus_side.png",
    "cactus_top": "cactus_top.png",
    "bamboo": "bamboo_stalk.png",
    "sugar_cane": "sugar_cane.png",
    "brown_mushroom": "brown_mushroom.png",
    "red_mushroom": "red_mushroom.png",
    "torch": "torch.png",
    "crimson_fungus": "crimson_fungus.png",
    "warped_fungus": "warped_fungus.png",
    "seagrass": "seagrass.png",
    "pink_petals": "pink_petals.png",
}
# 原版灰度 tint 贴图：按游戏内 biome 默认色乘算（保留 alpha）
TINT = {
    "grass_top": (0.84, 1.24, 0.55),  # Plains 草色
    "leaves": (0.86, 1.36, 0.46),     # Oak 树叶色
    "water": (0.33, 0.66, 1.20),      # 原版水色
    # 扩充：1.21.4 里这些贴图是灰度 tint 贴图，按游戏内默认颜色乘算
    "short_grass": (0.84, 1.24, 0.55),
    "tall_grass": (0.84, 1.24, 0.55),
    "fern": (0.84, 1.24, 0.55),
    "vine": (0.84, 1.24, 0.55),
    "spruce_leaves": (0.62, 0.90, 0.62),
    "birch_leaves": (0.72, 1.06, 0.52),
    "jungle_leaves": (0.72, 1.18, 0.42),
    "acacia_leaves": (0.86, 1.02, 0.42),
    "dark_oak_leaves": (0.68, 1.02, 0.42),
}

TILE = 16
COLS = 16
ROWS = 11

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

    assert len(ORDER) == 163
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
