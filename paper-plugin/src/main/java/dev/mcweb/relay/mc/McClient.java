package dev.mcweb.relay.mc;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.zip.DataFormatException;
import java.util.zip.Deflater;
import java.util.zip.Inflater;

/**
 * 内嵌的 Minecraft Java 协议客户端（1.20.4 / protocol 765）。
 *
 * <p>插件以「真实玩家」身份通过本机回环 TCP 登录宿主服务器：服务端看到的是一个
 * 具名玩家（有 UUID、有背包、有位置），而不是伪造的会话。本类只做协议搬运，
 * 不实现任何游戏逻辑。</p>
 *
 * <p>线程模型：{@link #connect()} 在调用方线程（插件的工作线程）里阻塞运行，
 * 读循环直到断开。{@link #send} 可从任意线程调用（内部同步）。</p>
 */
public final class McClient {

    /** 协议版本：1.20.4。 */
    public static final int PROTOCOL_765 = 765;

    /** 一个物品槽：数字 itemId + 数量 + 映射出的名字/中文名/可放置方块调色板 id。 */
    public record Slot(int itemId, int count, String name, String label, int blockId) {
    }

    /** 空槽（服务器没给物品就是空手，绝不编造默认物品）。 */
    public static final Slot EMPTY_SLOT = new Slot(0, 0, null, null, 0);

    /** 上游事件回调，全部在读线程上触发。 */
    public interface Listener {
        void onLogin(int entityId, int gameMode, String worldName);

        void onPosition(double x, double y, double z, float yaw, float pitch);

        void onChunk(int chunkX, int chunkZ, String columnsBase64, String[] biomes);

        void onBlockChange(int x, int y, int z, int paletteId);

        void onMultiBlockChange(int chunkX, int chunkZ, int[] localX, int[] localY,
                                int[] localZ, int[] paletteId);

        void onUnloadChunk(int chunkX, int chunkZ);

        void onChat(String from, String text);

        void onHealth(float health, int food, float saturation);

        void onGamemode(int gameMode);

        void onInventory(int selected, Slot[] slots);

        /** 玩家列表新增/更新（player_info add_player）。 */
        void onPlayerAdd(String uuid, String name);

        /** 玩家列表移除（player_remove）。 */
        void onPlayerRemove(String uuid);

        /** 玩家实体生成（spawn_entity，type=player）。 */
        void onEntitySpawn(int entityId, String uuid, double x, double y, double z, float yaw, float pitch);

        /** 玩家实体移动/转向（绝对坐标，已由 McClient 累加）。 */
        void onEntityMove(int entityId, double x, double y, double z, float yaw, float pitch);

        /** 玩家实体销毁（entity_destroy）。 */
        void onEntityRemove(int entityId);

        void onDisconnect(String reason);

        void onError(String code, String message);
    }

    private static final int STATE_LOGIN = 0;
    private static final int STATE_CONFIGURATION = 1;
    private static final int STATE_PLAY = 2;
    private static final boolean DEBUG = Boolean.parseBoolean(System.getProperty("mcweb.debug", "false"));

    private final String host;
    private final int port;
    private final String username;
    private final Listener listener;
    private final java.util.function.Consumer<String> log;

    private Socket socket;
    private InputStream in;
    private OutputStream out;
    private volatile boolean closed;
    private int state = STATE_LOGIN;
    private int compressionThreshold = -1;
    private final Object writeLock = new Object();

    // 世界几何（由 login 包给出）
    private int minY = -64;
    private int worldHeight = 384;
    private int entityId = -1;
    private int gameMode = 0;
    private String worldName = "world";
    private boolean readySent = false;

    // biome 注册表（configuration 阶段 registry_data 下发）：registry id → 名字
    private volatile java.util.List<String> biomeNames = java.util.List.of();

    // 快捷栏（容器槽 36..44）与当前选中槽，完全由服务器包驱动
    private final Slot[] hotbar = new Slot[9];
    private int selectedSlot = 0;

