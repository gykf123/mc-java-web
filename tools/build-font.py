#!/usr/bin/env python3
"""下载并子集化 Monocraft 像素字体，生成前端内置的 woff2。

来源：Monocraft v4.2.1（https://github.com/IdreesInc/Monocraft），SIL Open Font License 1.1。
说明：Minecraft 官方字体（Mojangles）受版权保护，不随本仓库分发；这里采用 OFL 授权的
      Minecraft 风格开源像素字体 Monocraft，只保留拉丁/符号子集（中文由系统字体回退），
      产物 frontend/src/assets/fonts/monocraft.woff2（约 3.7KB）。

用法：
    python3 tools/build-font.py              # 下载（缓存 .cache/fonts/）并生成 woff2
    python3 tools/build-font.py --zip <路径> # 复用本地 Monocraft-ttf.zip（离线）

依赖：Python 3 + fonttools + brotli（pip install fonttools brotli）。
注意：许可文本见 frontend/src/assets/fonts/OFL.txt，随字体一并分发。
"""
import argparse
import hashlib
import io
import os
import subprocess
import sys
import urllib.request
import zipfile

VERSION = "v4.2.1"
ZIP_URL = f"https://github.com/IdreesInc/Monocraft/releases/download/{VERSION}/Monocraft-ttf.zip"
ZIP_SHA256 = "897faffbef8cc27fadd0d5aa51872ab5f908e22a89bb8fa5b191366025d503e0"
TTF_NAME = "Monocraft.ttf"
# 仅保留拉丁/符号子集：基本拉丁 + Latin-1 + 通用标点 + 箭头 + 几何形状
UNICODES = "U+0020-007E,U+00A0-00FF,U+2000-206F,U+2190-21FF,U+25A0-25FF"

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_CACHE = os.path.join(REPO_ROOT, ".cache", "fonts")
DEFAULT_OUT = os.path.join(REPO_ROOT, "frontend", "src", "assets", "fonts", "monocraft.woff2")


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "mc-java-web-font/0.1"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def get_zip(cache_dir, local_zip=None):
    if local_zip:
        with open(local_zip, "rb") as f:
            data = f.read()
    else:
        os.makedirs(cache_dir, exist_ok=True)
        path = os.path.join(cache_dir, f"monocraft-{VERSION}.zip")
        if os.path.exists(path):
            with open(path, "rb") as f:
                data = f.read()
        else:
            print("downloading Monocraft:", ZIP_URL)
            data = fetch(ZIP_URL)
            with open(path, "wb") as f:
                f.write(data)
    digest = hashlib.sha256(data).hexdigest()
    if digest != ZIP_SHA256:
        raise ValueError(f"Monocraft zip sha256 mismatch: {digest}")
    print("verified sha256:", digest)
    return data


def extract_ttf(data):
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        name = next(n for n in zf.namelist() if n.endswith("/" + TTF_NAME) or n == TTF_NAME)
        return zf.read(name)


def main():
    ap = argparse.ArgumentParser(description="Build frontend pixel font (Monocraft, OFL 1.1)")
    ap.add_argument("--zip", help="本地 Monocraft-ttf.zip 路径（离线）")
    ap.add_argument("--out", default=DEFAULT_OUT, help="输出 woff2 路径")
    args = ap.parse_args()

    ttf = extract_ttf(get_zip(DEFAULT_CACHE, args.zip))
    os.makedirs(DEFAULT_CACHE, exist_ok=True)
    ttf_path = os.path.join(DEFAULT_CACHE, TTF_NAME)
    with open(ttf_path, "wb") as f:
        f.write(ttf)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    cmd = [
        sys.executable, "-m", "fontTools.subset", ttf_path,
        "--flavor=woff2",
        f"--unicodes={UNICODES}",
        "--layout-features=",
        "--no-hinting",
        "--desubroutinize",
        f"--output-file={args.out}",
    ]
    proc = subprocess.run(cmd, check=False)
    if proc.returncode != 0:
        raise SystemExit(proc.returncode)
    size = os.path.getsize(args.out)
    print("built:", args.out, size, "bytes")


if __name__ == "__main__":
    main()
