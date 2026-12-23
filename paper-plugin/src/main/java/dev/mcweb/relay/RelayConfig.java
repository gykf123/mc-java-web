package dev.mcweb.relay;

import java.util.ArrayList;
import java.util.List;
import org.bukkit.configuration.file.FileConfiguration;

/**
 * 插件配置快照。onEnable 时读一次，/mcweb reload 时重建。
 *
 * <p>安全默认值：只放行本地开发来源；服主必须显式把前端域名加进
 * {@code allowed-origins} 才会对外开放。宁可默认连不上，也不要默认全放行。</p>
 */
public final class RelayConfig {

    private final boolean enabled;
    private final String bindAddress;
    private final int port;
    private final String serverHost;
    private final int serverPort;
    private final List<String> allowedOrigins;
    private final int maxSessions;
    private final int rateLimitPerSecond;
    private final int renderRadius;
    private final int baseY;
    private final int chunkIntervalTicks;
    private final boolean allowBlockEdit;
    private final String publicFrontendUrl;
    private final String publicHost;
    private final int publicPort;
    private final boolean tlsEnabled;
    private final String tlsKeystore;
    private final String tlsKeystorePassword;
    private final String notice;

    private RelayConfig(FileConfiguration c) {
        this.enabled = c.getBoolean("enabled", true);
        this.bindAddress = c.getString("bind-address", "0.0.0.0");
        this.port = c.getInt("port", 8081);
        // 中继向哪个 MC 服务端发起真实协议登录。默认本机回环 + 服务端自身端口。
        this.serverHost = c.getString("server-host", "127.0.0.1");
        this.serverPort = c.getInt("server-port", 0);
        this.allowedOrigins = new ArrayList<>();
        for (String s : c.getStringList("allowed-origins")) {
            if (s != null && !s.isBlank()) allowedOrigins.add(s.trim().toLowerCase());
        }
        if (allowedOrigins.isEmpty()) {
            allowedOrigins.add("http://localhost:5173");
            allowedOrigins.add("http://127.0.0.1:5173");
        }
        this.maxSessions = Math.max(1, c.getInt("max-sessions", 8));
        this.rateLimitPerSecond = Math.max(1, c.getInt("rate-limit-per-second", 60));
        this.renderRadius = Math.min(8, Math.max(1, c.getInt("render-radius", 3)));
        // 0 是刻意的：前端世界固定 128 层且从 y=0 起，取 baseY=0 可让
        // 前端坐标 == 世界坐标，无需任何偏移。代价是 y<0 的深层洞穴不显示。
        this.baseY = c.getInt("base-y", 0);
        this.chunkIntervalTicks = Math.max(1, c.getInt("chunk-interval-ticks", 4));
        // 默认只读：浏览器会话不默认具备改世界的能力，服主显式打开才生效。
        this.allowBlockEdit = c.getBoolean("allow-block-edit", false);
        this.publicFrontendUrl = c.getString("public-frontend-url", "");
        this.publicHost = c.getString("public-host", "localhost");
        this.publicPort = c.getInt("public-port", this.port);
        this.tlsEnabled = c.getBoolean("tls-enabled", false);
        this.tlsKeystore = c.getString("tls-keystore", "");
        this.tlsKeystorePassword = c.getString("tls-keystore-password", "");
        this.notice = c.getString("notice",
            "浏览器中继会话：以真实玩家身份登录本服，受服务端规则与登录插件约束；方块编辑默认关闭，由服主在配置中开启。");
    }

    public static RelayConfig from(FileConfiguration c) {
        return new RelayConfig(c);
    }

    public boolean enabled() { return enabled; }
    public String bindAddress() { return bindAddress; }
    public int port() { return port; }
    public String serverHost() { return serverHost; }
    /** 0 表示未配置，由调用方回退到 {@code server.getPort()}。 */
    public int serverPort() { return serverPort; }
    public List<String> allowedOrigins() { return allowedOrigins; }
    public int maxSessions() { return maxSessions; }
    public int rateLimitPerSecond() { return rateLimitPerSecond; }
    public int renderRadius() { return renderRadius; }
    public int baseY() { return baseY; }
    public int chunkIntervalTicks() { return chunkIntervalTicks; }
    public boolean allowBlockEdit() { return allowBlockEdit; }
    public String publicFrontendUrl() { return publicFrontendUrl; }
    public String publicHost() { return publicHost; }
    public int publicPort() { return publicPort; }
    public boolean tlsEnabled() { return tlsEnabled; }
    public String tlsKeystore() { return tlsKeystore; }
    public String tlsKeystorePassword() { return tlsKeystorePassword; }
    public String notice() { return notice; }

    /** Origin 校验：精确匹配，禁止通配。空 Origin（非浏览器客户端）默认拒绝。 */
    public boolean isOriginAllowed(String origin) {
        if (origin == null || origin.isBlank()) return false;
        return allowedOrigins.contains(origin.trim().toLowerCase());
    }

    /** 生成给服主复制的体验链接。 */
    public String experienceUrl(String host, int port) {
        String base = publicFrontendUrl == null || publicFrontendUrl.isBlank()
            ? "https://mc.example.com"
            : publicFrontendUrl;
        String sep = base.contains("?") ? "&" : "?";
        String scheme = port == 443 ? "wss://" : "ws://";
        return base + sep + "gateway=" + encode(scheme + host + ":" + port);
    }

    private static String encode(String raw) {
        return raw.replace(":", "%3A").replace("/", "%2F");
    }
}