    // 玩家实体追踪：uuid → 名字、entityId → uuid、entityId → 位置
    private final java.util.Map<UUID, String> playerNames = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Map<Integer, UUID> entityUuid = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Map<Integer, double[]> entityPos = new java.util.concurrent.ConcurrentHashMap<>();

    public McClient(String host, int port, String username, Listener listener,
                    java.util.function.Consumer<String> log) {
        this.host = host;
        this.port = port;
        this.username = username;
        this.listener = listener;
        this.log = log;
        java.util.Arrays.fill(hotbar, EMPTY_SLOT);
    }

    public boolean isClosed() { return closed; }

    /** 阻塞运行：连接、登录、进入 play 并持续读包，直到断开或出错。 */
    public void connect() {
        try {
            socket = new Socket();
            socket.setTcpNoDelay(true);
            socket.connect(new InetSocketAddress(host, port), 5000);
            socket.setSoTimeout(0);
            in = new BufferedInputStream(socket.getInputStream(), 1 << 16);
            out = socket.getOutputStream();

            sendHandshake();
            sendLoginStart();

            while (!closed) {
                byte[] body = readPacket();
                if (body == null) break;
                PacketBuf buf = new PacketBuf(body);
                int packetId = buf.readVarInt();
                if (DEBUG) {
                    String extra = "";
                    if (packetId == 0x37) {
                        StringBuilder sb = new StringBuilder();
                        for (int i = 0; i < body.length; i++) sb.append(String.format("%02x", body[i]));
                        extra = " hex=" + sb;
                    }
                    log.accept("[McClient] <- state=" + state + " id=0x" + Integer.toHexString(packetId) + " len=" + body.length + extra);
                }
                switch (state) {
                    case STATE_LOGIN -> handleLogin(packetId, buf);
                    case STATE_CONFIGURATION -> handleConfiguration(packetId, buf);
                    case STATE_PLAY -> handlePlay(packetId, buf);
                    default -> { }
                }
            }
        } catch (IOException e) {
            if (!closed) listener.onError("upstream_io", "上游连接中断: " + e.getMessage());
        } catch (RuntimeException e) {
            if (!closed) {
                log.accept("[McClient] 协议异常: " + e);
                listener.onError("upstream_protocol", "上游协议错误: " + e.getMessage());
            }
        } finally {
            close();
        }
    }

    public void close() {
        if (closed) return;
        closed = true;
        try {
            if (socket != null) socket.close();
        } catch (IOException ignored) {
            // 关闭失败无需处理
        }
    }

    // ---------------------------------------------------------------- 发送

    private void sendHandshake() throws IOException {
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.varInt(0x00);
        w.varInt(PROTOCOL_765);
        w.string(host);
        w.int16(port);
        w.varInt(2); // next state = login
        writePacket(w.toBytes());
    }

    private void sendLoginStart() throws IOException {
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.varInt(0x00);
        w.string(username);
        w.uuid(offlineUuid(username));
        writePacket(w.toBytes());
    }

    /** 离线模式 UUID：UUID.nameUUIDFromBytes("OfflinePlayer:" + name)。 */
    public static UUID offlineUuid(String name) {
        return UUID.nameUUIDFromBytes(("OfflinePlayer:" + name).getBytes(StandardCharsets.UTF_8));
    }

    /** 发送一个 play 阶段包（自动加压缩与长度前缀）。 */
    public void sendPlay(int packetId, PacketBuf.Writer payload) {
        if (closed) return;
        try {
            PacketBuf.Writer w = new PacketBuf.Writer();
            w.varInt(packetId);
            w.bytes(payload.toBytes());
            writePacket(w.toBytes());
        } catch (IOException e) {
            close();
        }
    }

