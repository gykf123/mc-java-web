// 玩家皮肤解析：从 game_profile.properties 的 textures 属性（base64 JSON）解出皮肤 URL。
// 纯函数，便于单测；不合法/缺失一律返回 undefined，由前端回退默认 Steve 皮肤。

export interface GameProfileProperty {
  name: string
  value: string
  signature?: string | null
}

export interface SkinTexturesJson {
  textures?: {
    SKIN?: { url?: string }
  }
}

/**
 * 解析原版 textures 属性 → 皮肤 URL（强制 https，避免 https 页面混合内容被拦）。
 * 例：{"textures":{"SKIN":{"url":"http://textures.minecraft.net/texture/<hash>"}}}
 */
export function parseSkinUrl(properties?: readonly GameProfileProperty[] | null): string | undefined {
  if (!properties) return undefined
  const prop = properties.find((p) => p?.name === 'textures' && typeof p.value === 'string')
  if (!prop) return undefined
  try {
    const json = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8')) as SkinTexturesJson
    const url = json?.textures?.SKIN?.url
    if (typeof url !== 'string' || !/^https?:\/\/\S+$/.test(url)) return undefined
    return url.replace(/^http:\/\//i, 'https://')
  } catch {
    return undefined
  }
}
