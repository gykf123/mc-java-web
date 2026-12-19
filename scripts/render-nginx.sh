#!/usr/bin/env bash
# 把仓库内的 example.com 占位替换成真实域名，只改工作区文件（不入库，仓库保持零密钥/零真实域名）。
# 用法：DOMAIN=mydomain.com bash scripts/render-nginx.sh  或  bash scripts/render-nginx.sh mydomain.com
# 影响：nginx/mc.conf、docker-compose.yml 的 ALLOWED_ORIGIN 默认值、.env（若存在且未显式设置）。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOMAIN="${1:-${DOMAIN:-}}"

if [ -z "$DOMAIN" ]; then
  echo "用法: bash scripts/render-nginx.sh <domain>" >&2
  echo "例如: bash scripts/render-nginx.sh mydomain.com" >&2
  exit 1
fi

# 基础校验：只允许 DNS 合法字符，避免注入进 nginx 配置
if ! printf '%s' "$DOMAIN" | grep -Eq '^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$'; then
  echo "非法域名: $DOMAIN" >&2
  exit 1
fi

MC_HOST="mc.${DOMAIN}"
API_HOST="api.${DOMAIN}"

echo "渲染域名: 前端 https://${MC_HOST}  网关 wss://${API_HOST}/ws"

# 1) Nginx 配置：example.com → 真实域名（mc./api. 前缀保持）
if [ -f "$ROOT/nginx/mc.conf" ]; then
  sed -i \
    -e "s/api\.example\.com/${API_HOST}/g" \
    -e "s/mc\.example\.com/${MC_HOST}/g" \
    "$ROOT/nginx/mc.conf"
  echo "  ✓ nginx/mc.conf"
fi

# 2) docker-compose 的 ALLOWED_ORIGIN 默认值
if [ -f "$ROOT/docker-compose.yml" ]; then
  sed -i "s|https://mc\.example\.com|https://${MC_HOST}|g" "$ROOT/docker-compose.yml"
  echo "  ✓ docker-compose.yml"
fi

# 3) .env（若已存在）：只在变量为空时填充，不覆盖用户手填的值
if [ -f "$ROOT/.env" ]; then
  if grep -q '^DOMAIN=' "$ROOT/.env"; then
    sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" "$ROOT/.env"
  else
    printf 'DOMAIN=%s\n' "$DOMAIN" >> "$ROOT/.env"
  fi
  if grep -q '^ALLOWED_ORIGIN=$' "$ROOT/.env"; then
    sed -i "s|^ALLOWED_ORIGIN=.*|ALLOWED_ORIGIN=https://${MC_HOST}|" "$ROOT/.env"
  fi
  echo "  ✓ .env"
fi

cat <<EOF

下一步：
  1. DNS：${MC_HOST} CNAME <user>.github.io（Pages 自定义域，另加 TXT 验证）
  2. DNS：${API_HOST} A <VPS_IP>
  3. VPS 上签发证书：DOMAIN=${DOMAIN} bash scripts/init-letsencrypt.sh
  4. GitHub 仓库 Settings → Variables 设 VITE_GATEWAY_URL=wss://${API_HOST}/ws
EOF
