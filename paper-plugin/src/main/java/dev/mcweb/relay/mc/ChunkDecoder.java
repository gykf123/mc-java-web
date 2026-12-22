package dev.mcweb.relay.mc;

import dev.mcweb.relay.world.ChunkCodec;

/**
 * 1.20.4（protocol 765）{@code map_chunk} 的 chunkData → 前端体素。
 *
 * <p>1.18+ 的区块数据是「每 section 一个调色板容器」：{@code blockCount short} +
 * block states 容器 + biome 容器。容器格式：{@code bitsPerValue u8}，
 * 0 表示单值（后跟一个 varint 单值，再跟 1 字节长度前缀 0），
 * ≤8（biome 为 ≤3）表示间接调色板（varint 数组），
 * &gt;8（biome &gt;3）表示直接全局 id；随后是 long 数组，每 long 存
 * {@code floor(64/bits)} 个值，值不跨 long 边界。</p>
 *
 * <p>只输出前端窗口 {@code [baseY, baseY+height)}（默认 0..127），窗口外的 section
 * 仍然解析（数据是连续的）但不写入。</p>
 */
public final class ChunkDecoder {

    public static final int CHUNK_SIZE = 16;
    private static final int SECTION_VOLUME = 4096;

    private ChunkDecoder() {
    }

    /** 解码结果：体素 + 窗口内每个 section 的 biome 名（缺失为 {@code null}）。 */
    public record Decoded(byte[] voxels, String[] biomes) {
    }

    /**
     * @param chunkData map_chunk 的 chunkData 字段（1.20.2+ 为 buffer 类型，
     *                  长度前缀已由调用方剥掉，内容直接是各 section）
     * @param minY      世界最低 y（1.20.4 为 -64）
     * @param worldHeight 世界总高度（1.20.4 为 384）
     * @param baseY     前端窗口基座（0）
     * @param height    前端窗口高度（128）
     * @param mapper    state id → 调色板 ID
     * @param biomeNames biome 注册表（下标 = biome 全局 id），可为空列表
     * @return 体素数组（索引 {@code (ly*16 + x)*16 + z}，值 0..15）+ 窗口内 section 的 biome 名
     */
    public static Decoded decode(byte[] chunkData, int minY, int worldHeight,
                                 int baseY, int height, StateIdMapper mapper,
                                 java.util.List<String> biomeNames) {
        byte[] voxels = new byte[CHUNK_SIZE * height * CHUNK_SIZE];
        String[] biomes = new String[height / CHUNK_SIZE];
        PacketBuf b = new PacketBuf(chunkData);

        int sections = worldHeight / CHUNK_SIZE;
        for (int si = 0; si < sections; si++) {
            try {
                decodeSection(b, voxels, biomes, si, minY, baseY, height, mapper, biomeNames);
            } catch (RuntimeException e) {
                throw new IllegalArgumentException("section " + si + " pos=" + b.pos()
                    + " remaining=" + b.remaining() + ": " + e.getMessage(), e);
            }
        }
        return new Decoded(voxels, biomes);
    }

    private static void decodeSection(PacketBuf b, byte[] voxels, String[] biomes, int si, int minY,
                                      int baseY, int height, StateIdMapper mapper,
                                      java.util.List<String> biomeNames) {
        {
            int blockCount = b.readShort();
            int sectionY = minY + si * CHUNK_SIZE;
            boolean inWindow = sectionY + CHUNK_SIZE > baseY && sectionY < baseY + height;

            // ---- block states ----
            int bits = b.readUnsignedByte();
            int[] palette = null;
            int single = 0;
            if (bits == 0) {
                single = b.readVarInt();
                b.readUnsignedByte(); // 单值容器的长度前缀（恒为 0）
            } else {
                if (bits <= 8) {
                    int n = b.readVarInt();
                    palette = new int[n];
                    for (int i = 0; i < n; i++) palette[i] = b.readVarInt();
                }
                int dataLen = b.readVarInt();
                long[] data = new long[dataLen];
                for (int i = 0; i < dataLen; i++) data[i] = b.readLong();

                if (inWindow && blockCount > 0) {
                    writeSection(voxels, data, palette, bits, sectionY - baseY, mapper);
                }
            }
            if (bits == 0 && inWindow && blockCount > 0 && single != 0) {
                int id = mapper.paletteOf(single);
                if (id > 0) fillSection(voxels, (byte) id, sectionY - baseY);
            }

            // ---- biomes（不用于渲染，但解析出 section 中心 biome 供 F3 核对）----
            int biomeBits = b.readUnsignedByte();
            int biomeId = -1;
            if (biomeBits == 0) {
                biomeId = b.readVarInt();
                b.readUnsignedByte(); // 单值容器的长度前缀（恒为 0）
            } else {
                int[] biomePalette = null;
                if (biomeBits <= 3) { // MAX_BITS_PER_BIOME = 3，超过即直接全局调色板
                    int n = b.readVarInt();
                    biomePalette = new int[n];
                    for (int i = 0; i < n; i++) biomePalette[i] = b.readVarInt();
                }
                int biomeLen = b.readVarInt();
                if (biomeLen > 0) {
                    long first = b.readLong();
                    int raw = (int) (first & ((1L << biomeBits) - 1));
                    biomeId = biomePalette == null ? raw
                        : (raw < biomePalette.length ? biomePalette[raw] : -1);
                    if (biomeLen > 1) b.skip((biomeLen - 1) * 8);
                }
            }
            int windowIdx = (sectionY - baseY) / CHUNK_SIZE;
            if (biomeId >= 0 && windowIdx >= 0 && windowIdx < biomes.length) {
                biomes[windowIdx] = biomeId < biomeNames.size()
                    ? biomeNames.get(biomeId) : "biome#" + biomeId;
            }
        }
    }

    private static void writeSection(byte[] voxels, long[] data, int[] palette, int bits,
                                     int localYBase, StateIdMapper mapper) {
        int perLong = 64 / bits;
        int mask = (1 << bits) - 1;
        for (int i = 0; i < SECTION_VOLUME; i++) {
            int li = i / perLong;
            if (li >= data.length) break;
            int raw = (int) ((data[li] >>> ((i % perLong) * bits)) & mask);
            int stateId = palette == null ? raw : (raw < palette.length ? palette[raw] : 0);
            if (stateId == 0) continue;
            int id = mapper.paletteOf(stateId);
            if (id <= 0) continue;
            int ly = localYBase + (i >> 8);
            if (ly < 0 || ly >= 128) continue;
            int x = (i >> 4) & 0xF;
            int z = i & 0xF;
            voxels[(ly * CHUNK_SIZE + x) * CHUNK_SIZE + z] = (byte) id;
        }
    }

    private static void fillSection(byte[] voxels, byte id, int localYBase) {
        for (int ly = localYBase; ly < localYBase + CHUNK_SIZE; ly++) {
            if (ly < 0 || ly >= 128) continue;
            int yBase = ly * CHUNK_SIZE * CHUNK_SIZE;
            for (int i = 0; i < CHUNK_SIZE * CHUNK_SIZE; i++) voxels[yBase + i] = id;
        }
    }

    /** 体素 → base64(RLE)，与 Node 网关/前端解码格式一致。 */
    public static String encodeRle(byte[] voxels) {
        return ChunkCodec.base64Rle(voxels);
    }
}
