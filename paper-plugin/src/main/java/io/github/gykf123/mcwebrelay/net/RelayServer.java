package io.github.gykf123.mcwebrelay.net;

import com.google.gson.JsonObject;
import io.github.gykf123.mcwebrelay.McWebRelayPlugin;
import io.github.gykf123.mcwebrelay.RelayConfig;
import io.github.gykf123.mcwebrelay.ServerBridge;
import java.net.InetSocketAddress;
import java.util.Collection;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

/**
 * 进程内 WebSocket 端点。
 *
 * <p>三条硬约束：
 * <ul>
 *   <li>升级阶段校验 Origin 白名单，不在名单内直接 1008 拒绝；</li>
 *   <li>会话总数不超过 {@code max-sessions}，超出 1013；</li>
 *   <li>所有前端入站帧先过协议校验，非法帧回 error 而不是异常。</li>
 * </ul>
 * 区块编码在单独的编码线程上做，主线程只负责切快照，避免服务端 tick 抖动。</li>
 */
public final class RelayServer extends WebSocketServer {

    private final McWebRelayPlugin plugin;
    private final RelayConfig config;
    private final ServerBridge bridge;
    private final Map<WebSocket, RelaySession> sessions = new ConcurrentHashMap<>();
    private final AtomicInteger sessionSeq = new AtomicInteger();
    private volatile boolean running;
    private long tickerTaskId = -1L;

    public RelayServer(McWebRelayPlugin plugin, RelayConfig config, ServerBridge bridge) {
        super(new InetSocketAddress(config.bindAddress(), config.port()));
        this.plugin = plugin;
        this.config = config;
        this.bridge = bridge;
        setReuseAddr(true);
        setConnectionLostTimeout(30);
    }

    @Override
    public void onStart() {
        this.running = true;
        plugin.getLogger().info("WebSocket 中继监听 " + config.bindAddress() + ":" + config.port());
        // 区块流调度放在主线程：主线程切快照，编码线程压缩。
        tickerTaskId = plugin.getServer().getScheduler()
            .runTaskTimer(plugin, this::drainChunkQueues, config.chunkIntervalTicks(), config.chunkIntervalTicks())
            .getTaskId();
    }

    @Override
    public void onOpen(WebSocket conn, ClientHandshake handshake) {
        String origin = handshake.getFieldValue("Origin");
        if (!config.isOriginAllowed(origin)) {
            plugin.getLogger().warning("拒绝未放行的 Origin: " + origin);
            conn.close(1008, "origin_not_allowed");
            return;
        }
        if (sessions.size() >= config.maxSessions()) {
            plugin.getLogger().warning("会话数已达上限 " + config.maxSessions() + "，拒绝新连接");
            conn.close(1013, "too_many_sessions");
            return;
        }
        String id = "w" + sessionSeq.incrementAndGet() + "-" + UUID.randomUUID().toString().substring(0, 8);
        RelaySession session = new RelaySession(plugin, config, bridge, this, conn, id);
        sessions.put(conn, session);
        plugin.getLogger().info("浏览器连接接入 " + id + "（来自 " + origin + "），当前会话数 " + sessions.size());
    }

    @Override
    public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        RelaySession session = sessions.remove(conn);
        if (session != null) {
            session.close();
            plugin.getLogger().info("浏览器会话关闭 " + session.id() + "（" + reason + "）");
        }
    }

    @Override
    public void onMessage(WebSocket conn, String message) {
        RelaySession session = sessions.get(conn);
        if (session != null) session.onText(message);
    }

    @Override
    public void onError(WebSocket conn, Exception ex) {
        plugin.getLogger().warning("WebSocket 错误: " + ex.getMessage());
    }

    /** 每 chunkIntervalTicks 每会话发一个区块。ChunkSnapshot 非线程安全，
     *  所以编码放在主线程做完；限流就是让它的开销摊薄到多个 tick 上。 */
    private void drainChunkQueues() {
        if (!running) return;
        for (RelaySession session : sessions.values()) {
            session.flushOneChunk();
        }
    }

    public Collection<RelaySession> sessions() {
        return sessions.values();
    }

    public boolean isRunning() {
        return running;
    }

    public int sessionCount() {
        return sessions.size();
    }

    public void broadcast(JsonObject msg) {
        String text = msg.toString();
        for (WebSocket conn : sessions.keySet()) {
            if (conn != null && conn.isOpen()) {
                try {
                    conn.send(text);
                } catch (Exception e) {
                    plugin.getLogger().warning("广播失败: " + e.getMessage());
                }
            }
        }
    }

    public void broadcastExcept(String exceptSessionId, JsonObject msg) {
        String text = msg.toString();
        for (Map.Entry<WebSocket, RelaySession> e : sessions.entrySet()) {
            if (e.getValue().id().equals(exceptSessionId)) continue;
            WebSocket conn = e.getKey();
            if (conn != null && conn.isOpen()) {
                try {
                    conn.send(text);
                } catch (Exception ex) {
                    plugin.getLogger().warning("广播失败: " + ex.getMessage());
                }
            }
        }
    }

    /** 重载配置时重启：先关 ticker 与会话，再关端口。 */
    @Override
    public void stop(int timeout, String reason) throws InterruptedException {
        running = false;
        if (tickerTaskId != -1L) {
            plugin.getServer().getScheduler().cancelTask((int) tickerTaskId);
            tickerTaskId = -1L;
        }
        for (RelaySession s : sessions.values()) s.close();
        sessions.clear();
        super.stop(timeout, reason);
    }
}
