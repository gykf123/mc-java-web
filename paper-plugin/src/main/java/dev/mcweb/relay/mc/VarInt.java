package dev.mcweb.relay.mc;

import java.io.ByteArrayOutputStream;

/**
 * Minecraft 协议 VarInt / VarLong 编解码。
 *
 * <p>VarInt 每字节 7 位有效数据，最高位为续位，最多 5 字节；VarLong 最多 10 字节。
 * 与 {@code minecraft-protocol} 的 {@code readVarInt/writeVarInt} 行为一致。</p>
 */
public final class VarInt {

    private VarInt() {
    }

    /** 从 buf[pos] 起读一个 VarInt，返回 {值, 新位置}。越界或超长抛 IllegalArgumentException。 */
    public static long[] read(byte[] buf, int pos, int limit) {
        int value = 0;
        int shift = 0;
        int p = pos;
        while (true) {
            if (p >= limit) throw new IllegalArgumentException("VarInt 越界");
            int b = buf[p++] & 0xFF;
            value |= (b & 0x7F) << shift;
            if ((b & 0x80) == 0) break;
            shift += 7;
            if (shift > 35) throw new IllegalArgumentException("VarInt 过长");
        }
        return new long[] {value, p};
    }

    /** 读 VarLong（最多 10 字节）。 */
    public static long[] readLong(byte[] buf, int pos, int limit) {
        long value = 0L;
        int shift = 0;
        int p = pos;
        while (true) {
            if (p >= limit) throw new IllegalArgumentException("VarLong 越界");
            int b = buf[p++] & 0xFF;
            value |= (long) (b & 0x7F) << shift;
            if ((b & 0x80) == 0) break;
            shift += 7;
            if (shift > 70) throw new IllegalArgumentException("VarLong 过长");
        }
        return new long[] {value, p};
    }

    public static void write(ByteArrayOutputStream out, int value) {
        int v = value;
        while ((v & ~0x7F) != 0) {
            out.write((v & 0x7F) | 0x80);
            v >>>= 7;
        }
        out.write(v);
    }

    public static void writeLong(ByteArrayOutputStream out, long value) {
        long v = value;
        while ((v & ~0x7FL) != 0) {
            out.write((int) ((v & 0x7F) | 0x80));
            v >>>= 7;
        }
        out.write((int) v);
    }

    /** VarInt 编码后的字节数（用于计算包长前缀）。 */
    public static int size(int value) {
        int n = 1;
        int v = value;
        while ((v & ~0x7F) != 0) {
            n++;
            v >>>= 7;
        }
        return n;
    }
}
