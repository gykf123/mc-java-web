package dev.mcweb.relay.net;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.mcweb.relay.McWebRelayPlugin;
import dev.mcweb.relay.RelayConfig;
import dev.mcweb.relay.ServerBridge;
import dev.mcweb.relay.world.ChunkCodec;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;
import org.bukkit.Bukkit;
import org.bukkit.Chunk;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Player;
import org.java_websocket.WebSocket;

/**
 * 单个浏览器会话：持有 WS 连接、会话坐标与待发送区块队列。
 *
 * <p>会话身份不是 Bukkit Player（不占用服务端玩家名额，也不参与原版战斗/饥饿等
 * 玩家机制），因此它不等同于一个真实客户端登录的玩家。正在改造为「纯协议中继」
 * 形态：由插件向 127.0.0.1 发起真实 TCP 登录，服务端看到的就是具名真实玩家。
 * 在完成前，本类维持旧形态，默认只读（{@code allow-block-edit=false}）。</p>
 */
public final class RelaySession {

    private static final Pattern USERNAME = Pattern.compile("^[A-Za-z0-9_]{3,16}$");
    private static final int MAX_CHUNK_QUEUE = 256;

    private final McWebRelayPlugin plugin;
    private final RelayConfig config;
    private final ServerBridge bridge;
    private final RelayServer server;
    private final WebSocket conn;
    private final String id;
    private final AtomicLong lastMove = new AtomicLong(0);
    private final AtomicLong lastChat = new AtomicLong(0);
    private final Deque<long[]> chunkQueue = new ArrayDeque<>();
    private final Set<Long> sentChunks = new HashSet<>();

    private volatile boolean ready;
    private volatile String username = "web_player";
    private volatile double x = 0.5, y = 80, z = 0.5;
    private volatile float yaw = 0f, pitch = 0f;
    private int viewRadius;
    private int tokens;
    private long lastRefill;

    public RelaySession(McWebRelayPlugin plugin, RelayConfig config, ServerBridge bridge,
                        RelayServer server, WebSocket conn, String id) {
        this.plugin = plugin;
        this.config = config;
        this.bridge = bridge;
        this.server = server;
        this.conn = conn;
        this.id = id;
        this.viewRadius = config.renderRadius();
        this.tokens = config.rateLimitPerSecond();
        this.lastRefill = System.nanoTime();
    }

    public String id() { return id; }
    public String username() { return username; }
    public double x() { return x; }
    public double y() { return y; }
    public double z() { return z; }
    public float yaw() { return yaw; }
    public float pitch() { return pitch; }
    public boolean ready() { return ready; }

    public void onText(String raw) {
        if (raw == null || raw.isEmpty()) return;
        if (raw.length() > Protocol.MAX_FRAME_BYTES) {
            send(Protocol.error("bad_frame", "帧过大"));
            return;
        }
        if (!takeToken()) {
            send(Protocol.error("rate_limited", "发送过快"));
            return;
        }

        JsonObject msg;
        try {
            JsonElement el = JsonParser.parseString(raw);
            if (!el.isJsonObject()) throw new IllegalArgumentException("not object");
            msg = el.getAsJsonObject();
        } catch (Exception e) {
            send(Protocol.error("bad_json", "无法解析消息"));
            return;
        }

        String type = optString(msg, "type");
        if (type == null) {
            send(Protocol.error("bad_message", "缺少 type"));
            return;
        }
        switch (type) {
            case "hello" -> handleHello(msg);
            case "move" -> handleMove(msg);
            case "chat" -> handleChat(msg);
            case "block_set" -> handleBlockSet(msg);
            case "viewport" -> handleViewport(msg);
            case "chunk_request" -> handleChunkRequest(msg);
            case "ping" -> handlePing(msg);
            default -> send(Protocol.error("unknown_type", "未知消息类型: " + type));
        }
    }

