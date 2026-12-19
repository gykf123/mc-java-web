package io.github.gykf123.mcwebrelay;

import io.github.gykf123.mcwebrelay.net.Protocol;
import io.github.gykf123.mcwebrelay.net.RelayServer;
import java.util.logging.Level;
import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.plugin.java.JavaPlugin;

/**
 * McWebRelay 主类：在 Paper 服务端进程内起一个 WebSocket 中继端点，
 * 让浏览器前端直接连上来，无需额外的 VPS 网关。
 *
 * <p>生命周期：onEnable 读配置 → 启动 WS 服务器 → 注册 Bukkit 事件桥接 →
 * 打印「在线体验链接」；onDisable 关闭所有会话与端口。</p>
 */
public final class McWebRelayPlugin extends JavaPlugin {

    private RelayConfig config;
    private RelayServer server;
    private ServerBridge bridge;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        reloadLocalConfig();

        if (!config.enabled()) {
            getLogger().info("McWebRelay 已在配置中禁用（enabled: false），不启动中继。");
            return;
        }

        bridge = new ServerBridge(this);
        bridge.register();

        server = new RelayServer(this, config, bridge);
        bridge.bind(server);
        try {
            server.start();
        } catch (Exception e) {
            getLogger().log(Level.SEVERE, "WebSocket 中继启动失败（端口 " + config.port() + " 可能被占用）", e);
            getLogger().severe("浏览器加入功能不可用；请修改 config.yml 的 port 后 /mcweb reload。");
            return;
        }

        printBanner();
    }

    @Override
    public void onDisable() {
        if (server != null) {
            try {
                server.stop(1000, "plugin disable");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            server = null;
        }
        if (bridge != null) {
            bridge.unregister();
            bridge = null;
        }
        getLogger().info("McWebRelay 已关闭。");
    }

    private void reloadLocalConfig() {
        reloadConfig();
        this.config = RelayConfig.from(getConfig());
    }

    public RelayConfig relayConfig() {
        return config;
    }

    public ServerBridge bridge() {
        return bridge;
    }

    /** 控制台醒目横幅：服主复制这一行就能发给玩家。 */
    private void printBanner() {
        String host = config.publicHost();
        String link = config.experienceUrl(host, config.publicPort());
        String ws = "ws://" + host + ":" + config.publicPort();

        getLogger().info("==================================================");
        getLogger().info(" McWebRelay 浏览器中继已启动");
        getLogger().info(" WebSocket 端点 : " + ws);
        getLogger().info(" 在线体验链接   : " + link);
        getLogger().info(" 放行来源       : " + String.join(", ", config.allowedOrigins()));
        getLogger().info(" 最大会话       : " + config.maxSessions());
        getLogger().info(" 提示：公网使用请在前面挂 Nginx + TLS，改为 wss://");
        getLogger().info("==================================================");
        Bukkit.getConsoleSender().sendMessage("§a[McWebRelay] §f在线体验链接 §n" + link);
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (!command.getName().equalsIgnoreCase("mcweb")) return false;
        String sub = args.length == 0 ? "status" : args[0].toLowerCase();

        switch (sub) {
            case "link": {
                String link = config.experienceUrl(config.publicHost(), config.publicPort());
                sender.sendMessage("§a[McWebRelay] 在线体验链接：§f" + link);
                return true;
            }
            case "status": {
                int sessions = server == null ? 0 : server.sessionCount();
                sender.sendMessage("§a[McWebRelay] 状态");
                sender.sendMessage("§7 运行中   : §f" + (server != null && server.isRunning()));
                sender.sendMessage("§7 端点     : §fws://" + config.publicHost() + ":" + config.publicPort());
                sender.sendMessage("§7 当前会话 : §f" + sessions + " / " + config.maxSessions());
                sender.sendMessage("§7 放行来源 : §f" + String.join(", ", config.allowedOrigins()));
                return true;
            }
            case "reload": {
                reloadLocalConfig();
                if (server != null) {
                    try {
                        server.stop(500, "reload");
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
                server = new RelayServer(this, config, bridge);
                bridge.bind(server);
                try {
                    server.start();
                    sender.sendMessage("§a[McWebRelay] 已重载配置并重启中继。");
                    printBanner();
                } catch (Exception e) {
                    getLogger().log(Level.SEVERE, "重载后启动失败", e);
                    sender.sendMessage("§c[McWebRelay] 重载失败，详见控制台。");
                }
                return true;
            }
            default:
                sender.sendMessage("§c用法：/mcweb <link|status|reload>");
                return true;
        }
    }

    /** 供 ServerBridge 使用的版本字符串。 */
    public String serverVersion() {
        return Bukkit.getVersion();
    }

    /** 世界种子，前端用于生成一致的远景噪声。 */
    public long worldSeed() {
        return Bukkit.getWorlds().isEmpty() ? 0L : Bukkit.getWorlds().get(0).getSeed();
    }

    public int protocolVersion() {
        return Protocol.PROTOCOL_VERSION;
    }
}
