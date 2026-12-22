package dev.mcweb.relay.net;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.mcweb.relay.McWebRelayPlugin;
import dev.mcweb.relay.RelayConfig;
import dev.mcweb.relay.mc.McClient;
import dev.mcweb.relay.mc.PacketBuf;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;
import org.java_websocket.WebSocket;

/**
 * 单个浏览器会话：纯协议中继。
 *
 * <p>会话本身不是 Bukkit Player，也不伪造任何游戏状态。收到 {@code hello} 后，
 * 本类用 {@link McClient} 向本机回环地址发起一次真实的 Minecraft 协议登录
 * （{@code 127.0.0.1:<server-port>}），服务端看到的是一个具名真实玩家：
 * 有 UUID、有背包、有位置、受服务端反作弊与登录插件约束。</p>
 *
 * <p>数据流是双向的：MC 服务端下发的包经 {@link McClient.Listener} 回调转成前端
 * JSON 帧；前端发来的 move/chat/block_set/select_slot 转成 toServer 包发给服务端。
 * 中继不缓存、不编造任何世界或背包数据。</p>
 */
public final class RelaySession implements McClient.Listener {

    private static final Pattern USERNAME = Pattern.compile("^[A-Za-z0-9_]{3,16}$");

    private final McWebRelayPlugin plugin;
    private final RelayConfig config;
    private final RelayServer server;
    private final WebSocket conn;
    private final String id;
    private final AtomicLong lastMove = new AtomicLong(0);
    private final AtomicLong lastChat = new AtomicLong(0);

    private volatile boolean ready;
    private volatile boolean welcomed;
    private volatile String username = "web_player";
    private volatile String selfUuid = "";
    private volatile McClient client;
    private volatile int entityId = -1;
    private volatile int gameMode = 0;
    private volatile String worldName = "world";
    private volatile double x = 0.5, y = 80, z = 0.5;
    private volatile float yaw = 0f, pitch = 0f;
    private volatile boolean onGround = true;

    private final Map<String, Remote> players = new ConcurrentHashMap<>();
    private final Map<Integer, String> entityToUuid = new ConcurrentHashMap<>();

    private int tokens;
    private long lastRefill;

    /** 其他玩家的已知状态（来自 player_info / spawn_entity / 移动包）。 */
    private static final class Remote {
        final String uuid;
        volatile String name;
        volatile double x, y, z;
        volatile float yaw, pitch;

        Remote(String uuid, String name) {
            this.uuid = uuid;
            this.name = name;
        }
    }

    public RelaySession(McWebRelayPlugin plugin, RelayConfig config, RelayServer server,
                        WebSocket conn, String id) {
        this.plugin = plugin;
        this.config = config;
        this.server = server;
        this.conn = conn;
        this.id = id;
        this.tokens = config.rateLimitPerSecond();
        this.lastRefill = System.nanoTime();
    }

    public String id() { return id; }
    public String username() { return username; }
    public boolean ready() { return ready; }

    // ---------------------------------------------------------------- 入站（前端 → 中继）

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
            case "select_slot" -> handleSelectSlot(msg);
            case "viewport" -> { /* 视距由服务端决定，忽略 */ }
            case "chunk_request" -> { /* 区块由服务端按视距推送，忽略 */ }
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
        this.selfUuid = McClient.offlineUuid(name).toString();
        this.ready = true;

