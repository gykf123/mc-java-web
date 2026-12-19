package io.github.gykf123.mcwebrelay;

import io.github.gykf123.mcwebrelay.net.RelayServer;
import io.github.gykf123.mcwebrelay.net.RelaySession;
import io.github.gykf123.mcwebrelay.world.ChunkCodec;
import io.github.gykf123.mcwebrelay.world.PaletteMapper;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.player.AsyncPlayerChatEvent;

/**
 * 服务端 ↔ 浏览器 的双向桥接。
 *
 * <p>只做三件事，且全部走主线程调度，避免 Bukkit 的线程约束踩坑：
 * <ul>
 *   <li>真玩家挖/放方块 → 广播 block_set 给浏览器；</li>
 *   <li>真玩家聊天 → 转发给浏览器；</li>
 *   <li>浏览器聊天 → 以插件身份写进服务端聊天栏。</li>
 * </ul>
 */
public final class ServerBridge implements Listener {

    private final McWebRelayPlugin plugin;
    private RelayServer server;
    private volatile boolean registered;

    public ServerBridge(McWebRelayPlugin plugin) {
        this.plugin = plugin;
    }

    public void bind(RelayServer server) {
        this.server = server;
    }

    public void register() {
        if (registered) return;
        Bukkit.getPluginManager().registerEvents(this, plugin);
        registered = true;
    }

    public void unregister() {
        if (!registered) return;
        HandlerList.unregisterAll(this);
        registered = false;
    }

    public void onSessionReady(RelaySession session) {
        if (server == null) return;
        // 通知其他浏览器会话有新用户
        for (RelaySession other : server.sessions()) {
            if (other == session) continue;
            other.sendPlayerJoinFor(session);
        }
        session.sendPlayers();
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockBreak(BlockBreakEvent event) {
        if (server == null) return;
        Block b = event.getBlock();
        if (b.getY() < plugin.relayConfig().baseY()) return;
        pushBlock(b, PaletteMapper.AIR);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockPlace(BlockPlaceEvent event) {
        if (server == null) return;
        Block b = event.getBlockPlaced();
        if (b.getY() < plugin.relayConfig().baseY()) return;
        pushBlock(b, ChunkCodec.paletteOf(b.getType()));
    }

    private void pushBlock(Block b, int paletteId) {
        for (RelaySession s : server.sessions()) {
            s.pushBlockSet(b.getX(), b.getY(), b.getZ(), paletteId);
        }
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onChat(AsyncPlayerChatEvent event) {
        if (server == null) return;
        String from = event.getPlayer().getName();
        String text = event.getMessage();
        // 事件是异步的，但 pushChat 只做 JSON 序列化 + WS 发送，线程安全。
        for (RelaySession s : server.sessions()) {
            s.pushChat(from, text);
        }
    }

    /** 浏览器聊天写进服务端：以插件前缀标注来源，避免冒充玩家。 */
    public void broadcastChat(RelaySession session, String text) {
        Bukkit.getScheduler().runTask(plugin, () -> {
            String line = "[Web] <" + session.username() + "> " + text;
            Bukkit.getConsoleSender().sendMessage(line);
            for (var player : Bukkit.getOnlinePlayers()) {
                player.sendMessage("§7[Web] §f<" + session.username() + "> " + text);
            }
            plugin.getLogger().info(line);
        });
    }

    /** 浏览器放置/破坏：真正改世界。 */
    public void applyBlockSet(RelaySession session, int x, int y, int z, int paletteId) {
        Bukkit.getScheduler().runTask(plugin, () -> {
            World world = Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
            if (world == null) return;
            if (!world.isChunkLoaded(x >> 4, z >> 4)) return;
            Block block = world.getBlockAt(x, y, z);
            Material target = paletteId == 0
                ? Material.AIR
                : Material.matchMaterial(PaletteMapper.toMaterialName(paletteId));
            if (target == null) return;
            // 只允许在已加载区块、且不是基岩的位置改动，防止误拆世界骨架。
            if (block.getType() == Material.BEDROCK) return;
            block.setType(target, false);
        });
    }

    public Location spawnLocation() {
        World world = Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
        return world == null ? new Location(null, 0.5, 80, 0.5) : world.getSpawnLocation();
    }
}