    private void handleHello(JsonObject msg) {
        String name = optString(msg, "username");
        if (name == null || !USERNAME.matcher(name).matches()) {
            send(Protocol.error("bad_username", "用户名需 3-16 位字母数字下划线"));
            return;
        }
        if (ready) {
            send(Protocol.error("already_hello", "会话已初始化"));
            return;
        }
        this.username = name;
        this.ready = true;

        World world = mainWorld();
        Location spawn = world == null ? new Location(null, 0.5, 80, 0.5) : world.getSpawnLocation();
        this.x = spawn.getX() + 0.5;
        this.y = Math.max(spawn.getY(), config.baseY() + 2);
        this.z = spawn.getZ() + 0.5;

        // 让前端立刻有东西可看：把视野内的区块排进队列。
        enqueueViewport();

        var identity = new Protocol.RelayIdentity(
            username, plugin.serverVersion(), plugin.worldSeed(), viewRadius,
            x, y, z, yaw, pitch, false);
        send(Protocol.welcome(identity, motd(), config.notice(), config.baseY()));

        bridge.onSessionReady(this);
        plugin.getLogger().info("会话 " + id + " 以 " + username + " 进入世界 @ "
            + String.format("%.1f, %.1f, %.1f", x, y, z));
    }

    private void handleMove(JsonObject msg) {
        if (!ready) {
            send(Protocol.error("not_ready", "请先发送 hello"));
            return;
        }
        long now = System.currentTimeMillis();
        long last = lastMove.get();
        if (now - last < Protocol.MOVE_INTERVAL_MS) return;
        lastMove.set(now);

        Double nx = optDouble(msg, "x"), ny = optDouble(msg, "y"), nz = optDouble(msg, "z");
        Double nyaw = optDouble(msg, "yaw"), npitch = optDouble(msg, "pitch");
        if (nx == null || ny == null || nz == null || nyaw == null || npitch == null) {
            send(Protocol.error("bad_move", "move 字段非法"));
            return;
        }
        if (Math.abs(nx) > 32000 || Math.abs(nz) > 32000 || ny < config.baseY() || ny > 320) {
            send(Protocol.error("move_out_of_range", "坐标越界"));
            return;
        }

        boolean chunkChanged = chunkOf(x) != chunkOf(nx) || chunkOf(z) != chunkOf(nz);
        this.x = nx;
        this.y = ny;
        this.z = nz;
        this.yaw = nyaw.floatValue();
        this.pitch = npitch.floatValue();

        // 广播给其他浏览器会话
        JsonObject out = Protocol.msg("player_move");
        out.add("player", toJson());
        server.broadcastExcept(id, out);

        if (chunkChanged) enqueueViewport();
    }

    private void handleChat(JsonObject msg) {
        if (!ready) {
            send(Protocol.error("not_ready", "请先发送 hello"));
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastChat.get() < Protocol.CHAT_INTERVAL_MS) {
            send(Protocol.error("chat_rate_limited", "说话太快"));
            return;
        }
        String text = optString(msg, "text");
        if (text == null) {
            send(Protocol.error("bad_chat", "缺少 text"));
            return;
        }
        text = text.replaceAll("[\\u0000-\\u001f\\u007f]", "").trim();
        if (text.isEmpty()) {
            send(Protocol.error("empty_chat", "空消息"));
            return;
        }
        if (text.length() > 256) text = text.substring(0, 256);
        lastChat.set(now);

        // 1) 进服务端聊天（其他真玩家可见）
        bridge.broadcastChat(this, text);

        // 2) 回显给所有浏览器会话（含自己）
        JsonObject out = Protocol.msg("chat");
        out.addProperty("from", username);
        out.addProperty("text", text);
        out.addProperty("ts", now);
        server.broadcast(out);
    }

    private void handleBlockSet(JsonObject msg) {
        if (!ready) {
            send(Protocol.error("not_ready", "请先发送 hello"));
            return;
        }
        Integer bx = optInt(msg, "x"), by = optInt(msg, "y"), bz = optInt(msg, "z");
        Integer blockId = optInt(msg, "id");
        if (bx == null || by == null || bz == null || blockId == null) {
            send(Protocol.error("bad_block_set", "block_set 字段非法"));
            return;
        }
        if (Math.abs(bx) > 32000 || Math.abs(bz) > 32000 || by < config.baseY() || by > 255) {
            send(Protocol.error("block_out_of_range", "方块坐标越界"));
            return;
        }
        if (blockId < 0 || blockId > 255) {
            send(Protocol.error("bad_block_id", "方块 ID 越界"));
            return;
        }

        if (!config.allowBlockEdit()) {
            send(Protocol.error("read_only", "本服务器默认只读：服主开启 allow-block-edit 后才能修改方块"));
            return;
        }
        bridge.applyBlockSet(this, bx, by, bz, blockId);

        JsonObject out = Protocol.msg("block_set");
        out.addProperty("x", bx);
        out.addProperty("y", by);
        out.addProperty("z", bz);
        out.addProperty("id", blockId);
        out.addProperty("by", username);
        server.broadcast(out);
    }

