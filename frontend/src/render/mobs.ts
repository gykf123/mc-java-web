// 生物模型分类与摆臂动画纯逻辑（不依赖 three / DOM，便于单测）。
// 按 Minecraft Java 原版实体类型名归类成少量通用体型（人形 / 四足 / 鸡形 / 蜘蛛 / 通用盒子），
// 配官方近似主色与中文名；不伪造不存在的实体，只渲染服务器真实下发的 entityType。

export type MobBody = 'humanoid' | 'quadruped' | 'chicken' | 'spider' | 'creeper' | 'generic'

export interface MobSpec {
  body: MobBody
  label: string
  /** 主体色 / 四肢或腹色 / 头部色（0xRRGGBB） */
  main: number
  accent: number
  head: number
  /** 相对高度缩放（1 ≈ 1.8 格人形高） */
  height: number
}

const QUADRUPEDS: Record<string, [number, number, number, string]> = {
  pig: [0xf0a5a2, 0xe08b88, 0xf2b1ae, '猪'],
  cow: [0x4a3b2c, 0xd8cfc2, 0x544332, '牛'],
  sheep: [0xe8e6df, 0xd8c4a8, 0xd9c4a8, '羊'],
  goat: [0xe5e0d4, 0xc9bfa8, 0xd8d2c4, '山羊'],
  horse: [0x8b6242, 0x5b3d28, 0x9a6e4b, '马'],
  donkey: [0x8a7a6d, 0x5c5048, 0x96867a, '驴'],
  wolf: [0xd7d2c9, 0xbcb6aa, 0xe0dbd2, '狼'],
  cat: [0xd9c39b, 0xc4a978, 0xe4d0ac, '猫'],
  rabbit: [0xd9cbb7, 0xc4b39b, 0xe5d8c7, '兔子'],
  llama: [0xd9c39b, 0xbfa67f, 0xe4d1b0, '羊驼'],
  fox: [0xd9793b, 0x4a3528, 0xe08548, '狐狸'],
  bear: [0x7b5233, 0x5b3b23, 0x8a5d3a, '熊'],
  panda: [0xf2f0ea, 0x262626, 0xf5f3ed, '熊猫'],
  deer: [0xa67c52, 0x8a633d, 0xb58a5e, '鹿'],
}

const HUMANOIDS: Record<string, [number, number, number, string]> = {
  zombie: [0x2c8a5e, 0x3c3f8a, 0x4a9452, '僵尸'],
  skeleton: [0xd8d8d2, 0xc4c4be, 0xe4e4de, '骷髅'],
  zombie_villager: [0x5b4635, 0x3c7a58, 0x8a6b4f, '僵尸村民'],
  villager: [0x8b6242, 0x6b4a30, 0xb89268, '村民'],
  pillager: [0x5b4635, 0x2f3f5c, 0x8a6b4f, '掠夺者'],
  enderman: [0x18141c, 0x201b26, 0x16121a, '末影人'],
  player: [0xc69a72, 0x3f7fbf, 0xc69a72, '玩家'],
  armor_stand: [0xb8966a, 0x9a7b55, 0xc4a276, '盔甲架'],
  snow_golem: [0xf4f6f8, 0xd9b48a, 0xf8fafc, '雪傀儡'],
  iron_golem: [0xd8d5cb, 0x9a9688, 0xe2dfd5, '铁傀儡'],
}

const SPECIAL: Record<string, MobSpec> = {
  creeper: { body: 'creeper', label: '苦力怕', main: 0x4fa83b, accent: 0x3e8a2c, head: 0x58b342, height: 1.7 },
  chicken: { body: 'chicken', label: '鸡', main: 0xf2f0ec, accent: 0xe0a028, head: 0xf6f4f0, height: 0.7 },
  spider: { body: 'spider', label: '蜘蛛', main: 0x342a22, accent: 0x211a14, head: 0x402f22, height: 0.9 },
  cave_spider: { body: 'spider', label: '洞穴蜘蛛', main: 0x4b6b5e, accent: 0x344d43, head: 0x55796b, height: 0.7 },
  bee: { body: 'quadruped', label: '蜜蜂', main: 0xe8b82e, accent: 0x2b2118, head: 0xf2c63b, height: 0.6 },
  ender_dragon: { body: 'generic', label: '末影龙', main: 0x1b1524, accent: 0x4b2a6b, head: 0x241c30, height: 3.5 },
  wither: { body: 'generic', label: '凋灵', main: 0x2c2c30, accent: 0x4b4b52, head: 0x3a3a40, height: 2.6 },
}

/** 按原版实体类型名给出渲染规格；未知实体用通用绿色盒子，不冒充具体生物 */
export function mobSpec(entityType?: string): MobSpec {
  if (!entityType) return { body: 'generic', label: '实体', main: 0x5c9e4a, accent: 0x3e6b32, head: 0x6aad56, height: 1 }
  const special = SPECIAL[entityType]
  if (special) return special
  const q = QUADRUPEDS[entityType]
  if (q) return { body: 'quadruped', label: q[3], main: q[0], accent: q[1], head: q[2], height: 0.85 }
  const h = HUMANOIDS[entityType]
  if (h) return { body: 'humanoid', label: h[3], main: h[0], accent: h[1], head: h[2], height: 1 }
  return { body: 'generic', label: entityType, main: 0x5c9e4a, accent: 0x3e6b32, head: 0x6aad56, height: 1 }
}

/** 摆臂/迈腿相位：按水平位移累积，静止时归零（纯逻辑） */
export function limbSwing(phase: number, distance: number, stride = 1.2): number {
  const next = (phase + distance / stride) % (Math.PI * 2)
  // 移动量极小时平滑回正，避免四肢停在半空
  return distance < 0.002 ? phase * 0.8 : next
}

/** 四肢摆角（弧度）：正弦摆动，幅度随速度增大 */
export function limbAngle(phase: number, moving: boolean): number {
  return moving ? Math.sin(phase) * 0.65 : 0
}
