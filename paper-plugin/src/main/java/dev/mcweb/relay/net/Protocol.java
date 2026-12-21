package dev.mcweb.relay.net;

import com.google.gson.JsonObject;

/**
 * 前端/网关共用的 JSON 帧协议常量与构造器。
 *
 * <p>字段名必须与 {@code gateway/src/protocol/messages.ts} 和
 * {@code frontend/src/net/protocol.ts} 完全一致，否则前端会静默丢弃消息。</p>
 */
public final class Protocol {

    public static final int PROTOCOL_VERSION = 1;
    public static final int CHUNK_SIZE = 16;
    /** 前端硬编码 WORLD_HEIGHT=128，因此只发 128 层窗口。 */
    public static final int WORLD_HEIGHT = 128;
    public static final int SEA_LEVEL = 62;
    public static final int MIN_Y = 0;
    /** 窗口基座：0，使前端坐标与世界坐标一致。y<0 部分（深层洞穴）不发送。 */
    public static final int BASE_Y = 0;

    public static final int MAX_FRAME_BYTES = 8192;
    public static final long MOVE_INTERVAL_MS = 33L;
    public static final long CHAT_INTERVAL_MS = 300L;

    private Protocol() {
    }

    public static JsonObject msg(String type) {
        JsonObject o = new JsonObject();
        o.addProperty("type", type);
        return o;
    }

    public static JsonObject error(String code, String message) {
        JsonObject o = msg("error");
        o.addProperty("code", code);
        o.addProperty("message", message);
        return o;
    }

    public static JsonObject welcome(RelayIdentity identity, String motd, String notice, int baseY) {
        JsonObject o = msg("welcome");
        o.addProperty("mode", "paper");
        o.addProperty("version", identity.version());
        o.addProperty("protocolVersion", PROTOCOL_VERSION);
        o.addProperty("seed", identity.seed());
        o.addProperty("chunkSize", CHUNK_SIZE);
        o.addProperty("worldHeight", WORLD_HEIGHT);
        o.addProperty("minY", MIN_Y);
        o.addProperty("seaLevel", SEA_LEVEL);
        o.addProperty("renderRadius", identity.renderRadius());
        o.addProperty("baseY", baseY);
        o.addProperty("fullHeight", identity.fullHeight());
        o.addProperty("motd", motd);
        o.addProperty("notice", notice);

        JsonObject player = new JsonObject();
        player.addProperty("id", identity.id());
        player.addProperty("name", identity.username());
        player.addProperty("x", identity.x());
        player.addProperty("y", identity.y());
        player.addProperty("z", identity.z());
        player.addProperty("yaw", identity.yaw());
        player.addProperty("pitch", identity.pitch());
        o.add("player", player);
        return o;
    }

    /** 极简身份载体，避免 welcome 构造时依赖 Bukkit 对象。 */
    public record RelayIdentity(
        String id, String username, String version, long seed, int renderRadius,
        double x, double y, double z, float yaw, float pitch, boolean fullHeight) {
    }
}