    private void handleViewport(JsonObject msg) {
        Integer radius = optInt(msg, "radius");
        if (radius == null) {
            send(Protocol.error("bad_viewport", "radius 非法"));
            return;
        }
        int clamped = Math.min(4, Math.max(1, radius));
        if (clamped != viewRadius) {
            viewRadius = clamped;
            enqueueViewport();
        }
    }

    private void handleChunkRequest(JsonObject msg) {
        if (!ready) return;
        Integer cx = optInt(msg, "cx"), cz = optInt(msg, "cz");
        if (cx == null || cz == null) {
            send(Protocol.error("bad_chunk_request", "cx/cz 非法"));
            return;
        }
        if (Math.abs(cx) > 2000 || Math.abs(cz) > 2000) {
            send(Protocol.error("chunk_out_of_range", "区块坐标越界"));
            return;
        }
        // 客户端主动点名要的区块：已发过就不重发，避免放大流量。
        long key = key(cx, cz);
        if (sentChunks.contains(key)) return;
        if (chunkQueue.size() >= MAX_CHUNK_QUEUE) return;
        chunkQueue.add(new long[] {cx, cz});
    }

    private void handlePing(JsonObject msg) {
        Double t = optDouble(msg, "t");
        JsonObject pong = Protocol.msg("pong");
        pong.addProperty("t", t == null ? 0 : t);
        send(pong);
    }

