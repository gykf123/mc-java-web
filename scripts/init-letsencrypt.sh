#!/usr/bin/env bash
# 在 VPS 上首次签发 api.<DOMAIN> 的 Let's Encrypt 证书（HTTP-01），并配置自动续期。
# 用法：DOMAIN=mydomain.com bash scripts/init-letsencrypt.sh
# 前提：80 端口可从公网访问；DNS 的 api.<DOMAIN> A 记录已指向本机。
# 零密钥：邮箱通过 LETSENCRYPT_EMAIL 环境变量提供（可选），不写入仓库。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOMAIN="${DOMAIN:-}"
API_HOST="api.${DOMAIN}"
EMAIL="${LETSENCRYPT_EMAIL:-}"

if [ -z "$DOMAIN" ]; then
  echo "用法: DOMAIN=mydomain.com bash scripts/init-letsencrypt.sh" >&2
  exit 1
fi

STAGING_FLAG=""
if [ "${LETSENCRYPT_STAGING:-0}" = "1" ]; then
  STAGING_FLAG="--staging"
  echo "使用 Let's Encrypt staging 环境（避免触发速率限制，证书不被浏览器信任）"
fi

mkdir -p "$ROOT/certbot/conf" "$ROOT/certbot/www"

# 1) 先用临时自签证书让 Nginx 能启动（否则 443 缺证书会启动失败）
CERT_DIR="$ROOT/certbot/conf/live/$API_HOST"
if [ ! -f "$CERT_DIR/fullchain.pem" ]; then
  echo "生成临时自签证书，供 Nginx 启动: $API_HOST"
  mkdir -p "$CERT_DIR"
  openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
    -keyout "$CERT_DIR/privkey.pem" \
    -out "$CERT_DIR/fullchain.pem" \
    -subj "/CN=$API_HOST" >/dev/null 2>&1
fi

# 2) 启动 nginx（只起 nginx，网关随后由 compose 拉起）
docker compose up -d nginx

# 3) 删除临时证书并申请正式证书
echo "申请正式证书: $API_HOST"
rm -f "$CERT_DIR/privkey.pem" "$CERT_DIR/fullchain.pem"

docker compose run --rm --entrypoint certbot certbot certonly \
  --webroot -w /var/www/certbot \
  -d "$API_HOST" \
  $STAGING_FLAG \
  ${EMAIL:+--email "$EMAIL" --agree-tos --no-eff-email} \
  ${EMAIL:- --register-unsafely-without-email --agree-tos}

docker compose exec nginx nginx -s reload

# 4) 自动续期：每天两次检查，续期成功后 reload nginx
CRON_LINE="0 3,15 * * * cd $ROOT && docker compose run --rm --entrypoint certbot certbot renew --webroot -w /var/www/certbot --quiet && docker compose exec -T nginx nginx -s reload >> $ROOT/certbot/renew.log 2>&1"
( crontab -l 2>/dev/null | grep -F "certbot renew" >/dev/null && echo "续期 cron 已存在，跳过" ) \
  || ( crontab -l 2>/dev/null; echo "$CRON_LINE" ) | crontab -

echo "完成：https://$API_HOST 已启用 TLS。验证：curl -fsS https://$API_HOST/healthz"
