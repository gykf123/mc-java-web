// 挖掘裂纹贴图的常量（不含 three 依赖，便于单测在 node 环境直接引用）。
/** 裂纹贴图地址：160x16 横向 10 格（stage0 全透明，stage1-9 裂纹逐级变密） */
export const CRACK_TEXTURE_URL = './textures/crack.png'
/** crack.png 横向格数，必须与 tools/build-crack.py 保持一致 */
export const CRACK_STAGES = 10
