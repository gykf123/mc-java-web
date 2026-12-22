package dev.mcweb.relay.mc;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 1.20.4 anonymous NBT 的通用解析（只用于 configuration 阶段的 {@code registry_data}）。
 *
 * <p>1.20.4 的 {@code registry_data} 是一个 NBT compound：key 为注册表名
 * （如 {@code minecraft:worldgen/biome}），value 为 {@code {type, value}}，
 * 其中 {@code value} 是条目列表，每个条目含 {@code name}（identifier）、
 * {@code id}（int，即全局 id）与 {@code element}（注册表内容）。</p>
 *
 * <p>解析结果映射：compound → {@link LinkedHashMap}，list → {@link ArrayList}，
 * string → {@link String}，int → {@link Integer}，long → {@link Long}，
 * byte array → {@code byte[]}，int array → {@code int[]}，long array → {@code long[]}。</p>
 */
public final class Nbt {

    private Nbt() {
    }

    /** 解析一个 anonymous NBT 根（类型字节 + 负载）；类型 0 返回 {@code null}。 */
    public static Object parse(PacketBuf b) {
        int type = b.readUnsignedByte();
        if (type == 0) return null;
        return read(b, type);
    }

    /** 按 tag 类型读取负载（不含类型字节本身）。 */
    public static Object read(PacketBuf b, int type) {
        switch (type) {
            case 1 -> { return b.readByte(); }
            case 2 -> { return b.readShort(); }
            case 3 -> { return b.readInt(); }
            case 4 -> { return b.readLong(); }
            case 5 -> { return b.readFloat(); }
            case 6 -> { return b.readDouble(); }
            case 7 -> { return b.readBytes(b.readInt()); }
            case 8 -> { return b.readNbtString(); }
            case 9 -> {
                int elem = b.readUnsignedByte();
                int n = b.readInt();
                if (n < 0 || n > 1_000_000) throw new IllegalArgumentException("NBT list 长度非法: " + n);
                List<Object> list = new ArrayList<>(Math.min(n, 4096));
                for (int i = 0; i < n; i++) list.add(read(b, elem));
                return list;
            }
            case 10 -> {
                Map<String, Object> map = new LinkedHashMap<>();
                while (true) {
                    int t = b.readUnsignedByte();
                    if (t == 0) break;
                    String name = b.readNbtString();
                    map.put(name, read(b, t));
                }
                return map;
            }
            case 11 -> {
                int n = b.readInt();
                if (n < 0 || n > 1_000_000) throw new IllegalArgumentException("NBT int array 长度非法: " + n);
                int[] a = new int[n];
                for (int i = 0; i < n; i++) a[i] = b.readInt();
                return a;
            }
            case 12 -> {
                int n = b.readInt();
                if (n < 0 || n > 1_000_000) throw new IllegalArgumentException("NBT long array 长度非法: " + n);
                long[] a = new long[n];
                for (int i = 0; i < n; i++) a[i] = b.readLong();
                return a;
            }
            default -> throw new IllegalArgumentException("未知 NBT tag: " + type);
        }
    }
}
