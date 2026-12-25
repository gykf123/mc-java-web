package dev.mcweb.relay.net;

import com.google.gson.JsonObject;
import dev.mcweb.relay.McWebRelayPlugin;
import dev.mcweb.relay.RelayConfig;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.security.KeyStore;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import org.java_websocket.server.DefaultSSLWebSocketServerFactory;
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
 * 本类只负责 WS 接入与安全闸门；每个会话自己用 {@code McClient} 向本机回环地址
 * 发起真实 MC 协议登录，因此这里不再有 Bukkit 事件桥、区块队列或主线程 ticker。</li>
 */
public final class RelayServer extends WebSocketServer {

    private final McWebRelayPlugin plugin;
    private final RelayConfig config;
    private final Map<WebSocket, RelaySession> sessions = new ConcurrentHashMap<>();
    private final AtomicInteger sessionSeq = new AtomicInteger();
    private volatile boolean running;

    public RelayServer(McWebRelayPlugin plugin, RelayConfig config) {
        super(new InetSocketAddress(config.bindAddress(), config.port()));
        this.plugin = plugin;
        this.config = config;
        setReuseAddr(true);
        setConnectionLostTimeout(30);
        if (config.tlsEnabled()) {
            try {
                SSLContext ctx = loadSslContext(config.tlsKeystore(), config.tlsKeystorePassword());
                setWebSocketFactory(new DefaultSSLWebSocketServerFactory(ctx));
            } catch (Exception e) {
                throw new IllegalStateException("TLS keystore 加载失败（" + config.tlsKeystore() + "）: " + e.getMessage(), e);
            }
        }
    }

    private static SSLContext loadSslContext(String path, String password) throws Exception {
        char[] pass = (password == null ? "" : password).toCharArray();
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (InputStream in = new FileInputStream(path)) {
            ks.load(in, pass);
        }
        KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        kmf.init(ks, pass);
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(kmf.getKeyManagers(), null, null);
        return ctx;
    }

    @Override
    public void onStart() {
        this.running = true;
        plugin.getLogger().info("WebSocket 中继监听 " + config.bindAddress() + ":" + config.port());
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
        RelaySession session = new RelaySession(plugin, config, this, conn, id);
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

    public Collection<RelaySession> sessions() {
        return sessions.values();
    }

    public boolean isRunning() {
        return running;
    }

    public int sessionCount() {
        return sessions.size();
    }

    /** 该玩家名是否对应一个活跃的浏览器会话（用于反作弊豁免判定）。 */
    public boolean isWebSession(String playerName) {
        if (playerName == null) return false;
        for (RelaySession s : sessions.values()) {
            if (playerName.equals(s.username())) return true;
        }
        return false;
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

    /** 重载配置时重启：先关会话，再关端口。 */
    @Override
    public void stop(int timeout, String reason) throws InterruptedException {
        running = false;
        for (RelaySession s : sessions.values()) s.close();
        sessions.clear();
        super.stop(timeout, reason);
    }
}
