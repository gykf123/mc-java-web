package dev.mcweb.relay.mc;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * 协议包读写缓冲（1.20.4 / protocol 765 的字段类型）。
 *
 * <p>只实现中继用到的类型：VarInt、String、long、int、short、byte、bool、UUID、
 * 位置（packed long）、字节数组。所有读取都做边界检查，畸形包抛
 * {@link IllegalArgumentException}，由调用方断开上游连接。</p>
 */
public final class PacketBuf {

    private final byte[] buf;
    private int pos;
    private final int limit;

    public PacketBuf(byte[] buf) {
        this(buf, 0, buf.length);
    }

    public PacketBuf(byte[] buf, int offset, int length) {
        this.buf = buf;
        this.pos = offset;
        this.limit = offset + length;
    }

    public int pos() { return pos; }
    public int remaining() { return limit - pos; }
    public boolean hasMore() { return pos < limit; }

    private void need(int n) {
        if (n < 0 || pos + n > limit) throw new IllegalArgumentException("包数据不足");
    }

    public int readVarInt() {
        long[] r = VarInt.read(buf, pos, limit);
        pos = (int) r[1];
        return (int) r[0];
    }

    public long readVarLong() {
        long[] r = VarInt.readLong(buf, pos, limit);
        pos = (int) r[1];
        return r[0];
    }

    public int readInt() {
        need(4);
        int v = ((buf[pos] & 0xFF) << 24) | ((buf[pos + 1] & 0xFF) << 16)
            | ((buf[pos + 2] & 0xFF) << 8) | (buf[pos + 3] & 0xFF);
        pos += 4;
        return v;
    }

    public long readLong() {
        need(8);
        long v = 0L;
        for (int i = 0; i < 8; i++) v = (v << 8) | (buf[pos + i] & 0xFFL);
        pos += 8;
        return v;
    }

    public short readShort() {
        need(2);
        int v = ((buf[pos] & 0xFF) << 8) | (buf[pos + 1] & 0xFF);
        pos += 2;
        return (short) v;
    }

    public int readUnsignedShort() {
        need(2);
        int v = ((buf[pos] & 0xFF) << 8) | (buf[pos + 1] & 0xFF);
        pos += 2;
        return v;
    }

    public byte readByte() {
        need(1);
        return buf[pos++];
    }

    public int readUnsignedByte() {
        need(1);
        return buf[pos++] & 0xFF;
    }

    public boolean readBool() {
        return readByte() != 0;
    }

    public float readFloat() {
        return Float.intBitsToFloat(readInt());
    }

    public double readDouble() {
        return Double.longBitsToDouble(readLong());
    }

    public String readString(int maxChars) {
        int len = readVarInt();
        if (len < 0 || len > maxChars * 4) throw new IllegalArgumentException("字符串过长: " + len);
        need(len);
        String s = new String(buf, pos, len, StandardCharsets.UTF_8);
        pos += len;
        return s;
    }

    public String readString() {
        return readString(32767);
    }

    /**
     * 读 NBT 字符串：长度是 unsigned short（Java DataOutput.writeUTF 格式），
     * 不是 VarInt。NBT 负载里的所有字符串（含 compound 的字段名）都用这个。
     */
    public String readNbtString() {
        int len = readUnsignedShort();
        need(len);
        String s = new String(buf, pos, len, StandardCharsets.UTF_8);
        pos += len;
        return s;
    }

    public UUID readUuid() {
        long msb = readLong();
        long lsb = readLong();
        return new UUID(msb, lsb);
    }

    public byte[] readBytes(int n) {
        need(n);
        byte[] out = new byte[n];
        System.arraycopy(buf, pos, out, 0, n);
        pos += n;
        return out;
    }

    /** 读剩余全部字节（不移动 pos 之外的语义：读完即到 limit）。 */
    public byte[] readRest() {
        return readBytes(remaining());
    }

    public void skip(int n) {
        need(n);
        pos += n;
    }