    private void writePacket(byte[] body) throws IOException {
        if (DEBUG) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < Math.min(body.length, 24); i++) sb.append(String.format("%02x", body[i]));
            log.accept("[McClient] -> state=" + state + " len=" + body.length + " hex=" + sb);
        }
        synchronized (writeLock) {
            ByteArrayOutputStream frame = new ByteArrayOutputStream(body.length + 8);
            if (compressionThreshold >= 0) {
                if (body.length >= compressionThreshold) {
                    byte[] compressed = deflate(body);
                    VarInt.write(frame, VarInt.size(body.length) + compressed.length);
                    VarInt.write(frame, body.length);
                    frame.write(compressed, 0, compressed.length);
                } else {
                    VarInt.write(frame, VarInt.size(0) + body.length);
                    VarInt.write(frame, 0);
                    frame.write(body, 0, body.length);
                }
            } else {
                VarInt.write(frame, body.length);
                frame.write(body, 0, body.length);
            }
            out.write(frame.toByteArray());
            out.flush();
        }
    }

    private byte[] readPacket() throws IOException {
        int length = readVarIntFromStream();
        if (length < 0) return null;
        if (length == 0) return new byte[0];
        if (length > (2 << 20)) throw new IOException("包过大: " + length);
        byte[] body = in.readNBytes(length);
        if (body.length < length) return null;
        if (compressionThreshold < 0) return body;

        PacketBuf buf = new PacketBuf(body);
        int dataLength = buf.readVarInt();
        byte[] rest = buf.readRest();
        if (dataLength == 0) return rest;
        return inflate(rest, dataLength);
    }

    private int readVarIntFromStream() throws IOException {
        int result = 0;
        int shift = 0;
        while (true) {
            int b = in.read();
            if (b < 0) return -1;
            result |= (b & 0x7F) << shift;
            if ((b & 0x80) == 0) return result;
            shift += 7;
            if (shift > 35) throw new IOException("VarInt 过长");
        }
    }

    private static byte[] deflate(byte[] data) {
        Deflater d = new Deflater();
        d.setInput(data);
        d.finish();
        ByteArrayOutputStream bos = new ByteArrayOutputStream(data.length / 2 + 16);
        byte[] chunk = new byte[8192];
        while (!d.finished()) {
            int n = d.deflate(chunk);
            bos.write(chunk, 0, n);
        }
        d.end();
        return bos.toByteArray();
    }

    private static byte[] inflate(byte[] data, int expected) throws IOException {
        Inflater inf = new Inflater();
        inf.setInput(data);
        byte[] outBuf = new byte[expected];
        try {
            int n = inf.inflate(outBuf);
            if (n != expected) {
                // 少数实现会分多次输出，继续补齐
                int off = n;
                while (off < expected && !inf.finished()) {
                    int m = inf.inflate(outBuf, off, expected - off);
                    if (m == 0) break;
                    off += m;
                }
                if (off != expected) throw new IOException("解压长度不符: " + off + " != " + expected);
            }
            return outBuf;
        } catch (DataFormatException e) {
            throw new IOException("解压失败: " + e.getMessage());
        } finally {
            inf.end();
        }
    }

    // ---------------------------------------------------------------- 登录阶段

    private void handleLogin(int packetId, PacketBuf buf) throws IOException {
        switch (packetId) {
            case 0x00 -> { // disconnect
                listener.onDisconnect(buf.readString());
                close();
            }
            case 0x01 -> { // encryption_begin：正版验证，插件无法完成
                listener.onError("online_mode",
                    "服务器开启了正版验证（online-mode=true），Paper 插件中继无法完成正版加密握手。"
                        + "请改用 Node 网关（支持正版登录），或把服务器设为 offline。");
                close();
            }
            case 0x02 -> { // login_success
                buf.readUuid();
                buf.readString(); // username
                // 1.20.2+：先回 login_acknowledged（空包），服务端才切到 configuration 阶段。
                PacketBuf.Writer ack = new PacketBuf.Writer();
                ack.varInt(0x03);
                writePacket(ack.toBytes());
                state = STATE_CONFIGURATION;
                sendClientInformation();
            }
            case 0x03 -> { // set_compression
                compressionThreshold = buf.readVarInt();
            }
            case 0x04 -> { // login_plugin_request
                int messageId = buf.readVarInt();
                PacketBuf.Writer w = new PacketBuf.Writer();
                w.varInt(0x02); // login_plugin_response
                w.varInt(messageId);
                w.bool(false);  // understood = false
                writePacket(w.toBytes());
            }
            default -> { /* 忽略未知包 */ }
        }
    }

    private void sendClientInformation() throws IOException {
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.varInt(0x00); // client_information
        w.string("zh_cn");
        w.byte8(8);     // view distance
        w.varInt(0);    // chat mode = enabled
        w.bool(true);   // chat colors
        w.byte8(0x7F);  // displayed skin parts
        w.varInt(1);    // main hand = right
        w.bool(false);  // enable text filtering
        w.bool(true);   // allow server listings
        writePacket(w.toBytes());
    }

    // ---------------------------------------------------------------- configuration 阶段

    private void handleConfiguration(int packetId, PacketBuf buf) throws IOException {
        // 1.20.4（protocol 765）configuration 阶段包 id：
        // toClient 0x00 custom_payload / 0x01 disconnect / 0x02 finish_configuration /
        //          0x03 keep_alive / 0x04 ping / 0x05 registry_data / 0x09 tags
        // toServer 0x00 settings / 0x01 custom_payload / 0x02 finish_configuration /
        //          0x03 keep_alive / 0x04 pong / 0x05 resource_pack_receive
        switch (packetId) {
            case 0x01 -> { // disconnect
                listener.onDisconnect(buf.readString());
                close();
            }
            case 0x02 -> { // finish_configuration
                PacketBuf.Writer w = new PacketBuf.Writer();
                w.varInt(0x02); // finish_configuration (toServer)
                writePacket(w.toBytes());
                state = STATE_PLAY;
            }
            case 0x03 -> { // keep_alive
                long id = buf.readLong();
                PacketBuf.Writer w = new PacketBuf.Writer();
                w.varInt(0x03); // keep_alive (toServer)
                w.int64(id);
                writePacket(w.toBytes());
            }
            case 0x04 -> { // ping
                int id = buf.readInt();
                PacketBuf.Writer w = new PacketBuf.Writer();
                w.varInt(0x04); // pong (toServer)
                w.int32(id);
                writePacket(w.toBytes());
            }
            case 0x05 -> handleRegistryData(buf);
            default -> { /* custom_payload / tags / feature_flags 等忽略 */ }
        }
    }

    /**
     * configuration 阶段 {@code registry_data}（toClient 0x05）。
     *
     * <p>1.20.4 的负载是一个 anonymous NBT compound：key 为注册表名，value 为
     * {@code {type, value}}，{@code value} 是条目列表，每个条目含
     * {@code name}（identifier）、{@code id}（int，全局 id）与 {@code element}。</p>
     *
     * <p>只关心 {@code minecraft:worldgen/biome}：按 {@code id} 记录名字，
     * 供区块解码把 biome id 还原成名字（F3 显示真实 biome）。</p>
     */
    private void handleRegistryData(PacketBuf buf) {
        Object root = Nbt.parse(buf);
        if (!(root instanceof java.util.Map<?, ?> rootMap)) return;
        Object biomeReg = rootMap.get("minecraft:worldgen/biome");
        if (!(biomeReg instanceof java.util.Map<?, ?> reg)) return;
        Object value = reg.get("value");
        if (!(value instanceof java.util.List<?> entries)) return;
        java.util.List<String> names = new java.util.ArrayList<>();
        for (Object o : entries) {
            if (!(o instanceof java.util.Map<?, ?> e)) continue;
            Object idObj = e.get("id");
            Object nameObj = e.get("name");
            if (!(idObj instanceof Integer id) || !(nameObj instanceof String name)) continue;
            if (id < 0 || id > 4096) continue;
            while (names.size() <= id) names.add("unknown");
            names.set(id, name);
        }
        if (!names.isEmpty()) {
            biomeNames = java.util.Collections.unmodifiableList(names);
            if (DEBUG) log.accept("registry_data biome 条目 " + names.size() + " 个");
        }
    }

    // ---------------------------------------------------------------- play 阶段

    private void handlePlay(int packetId, PacketBuf buf) {
        PlayHandler.handle(this, packetId, buf);
    }

    // 供 PlayHandler 访问的内部状态
    int minY() { return minY; }
    int worldHeight() { return worldHeight; }
    java.util.List<String> biomeNames() { return biomeNames; }
    int entityId() { return entityId; }
    int gameMode() { return gameMode; }
    String worldName() { return worldName; }
    boolean readySent() { return readySent; }
    Listener listener() { return listener; }

    void setWorldGeometry(int minY, int worldHeight) {
        this.minY = minY;
        this.worldHeight = worldHeight;
    }

    void setLogin(int entityId, int gameMode, String worldName) {
        this.entityId = entityId;
        this.gameMode = gameMode;
        this.worldName = worldName;
    }

    void markReady() { this.readySent = true; }

    // ---------------------------------------------------------------- 背包状态

    /** 写入快捷栏槽（0..8）；越界忽略。 */
    void setHotbarSlot(int index, Slot slot) {
        if (index < 0 || index >= 9) return;
        hotbar[index] = slot == null ? EMPTY_SLOT : slot;
    }

    /** 设置当前选中槽（服务器 held_item_slot 包，允许负数，按 9 取模）。 */
    void setSelectedSlot(int slot) {
        selectedSlot = ((slot % 9) + 9) % 9;
    }

    /** 把当前快捷栏快照回调给监听者。 */
    void emitInventory() {
        listener.onInventory(selectedSlot, hotbar.clone());
    }

    // ---------------------------------------------------------------- 玩家实体追踪

    /** 玩家实体类型 id（1.20.4）。 */
    public static final int ENTITY_TYPE_PLAYER = 124;

    void addPlayer(UUID uuid, String name) {
        playerNames.put(uuid, name);
        listener.onPlayerAdd(uuid.toString(), name);
    }

    void removePlayers(java.util.List<UUID> uuids) {
        for (UUID u : uuids) {
            playerNames.remove(u);
            listener.onPlayerRemove(u.toString());
        }
    }

    void spawnEntity(int entityId, UUID uuid, int type, double x, double y, double z,
                     float yaw, float pitch) {
        if (type != ENTITY_TYPE_PLAYER) return;
        entityUuid.put(entityId, uuid);
        entityPos.put(entityId, new double[] {x, y, z, yaw, pitch});
        listener.onEntitySpawn(entityId, uuid.toString(), x, y, z, yaw, pitch);
    }

    void moveEntity(int entityId, double dx, double dy, double dz, float yaw, float pitch,
                    boolean hasRotation) {
        double[] p = entityPos.get(entityId);
        if (p == null) return;
        p[0] += dx;
        p[1] += dy;
        p[2] += dz;
        if (hasRotation) {
            p[3] = yaw;
            p[4] = pitch;
        }
        listener.onEntityMove(entityId, p[0], p[1], p[2], (float) p[3], (float) p[4]);
    }

    void teleportEntity(int entityId, double x, double y, double z, float yaw, float pitch) {
        double[] p = entityPos.get(entityId);
        if (p == null) return;
        p[0] = x;
        p[1] = y;
        p[2] = z;
        p[3] = yaw;
        p[4] = pitch;
        listener.onEntityMove(entityId, x, y, z, yaw, pitch);
    }

    void destroyEntities(int[] ids) {
        for (int id : ids) {
            if (entityUuid.remove(id) != null) {
                entityPos.remove(id);
                listener.onEntityRemove(id);
            }
        }
    }
}
