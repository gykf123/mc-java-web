package io.github.gykf123.mcwebrelay.world;

import java.io.ByteArrayOutputStream;
import java.util.Base64;
import org.bukkit.ChunkSnapshot;
import org.bukkit.Material;

/**
 * 区块 → 前端负载编码。
 *
 * <p>格式与 Node 网关完全一致，前端 {@code decodeChunkPayload()} 可直接解：
 * 体素索引 {@code (y*16 + x)*16 + z}，y 是窗口内局部层（0..height-1），
 * 然后做 RLE（[id, run] 成对，run ≤ 255），最后 base64。</p>
 *
 * <p>只编码地表窗口 {@code [baseY, baseY+height)}：前端 WORLD_HEIGHT 固定 128，
 * 而 Paper 1.20.4 世界是 -64..320 共 384 层。窗口之外不发送，避免前端解码长度不符。</p>
 */
public final class ChunkCodec {

    public static final int CHUNK_SIZE = 16;
    public static final int MAX_RUN = 255;

    private ChunkCodec() {
    }

    /** 把区块快照编码为 base64(RLE)。x/z 为区块内坐标，y 为世界坐标。
     *
     * <p>注意：1.20.4 的 {@link ChunkSnapshot} 没有 getMinHeight()/getMaxHeight()，
     * 世界高度范围必须由调用方（主线程上的 {@code World}）传入。</p>
     */
    public static String encode(ChunkSnapshot snapshot, int baseY, int height, int minY, int maxY) {
        byte[] voxels = new byte[CHUNK_SIZE * height * CHUNK_SIZE];

        for (int ly = 0; ly < height; ly++) {
            int wy = baseY + ly;
            if (wy < minY || wy >= maxY) continue;
            int yBase = ly * CHUNK_SIZE * CHUNK_SIZE;
            for (int x = 0; x < CHUNK_SIZE; x++) {
                int xBase = yBase + x * CHUNK_SIZE;
                for (int z = 0; z < CHUNK_SIZE; z++) {
                    Material type = snapshot.getBlockType(x, wy, z);
                    int id = PaletteMapper.toPalette(type.name());
                    if (id != PaletteMapper.AIR) voxels[xBase + z] = (byte) id;
                }
            }
        }
        return base64Rle(voxels);
    }

    /** 逐字节 RLE：[id, run] 成对，run 最大 255。全空气区块也会压成很短的串。 */
    public static String base64Rle(byte[] voxels) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(voxels.length / 4 + 2);
        int i = 0;
        while (i < voxels.length) {
            byte value = voxels[i];
            int run = 1;
            while (i + run < voxels.length && voxels[i + run] == value && run < MAX_RUN) run++;
            out.write(value & 0xFF);
            out.write(run);
            i += run;
        }
        return Base64.getEncoder().encodeToString(out.toByteArray());
    }

    /** 单方块更新也用同一套调色板，前端 setBlock 后局部重网格化。 */
    public static int paletteOf(Material type) {
        return PaletteMapper.toPalette(type.name());
    }
}
