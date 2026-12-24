#!/usr/bin/env python3
"""从 Minecraft Java Edition 官方 1.21.4 资源索引生成前端方块/交互音效。

来源：Mojang / Microsoft 官方 Minecraft Java Edition 1.21.4
      assets index 19（https://piston-meta.mojang.com/mc/game/version_manifest_v2.json）
      资源下载 https://resources.download.minecraft.net/<hash[0:2]>/<hash>
产物：frontend/public/sounds/*.ogg（27 个文件，约 212KB）

用法：
    python3 tools/build-sounds.py                # 下载官方 ogg 到 frontend/public/sounds/
    python3 tools/build-sounds.py --out <目录>   # 指定输出目录

音效分类与 sounds.json 事件对应（详见 frontend/src/render/audio.ts）：
    step_<material>[12]  ← block.<material>.step
    break_<material>[12] ← block.<material>.break（place 复用同一 dig 音）
    splash / hurt / click ← liquid/splash, damage/hit1, random/click
"""
import argparse
import json
import os
import sys
import urllib.request

VERSION = "1.21.4"
MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"

# 输出文件名前缀 -> 官方 minecraft/sounds/ 下的资源路径（不含 .ogg）
WANT = {
    "step_grass": ["step/grass1", "step/grass2"],
    "step_stone": ["step/stone1", "step/stone2"],
    "step_gravel": ["step/gravel1", "step/gravel2"],
    "step_sand": ["step/sand1", "step/sand2"],
    "step_wood": ["step/wood1", "step/wood2"],
    "step_snow": ["step/snow1", "step/snow2"],
    "break_grass": ["dig/grass1", "dig/grass2"],
    "break_stone": ["dig/stone1", "dig/stone2"],
    "break_gravel": ["dig/gravel1", "dig/gravel2"],
    "break_sand": ["dig/sand1", "dig/sand2"],
    "break_wood": ["dig/wood1", "dig/wood2"],
    "break_glass": ["random/glass1", "random/glass2"],
    "splash": ["liquid/splash"],
    "hurt": ["damage/hit1"],
    "click": ["random/click"],
}

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(REPO_ROOT, "frontend", "public", "sounds")


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "mc-java-web-sounds/0.1"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def main():
    ap = argparse.ArgumentParser(description="从官方资源索引生成原版音效 ogg")
    ap.add_argument("--out", default=DEFAULT_OUT, help="输出目录")
    args = ap.parse_args()

    manifest = json.loads(fetch(MANIFEST_URL))
    ver = next(v for v in manifest["versions"] if v["id"] == VERSION)
    meta = json.loads(fetch(ver["url"]))
    index = json.loads(fetch(meta["assetIndex"]["url"]))
    objs = index["objects"]

    os.makedirs(args.out, exist_ok=True)
    total = 0
    for bucket, paths in WANT.items():
        for i, rel in enumerate(paths, 1):
            key = "minecraft/sounds/" + rel + ".ogg"
            h = objs[key]["hash"]
            data = fetch("https://resources.download.minecraft.net/%s/%s" % (h[:2], h))
            name = "%s%d.ogg" % (bucket, i) if len(paths) > 1 else "%s.ogg" % bucket
            with open(os.path.join(args.out, name), "wb") as f:
                f.write(data)
            total += len(data)
    print("wrote", sum(len(v) for v in WANT.values()), "ogg files,", total, "bytes ->", args.out)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print("error:", e, file=sys.stderr)
        sys.exit(1)
