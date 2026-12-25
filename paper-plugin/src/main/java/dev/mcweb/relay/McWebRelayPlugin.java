package dev.mcweb.relay;

import dev.mcweb.relay.net.Protocol;
import dev.mcweb.relay.net.RelayServer;
import java.util.logging.Level;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.permissions.PermissionAttachment;
import java.util.UUID;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.plugin.java.JavaPlugin;

/**
 * McWebRelay 主类：在 Paper 服务端进程内起一个 WebSocket 中继端点，
 * 让浏览器前端直接连上来，无需额外的 VPS 网关。
 *
 * <p>生命周期：onEnable 读配置 → 启动 WS 服务器 → 打印「在线体验链接」；
 * onDisable 关闭所有会话与端口。每个浏览器会话自己向本机 MC 服务端发起
 * 真实协议登录，插件不监听 Bukkit 事件、不伪造玩家。</p>
 */
public final class McWebRelayPlugin extends JavaPlugin {

    private RelayConfig config;
    private RelayServer server;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        reloadLocalConfig();

        if (!config.enabled()) {
            getLogger().info("McWebRelay 已在配置中禁用（enabled: false），不启动中继。");
            return;
        }

        server = new RelayServer(this, config);
        // 网页客户端不是原版客户端：自定义 JS 物理 + 中继合成移动包，无法通过
        // GrimAC 的原版移动预测（与 Geyser 基岩玩家同理，GrimAC 官方直接豁免）。
        // 只给当前浏览器会话对应的玩家授予豁免，真实 Java 玩家仍受反作弊保护。
        Bukkit.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.LOWEST)
            public void onJoin(PlayerJoinEvent event) {
                exemptWebPlayer(event.getPlayer());
                rescueWebPlayer(event.getPlayer());
            }
        }, this);
        // 进服后持续巡检：机器人可能在玩家身边盖房把人围住，或前端物理穿进方块
        Bukkit.getScheduler().runTaskTimer(this, this::rescueStuckWebPlayers, 40L, 20L);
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
        getLogger().info("McWebRelay 已关闭。");
    }

    private void reloadLocalConfig() {
        reloadConfig();
        this.config = RelayConfig.from(getConfig());
    }

    public RelayConfig relayConfig() {
        return config;
    }

    /** 控制台醒目横幅：服主复制这一行就能发给玩家。 */
    private void printBanner() {
        String host = config.publicHost();
        String link = config.experienceUrl(host, config.publicPort());
        String ws = (config.tlsEnabled() || config.publicPort() == 443 ? "wss://" : "ws://") + host + ":" + config.publicPort();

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
                server = new RelayServer(this, config);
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

    /**
     * 仅对浏览器会话玩家豁免 GrimAC：授予 grim.exempt / grim.nosetback / grim.disabled，
     * 并主动触发 GrimAC 的权限刷新（服务端无权限插件且 update-permission-ticks=-1）。
     * 全程反射、软依赖，未安装 GrimAC 时静默跳过。
     */
    private void exemptWebPlayer(Player player) {
        final RelayServer srv = server;
        if (srv == null || !srv.isWebSession(player.getName())) return;
        final String[] perms = {"grim.exempt", "grim.nosetback", "grim.disabled"};
        for (String perm : perms) {
            try {
                player.addAttachment(this, perm, true);
            } catch (Throwable ignored) {
            }
        }
        // GrimPlayer 在 packetevents 的 UserLoginEvent 阶段创建，通常早于 PlayerJoinEvent；
        // 延迟 1 tick 再刷新权限，确保 GrimPlayer 已就绪。
        Bukkit.getScheduler().runTaskLater(this, () -> refreshGrimPermissions(player.getUniqueId()), 1L);
    }

    /**
     * 网页会话玩家进服时若被方块（例如 AI 机器人盖的小屋墙体）包住，
     * 自动挪到附近最近的安全落脚点，避免「卡墙里」只看到方块内部。
     * 仅对浏览器会话生效，真实 Java 玩家不受影响。
     */
    private void rescueWebPlayer(Player player) {
        // 等服务端下发初始 position、玩家实体完成落位后再检测
        Bukkit.getScheduler().runTaskLater(this, () -> rescueOne(player, "出生点"), 2L);
    }

    private void rescueStuckWebPlayers() {
        final RelayServer srv = server;
        if (srv == null) return;
        for (Player p : Bukkit.getOnlinePlayers()) {
            if (srv.isWebSession(p.getName())) rescueOne(p, "位置");
        }
    }

    private void rescueOne(Player player, String reason) {
        final RelayServer srv = server;
        if (srv == null || !srv.isWebSession(player.getName()) || !player.isOnline()) return;
        Location loc = player.getLocation();
        if (isSafeSpot(loc)) return;
        Location safe = findSafeNear(loc);
        if (safe != null) {
            player.teleport(safe);
            getLogger().info("[McWebRelay] 网页会话玩家 " + player.getName()
                + " " + reason + "被方块占据，已自动移动到安全点 "
                + safe.getBlockX() + ", " + safe.getBlockY() + ", " + safe.getBlockZ());
        } else {
            // 附近实在找不到落脚点，至少抬高到地表之上
            World w = loc.getWorld();
            if (w != null) {
                int top = w.getHighestBlockYAt(loc.getBlockX(), loc.getBlockZ()) + 2;
                if (top > loc.getBlockY()) {
                    Location above = new Location(w, loc.getX(), top, loc.getZ(), loc.getYaw(), loc.getPitch());
                    player.teleport(above);
                    getLogger().warning("[McWebRelay] 网页会话玩家 " + player.getName()
                        + " 附近无安全点，已抬至地表 " + above.getBlockY());
                }
            }
        }
    }

    /** 脚部与头部两格都不能是实心方块，且不能陷在方块边界里。 */
    private static boolean isSafeSpot(Location loc) {
        World w = loc.getWorld();
        if (w == null) return true;
        int bx = loc.getBlockX(), by = loc.getBlockY(), bz = loc.getBlockZ();
        return !isSolid(w, bx, by, bz) && !isSolid(w, bx, by + 1, bz);
    }

    private static boolean isSolid(World w, int x, int y, int z) {
        if (y < w.getMinHeight() || y >= w.getMaxHeight()) return false;
        Block b = w.getBlockAt(x, y, z);
        Material m = b.getType();
        return m.isSolid();
    }

    /** 由近及远找最近的「身体两格空气 + 脚下有支撑」落脚点。 */
    private static Location findSafeNear(Location loc) {
        World w = loc.getWorld();
        if (w == null) return null;
        int bx = loc.getBlockX(), by = loc.getBlockY(), bz = loc.getBlockZ();
        Location fallback = null;
        for (int r = 0; r <= 8; r++) {
            for (int dy = -2; dy <= 6; dy++) {
                for (int dx = -r; dx <= r; dx++) {
                    for (int dz = -r; dz <= r; dz++) {
                        if (Math.max(Math.abs(dx), Math.abs(dz)) != r) continue;
                        int x = bx + dx, y = by + dy, z = bz + dz;
                        if (isSolid(w, x, y, z) || isSolid(w, x, y + 1, z)) continue;
                        Location cand = new Location(w, x + 0.5, y, z + 0.5, loc.getYaw(), loc.getPitch());
                        if (isSolid(w, x, y - 1, z)) {
                            return cand; // 有地面支撑，最优
                        }
                        if (fallback == null) fallback = cand;
                    }
                }
            }
        }
        return fallback;
    }

    private void refreshGrimPermissions(UUID uuid) {
        try {
            Class<?> apiCls = Class.forName("ac.grim.grimac.GrimAPI");
            Object api = apiCls.getField("INSTANCE").get(null);
            Object pdm = apiCls.getMethod("getPlayerDataManager").invoke(api);
            Object gp = pdm.getClass().getMethod("getPlayer", UUID.class).invoke(pdm, uuid);
            if (gp != null) {
                gp.getClass().getMethod("updatePermissions").invoke(gp);
                getLogger().info("[McWebRelay] 已对网页会话玩家 " + uuid + " 豁免 GrimAC 反作弊");
            }
        } catch (Throwable t) {
            // GrimAC 未安装或版本 API 变化时静默跳过，不影响中继功能
            getLogger().fine("[McWebRelay] 跳过 GrimAC 豁免刷新: " + t.getMessage());
        }
    }

    /** 服务端版本字符串，写入 welcome 帧供前端展示。 */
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
