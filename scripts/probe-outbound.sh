#!/usr/bin/env bash
# VPS 出站可达性探测：确认能否从 VPS 连到目标 Minecraft Java 服务器端口。
# 用法：bash scripts/probe-outbound.sh <MC_HOST> [MC_PORT]
# 结论必须原样写入 docs/ARCHITECTURE.md 第 2 节（禁止伪造）。
set -uo pipefail

MC_HOST="${1:-${MC_HOST:-}}"
MC_PORT="${2:-${MC_PORT:-25565}}"

if [ -z "$MC_HOST" ]; then
  echo "用法: bash scripts/probe-outbound.sh <MC_HOST> [MC_PORT]" >&2
  exit 1
fi

echo "== 出站探测 $MC_HOST:$MC_PORT =="
RC=1

echo "--- 1/3 nc -vz ---"
if command -v nc >/dev/null 2>&1; then
  if nc -vz -w 5 "$MC_HOST" "$MC_PORT"; then RC=0; fi
else
  echo "nc 未安装，跳过（apt-get install -y netcat-openbsd）"
fi

echo "--- 2/3 bash /dev/tcp ---"
if timeout 5 bash -c "exec 3<>/dev/tcp/$MC_HOST/$MC_PORT" 2>/dev/null; then
  echo "tcp connect ok"
  RC=0
else
  echo "tcp connect failed"
fi

echo "--- 3/3 握手探测（读 status JSON）---"
if command -v python3 >/dev/null 2>&1; then
  python3 - "$MC_HOST" "$MC_PORT" <<'PY' || true
import json, socket, struct, sys
host, port = sys.argv[1], int(sys.argv[2])
def varint(n):
    out = b''
    while True:
        b = n & 0x7F
        n >>= 7
        out += bytes([b | (0x80 if n else 0)])
        if not n:
            return out
try:
    s = socket.create_connection((host, port), timeout=5)
    payload = varint(0) + varint(763) + varint(len(host.encode())) + host.encode() + struct.pack('>H', port) + varint(1)
    s.sendall(varint(len(payload)) + payload + varint(1) + varint(0))
    length = s.recv(1)[0]
    data = s.recv(length)
    print('status 响应前 200 字节:', data[:200])
    s.close()
    print('RESULT: handshake ok')
except Exception as e:
    print('RESULT: handshake failed ->', e)
PY
else
  echo "python3 未安装，跳过握手探测"
fi

if [ "$RC" -eq 0 ]; then
  echo "结论: 出站 TCP 可达 → 可启用 MODE=live"
else
  echo "结论: 出站 TCP 不可达 → 降级 MODE=offline 离线演示模式，并把原因写入 docs/ARCHITECTURE.md"
fi
exit "$RC"