    /** 把视野内缺失的区块排进队列（近的优先）。 */
    public void enqueueViewport() {
        int pcx = chunkOf(x), pcz = chunkOf(z);
        int r = viewRadius;
        for (int d = 0; d <= r; d++) {
            for (int dx = -d; dx <= d; dx++) {
                for (int dz = -d; dz <= d; dz++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) != d) continue;
                    int cx = pcx + dx, cz = pcz + dz;
                    long k = key(cx, cz);
                    if (sentChunks.contains(k)) continue;
                    if (chunkQueue.size() >= MAX_CHUNK_QUEUE) return;
                    chunkQueue.add(new long[] {cx, cz});
                }
            }
        }
    }

    /** 主线程调用：编码并发送队首区块。 */
    public void flushOneChunk() {
        if (!ready || conn == null || !conn.isOpen()) return;
        long[] next = chunkQueue.poll();
        if (next == null) return;
        int cx = (int) next[0], cz = (int) next[1];
        long k = key(cx, cz);
        if (!sentChunks.add(k)) return;

        World world = mainWorld();
        if (world == null) return;
        try {
            // 未加载的区块不强制加载：避免玩家把服务器内存拖爆。
            if (!world.isChunkLoaded(cx, cz)) {
                sendEmptyChunk(cx, cz);
                return;
            }
            Chunk chunk = world.getChunkAt(cx, cz);
            var snapshot = chunk.getChunkSnapshot(false, false, false);
            String cols = ChunkCodec.encode(snapshot, config.baseY(), Protocol.WORLD_HEIGHT,
                world.getMinHeight(), world.getMaxHeight());
            sendChunk(cx, cz, cols);
        } catch (Exception e) {
            plugin.getLogger().warning("区块 " + cx + "," + cz + " 编码失败: " + e.getMessage());
        }
    }

    private void sendEmptyChunk(int cx, int cz) {
        byte[] zeros = new byte[Protocol.CHUNK_SIZE * Protocol.CHUNK_SIZE * Protocol.WORLD_HEIGHT];
        sendChunk(cx, cz, ChunkCodec.base64Rle(zeros));
    }

    private void sendChunk(int cx, int cz, String cols) {
        JsonObject out = Protocol.msg("chunk");
        out.addProperty("cx", cx);
        out.addProperty("cz", cz);
        out.addProperty("cols", cols);
        send(out);
    }

    public void sendPlayers() {
        JsonArray arr = new JsonArray();
        for (RelaySession s : server.sessions()) {
            if (s == this || !s.ready()) continue;
            arr.add(s.toJson());
        }
        JsonObject out = Protocol.msg("players");
        out.add("players", arr);
        send(out);
    }

    public void sendPlayerJoinFor(RelaySession other) {
        JsonObject out = Protocol.msg("player_move");
        out.add("player", other.toJson());
        send(out);
    }

    public void sendPlayerLeave() {
        JsonObject out = Protocol.msg("player_leave");
        out.addProperty("id", id);
        server.broadcastExcept(id, out);
    }

    public JsonObject toJson() {
        JsonObject p = new JsonObject();
        p.addProperty("id", id);
        p.addProperty("name", username);
        p.addProperty("x", x);
        p.addProperty("y", y);
        p.addProperty("z", z);
        p.addProperty("yaw", yaw);
        p.addProperty("pitch", pitch);
        return p;
    }

    /** 服务端侧发生的变化（真玩家挖/放方块）转发给浏览器。 */
    public void pushBlockSet(int bx, int by, int bz, int blockId) {
        JsonObject out = Protocol.msg("block_set");
        out.addProperty("x", bx);
        out.addProperty("y", by);
        out.addProperty("z", bz);
        out.addProperty("id", blockId);
        send(out);
    }

    public void pushChat(String from, String text) {
        JsonObject out = Protocol.msg("chat");
        out.addProperty("from", from);
        out.addProperty("text", text);
        out.addProperty("ts", System.currentTimeMillis());
        send(out);
    }

    public void send(JsonObject msg) {
        if (conn == null || !conn.isOpen()) return;
        try {
            conn.send(msg.toString());
        } catch (Exception e) {
            plugin.getLogger().warning("发送失败(" + id + "): " + e.getMessage());
        }
    }

    public void close() {
        ready = false;
        sendPlayerLeave();
        chunkQueue.clear();
        sentChunks.clear();
    }

    private boolean takeToken() {
        long now = System.nanoTime();
        long elapsedMs = (now - lastRefill) / 1_000_000L;
        if (elapsedMs > 0) {
            int add = (int) (elapsedMs * config.rateLimitPerSecond() / 1000L);
            if (add > 0) {
                tokens = Math.min(config.rateLimitPerSecond(), tokens + add);
                lastRefill = now;
            }
        }
        if (tokens <= 0) return false;
        tokens--;
        return true;
    }

    private String motd() {
        List<World> worlds = Bukkit.getWorlds();
        String worldName = worlds.isEmpty() ? "world" : worlds.get(0).getName();
        return "Paper 服务器 " + worldName + " · 在线浏览器用户 " + Math.max(0, server.sessionCount() - 1);
    }

    private World mainWorld() {
        List<World> worlds = Bukkit.getWorlds();
        return worlds.isEmpty() ? null : worlds.get(0);
    }

    public static int chunkOf(double coord) {
        return (int) Math.floor(coord / 16.0);
    }

    private static long key(int cx, int cz) {
        return ((long) cx << 32) ^ (cz & 0xFFFFFFFFL);
    }

    private static String optString(JsonObject o, String k) {
        JsonElement e = o.get(k);
        return e != null && e.isJsonPrimitive() && e.getAsJsonPrimitive().isString() ? e.getAsString() : null;
    }

    private static Double optDouble(JsonObject o, String k) {
        JsonElement e = o.get(k);
        if (e == null || !e.isJsonPrimitive() || !e.getAsJsonPrimitive().isNumber()) return null;
        double v = e.getAsDouble();
        return Double.isFinite(v) ? v : null;
    }

    private static Integer optInt(JsonObject o, String k) {
        JsonElement e = o.get(k);
        if (e == null || !e.isJsonPrimitive() || !e.getAsJsonPrimitive().isNumber()) return null;
        double v = e.getAsDouble();
        if (!Double.isFinite(v) || v != Math.floor(v)) return null;
        if (v < Integer.MIN_VALUE || v > Integer.MAX_VALUE) return null;
        return (int) v;
    }
}
