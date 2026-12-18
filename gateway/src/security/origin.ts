// 跨域来源白名单：只放行显式列出的 Origin，拒绝空 Origin 与通配符。
export function normalizeOrigin(origin: string | undefined | null): string | null {
  if (!origin) return null
  try {
    const u = new URL(origin)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return u.origin.toLowerCase()
  } catch {
    return null
  }
}

export function parseAllowlist(raw: string | undefined): string[] {
  const out: string[] = []
  for (const part of String(raw ?? '').split(',')) {
    const p = part.trim()
    if (!p || p === '*' || p === 'null') continue
    const n = normalizeOrigin(p)
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}

/** 仅当 Origin 精确等于白名单条目时放行。 */
export function isOriginAllowed(origin: string | undefined | null, allowlist: string[]): boolean {
  if (!allowlist.length) return false
  const n = normalizeOrigin(origin)
  if (!n) return false
  return allowlist.some((a) => a.toLowerCase() === n)
}