    /** 读 1.14+ 的 packed position（x 26 位最高、z 26 位、y 12 位最低）。 */
    public long readPosition() {
        return readLong();
    }

    /** packed position → x。 */
    public static int posX(long packed) {
        return (int) (packed >> 38);
    }

    /** packed position → y（12 位有符号）。 */
    public static int posY(long packed) {
        return (int) (packed << 52 >> 52);
    }

    /** packed position → z。 */
    public static int posZ(long packed) {
        return (int) (packed << 26 >> 38);
    }

    /** 跳过 NBT（1.20.4 的 anonymous NBT：根 tag 类型字节 + 负载）。 */
    public void skipNbt() {
        int type = readByte() & 0xFF;
        if (type == 0) return;
        skipNbtPayload(type);
    }

    /** 跳过 anonOptionalNbt（先一个 byte，0 表示无 NBT）。 */
    public void skipOptionalNbt() {
        int type = readByte() & 0xFF;
        if (type == 0) return;
        skipNbtPayload(type);
    }

    /** 跳过 NBT 负载（不含根 tag 类型字节）。供 {@link NbtText} 复用。 */
    public void skipNbtPayload(int type) {
        switch (type) {
            case 1 -> skip(1);            // byte
            case 2 -> skip(2);            // short
            case 3 -> skip(4);            // int
            case 4 -> skip(8);            // long
            case 5 -> skip(4);            // float
            case 6 -> skip(8);            // double
            case 7 -> { int n = readInt(); skip(n); }          // byte array
            case 8 -> readNbtString();                        // string
            case 9 -> {                                        // list
                int elem = readByte() & 0xFF;
                int n = readInt();
                for (int i = 0; i < n; i++) skipNbtPayload(elem);
            }
            case 10 -> {                                       // compound
                while (true) {
                    int t = readByte() & 0xFF;
                    if (t == 0) break;
                    readNbtString();                           // name
                    skipNbtPayload(t);
                }
            }
            case 11 -> { int n = readInt(); skip(n * 4); }     // int array
            case 12 -> { int n = readInt(); skip(n * 8); }     // long array
            default -> throw new IllegalArgumentException("未知 NBT tag: " + type);
        }
    }

    /** 写缓冲：构造发往上游的包。 */
    public static final class Writer {
        private final ByteArrayOutputStream out = new ByteArrayOutputStream(64);

        public Writer varInt(int v) { VarInt.write(out, v); return this; }
        public Writer varLong(long v) { VarInt.writeLong(out, v); return this; }
        public Writer int32(int v) {
            out.write((v >>> 24) & 0xFF); out.write((v >>> 16) & 0xFF);
            out.write((v >>> 8) & 0xFF); out.write(v & 0xFF);
            return this;
        }
        public Writer int64(long v) {
            for (int i = 7; i >= 0; i--) out.write((int) ((v >>> (i * 8)) & 0xFF));
            return this;
        }
        public Writer int16(int v) {
            out.write((v >>> 8) & 0xFF); out.write(v & 0xFF);
            return this;
        }
        public Writer byte8(int v) { out.write(v & 0xFF); return this; }
        public Writer bool(boolean v) { out.write(v ? 1 : 0); return this; }
        public Writer float32(float v) { return int32(Float.floatToIntBits(v)); }
        public Writer float64(double v) { return int64(Double.doubleToLongBits(v)); }
        public Writer string(String s) {
            byte[] b = s.getBytes(StandardCharsets.UTF_8);
            varInt(b.length);
            out.write(b, 0, b.length);
            return this;
        }
        public Writer uuid(UUID u) {
            int64(u.getMostSignificantBits());
            int64(u.getLeastSignificantBits());
            return this;
        }
        public Writer bytes(byte[] b) { out.write(b, 0, b.length); return this; }

        public byte[] toBytes() { return out.toByteArray(); }
        public int size() { return out.size(); }
    }
}