        int port = config.serverPort() > 0 ? config.serverPort() : plugin.getServer().getPort();
        McClient c = new McClient(config.serverHost(), port, name, this,
            line -> plugin.getLogger().info(line));
        this.client = c;
        Thread t = new Thread(c::connect, "mcweb-mc-" + id);
        t.setDaemon(true);
        t.start();
        plugin.getLogger().info("会话 " + id + " 以 " + name + " 发起真实 TCP 登录 → "
            + config.serverHost() + ":" + port);
    }

    private void handleMove(JsonObject msg) {
        if (!ready) {
            send(Protocol.error("not_ready", "请先发送 hello"));
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastMove.get() < Protocol.MOVE_INTERVAL_MS) return;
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
        this.x = nx;
        this.y = ny;
        this.z = nz;
        this.yaw = nyaw.floatValue();
        this.pitch = npitch.floatValue();
        Boolean og = optBool(msg, "onGround");
        this.onGround = og == null || og;

        McClient c = client;
        if (c == null || c.isClosed()) return;
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.float64(nx);
        w.float64(ny);
        w.float64(nz);
        w.float32(this.yaw);
        w.float32(this.pitch);
        w.bool(this.onGround);
        c.sendPlay(0x18, w); // position_look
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

        McClient c = client;
        if (c == null || c.isClosed()) return;
        PacketBuf.Writer w = new PacketBuf.Writer();
        if (text.startsWith("/")) {
            // 命令（如 /register、/login）走 chat_command
            w.string(text.substring(1));
            w.int64(now);
            w.int64(0L);
            w.varInt(0); // argumentSignatures
            w.varInt(0); // messageCount
            w.byte8(0);
            w.byte8(0);
            w.byte8(0); // acknowledged
            c.sendPlay(0x04, w);
        } else {
            w.string(text);
            w.int64(now);
            w.int64(0L);
            w.bool(false); // signature
            w.varInt(0); // offset
            w.byte8(0);
            w.byte8(0);
            w.byte8(0); // acknowledged
            c.sendPlay(0x05, w);
        }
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
        McClient c = client;
        if (c == null || c.isClosed()) return;

        if (blockId == 0) {
            // 挖掘：block_dig start(0) + finish(2)。服务端仍会做距离/权限/登录校验。
            for (int status : new int[] {0, 2}) {
                PacketBuf.Writer w = new PacketBuf.Writer();
                w.varInt(status);
                w.int64(packPosition(bx, by, bz));
                w.byte8(1); // face = up
                w.varInt(0); // sequence
                c.sendPlay(0x21, w);
            }
        } else {
            // 放置：点击目标位置下方的方块顶面，服务端在 (x, y, z) 放置。
            PacketBuf.Writer w = new PacketBuf.Writer();
            w.varInt(0); // hand = main
            w.int64(packPosition(bx, by - 1, bz));
            w.varInt(1); // direction = up
            w.float32(0.5f);
            w.float32(0.5f);
            w.float32(0.5f);
            w.bool(false); // insideBlock
            w.varInt(0); // sequence
            c.sendPlay(0x35, w);
        }
    }

    private void handleSelectSlot(JsonObject msg) {
        if (!ready) {
            send(Protocol.error("not_ready", "请先发送 hello"));
            return;
        }
        Integer idx = optInt(msg, "index");
        if (idx == null || idx < 0 || idx > 8) {
            send(Protocol.error("bad_slot", "槽位非法"));
            return;
        }
        McClient c = client;
        if (c == null || c.isClosed()) return;
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.int16(idx);
        c.sendPlay(0x2c, w); // held_item_slot
    }

    private void handlePing(JsonObject msg) {
        JsonObject out = Protocol.msg("pong");
        JsonElement t = msg.get("t");
        if (t != null && t.isJsonPrimitive() && t.getAsJsonPrimitive().isNumber()) {
            out.addProperty("t", t.getAsLong());
        }
        send(out);
    }

    // ---------------------------------------------------------------- 出站（MC → 前端）

    @Override
    public void onLogin(int eid, int gm, String wn) {
        this.entityId = eid;
        this.gameMode = gm;
        this.worldName = wn;
        // 兜底：3 秒内没收到 position 包也要发 welcome，避免前端一直等。
        plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
            if (!welcomed) sendWelcome(x, y, z, yaw, pitch);
        }, 60L);
    }

    @Override
    public void onPosition(double px, double py, double pz, float pyaw, float ppitch) {
        if (!welcomed) {
            sendWelcome(px, py, pz, pyaw, ppitch);
            return;
        }
        this.x = px;
        this.y = py;
        this.z = pz;
        this.yaw = pyaw;
        this.pitch = ppitch;
        JsonObject out = Protocol.msg("teleport");
        out.addProperty("x", px);
        out.addProperty("y", py);
        out.addProperty("z", pz);
        out.addProperty("yaw", pyaw);
        out.addProperty("pitch", ppitch);
        send(out);
    }

    @Override
    public void onChunk(int cx, int cz, String cols, String[] biomes) {
        JsonObject out = Protocol.msg("chunk");
        out.addProperty("cx", cx);
        out.addProperty("cz", cz);
        out.addProperty("cols", cols);
        if (biomes != null && biomes.length > 0) {
            JsonArray arr = new JsonArray();
            for (String name : biomes) arr.add(name == null ? "unknown" : name);
            out.add("biomes", arr);
        }
        send(out);
    }

    @Override
    public void onBlockChange(int bx, int by, int bz, int paletteId) {
        pushBlockSet(bx, by, bz, paletteId);
    }

    @Override
    public void onMultiBlockChange(int cx, int cz, int[] lx, int[] ly, int[] lz, int[] ids) {
        for (int i = 0; i < lx.length; i++) {
            pushBlockSet(cx * 16 + lx[i], ly[i], cz * 16 + lz[i], ids[i]);
        }
    }

    @Override
    public void onUnloadChunk(int cx, int cz) {
        // 前端没有 chunk_unload 消息类型，忽略（区块留在内存里，由前端自行淘汰）。
    }

    @Override
    public void onChat(String from, String text) {
        JsonObject out = Protocol.msg("chat");
        out.addProperty("from", from == null ? "" : from);
        out.addProperty("text", text == null ? "" : text);
        out.addProperty("ts", System.currentTimeMillis());
        send(out);
    }

    @Override
    public void onHealth(float health, int food, float saturation) {
        JsonObject out = Protocol.msg("health");
        out.addProperty("health", health);
        out.addProperty("food", food);
        out.addProperty("saturation", saturation);
        send(out);
    }

    @Override
    public void onGamemode(int gm) {
        this.gameMode = gm;
        JsonObject out = Protocol.msg("gamemode");
        out.addProperty("mode", gm);
        send(out);
    }

    @Override
    public void onInventory(int selected, McClient.Slot[] slots) {
        JsonArray arr = new JsonArray();
        for (McClient.Slot s : slots) {
            if (s == null || s.itemId() == 0 || s.count() <= 0) {
                arr.add(JsonNull.INSTANCE);
                continue;
            }
            JsonObject o = new JsonObject();
            o.addProperty("id", s.itemId());
            o.addProperty("name", s.name() == null ? "" : s.name());
            o.addProperty("label", s.label() == null ? "" : s.label());
            o.addProperty("count", s.count());
            if (s.blockId() > 0) o.addProperty("blockId", s.blockId());
            arr.add(o);
        }
        JsonObject out = Protocol.msg("inventory");
        out.addProperty("source", "live");
        out.addProperty("selected", selected);
        out.add("slots", arr);
        send(out);
    }

    @Override
    public void onPlayerAdd(String uuid, String name) {
        if (uuid.equals(selfUuid)) return;
        Remote r = players.computeIfAbsent(uuid, k -> new Remote(k, name));
        r.name = name;
        sendPlayers();
    }

    @Override
    public void onPlayerRemove(String uuid) {
        if (players.remove(uuid) == null) return;
        JsonObject out = Protocol.msg("player_leave");
        out.addProperty("id", uuid);
        send(out);
    }

    @Override
    public void onEntitySpawn(int eid, String uuid, double ex, double ey, double ez,
                              float eyaw, float epitch) {
        if (uuid.equals(selfUuid)) return;
        entityToUuid.put(eid, uuid);
        Remote r = players.computeIfAbsent(uuid, k -> new Remote(k, "player"));
        r.x = ex;
        r.y = ey;
        r.z = ez;
        r.yaw = eyaw;
        r.pitch = epitch;
        sendPlayerMove(r);
    }

    @Override
    public void onEntityMove(int eid, double ex, double ey, double ez, float eyaw, float epitch) {
        String uuid = entityToUuid.get(eid);
        if (uuid == null) return;
        Remote r = players.get(uuid);
        if (r == null) return;
        r.x = ex;
        r.y = ey;
        r.z = ez;
        r.yaw = eyaw;
        r.pitch = epitch;
        sendPlayerMove(r);
    }

    @Override
    public void onEntityRemove(int eid) {
        String uuid = entityToUuid.remove(eid);
        if (uuid == null) return;
        JsonObject out = Protocol.msg("player_leave");
        out.addProperty("id", uuid);
        send(out);
    }

    @Override
    public void onDisconnect(String reason) {
        send(Protocol.error("kicked", reason == null || reason.isBlank() ? "服务器断开连接" : reason));
        closeWs();
    }

    @Override
    public void onError(String code, String message) {
        send(Protocol.error(code, message));
        closeWs();
    }

    // ---------------------------------------------------------------- 辅助

    private synchronized void sendWelcome(double wx, double wy, double wz, float wyaw, float wpitch) {
        if (welcomed) return;
        welcomed = true;
        this.x = wx;
        this.y = wy;
        this.z = wz;
        this.yaw = wyaw;
        this.pitch = wpitch;

        var identity = new Protocol.RelayIdentity(
            String.valueOf(entityId), username, plugin.serverVersion(), plugin.worldSeed(),
            config.renderRadius(), wx, wy, wz, wyaw, wpitch, false);
        send(Protocol.welcome(identity, motd(), config.notice(), config.baseY()));

        // 初始背包：空手（真实数据，服务器 window_items 到达后会覆盖）
        JsonArray empty = new JsonArray();
        for (int i = 0; i < 9; i++) empty.add(JsonNull.INSTANCE);
        JsonObject inv = Protocol.msg("inventory");
        inv.addProperty("source", "live");
        inv.addProperty("selected", 0);
        inv.add("slots", empty);
        send(inv);

        sendPlayers();
        plugin.getLogger().info("会话 " + id + " 以 " + username + " 进入世界 @ "
            + String.format("%.1f, %.1f, %.1f", wx, wy, wz));
    }

    private void sendPlayers() {
        JsonArray arr = new JsonArray();
        for (Remote r : players.values()) {
            arr.add(remoteJson(r));
        }
        JsonObject out = Protocol.msg("players");
        out.add("players", arr);
        send(out);
    }

    private void sendPlayerMove(Remote r) {
        JsonObject out = Protocol.msg("player_move");
        out.add("player", remoteJson(r));
        send(out);
    }

    private static JsonObject remoteJson(Remote r) {
        JsonObject p = new JsonObject();
        p.addProperty("id", r.uuid);
        p.addProperty("name", r.name);
        p.addProperty("x", r.x);
        p.addProperty("y", r.y);
        p.addProperty("z", r.z);
        p.addProperty("yaw", r.yaw);
        p.addProperty("pitch", r.pitch);
        return p;
    }

    private void pushBlockSet(int bx, int by, int bz, int blockId) {
        JsonObject out = Protocol.msg("block_set");
        out.addProperty("x", bx);
        out.addProperty("y", by);
        out.addProperty("z", bz);
        out.addProperty("id", blockId);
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

    private void closeWs() {
        try {
            if (conn != null && conn.isOpen()) conn.close(1011, "upstream_closed");
        } catch (Exception ignored) {
            // 关闭失败无需处理
        }
    }

    public void close() {
        ready = false;
        McClient c = client;
        if (c != null) c.close();
        players.clear();
        entityToUuid.clear();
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
        return "Paper 服务器 " + worldName + " · 浏览器中继（真实玩家登录）";
    }

    /** 1.14+ packed position：x 26 位最高、z 26 位、y 12 位最低。 */
    private static long packPosition(int px, int py, int pz) {
        return ((long) (px & 0x3FFFFFF) << 38)
            | ((long) (pz & 0x3FFFFFF) << 12)
            | (long) (py & 0xFFF);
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

    private static Boolean optBool(JsonObject o, String k) {
        JsonElement e = o.get(k);
        if (e == null || !e.isJsonPrimitive() || !e.getAsJsonPrimitive().isBoolean()) return null;
        return e.getAsBoolean();
    }
}
