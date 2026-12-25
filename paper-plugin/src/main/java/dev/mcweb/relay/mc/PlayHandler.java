package dev.mcweb.relay.mc;

import dev.mcweb.relay.net.Protocol;
import dev.mcweb.relay.world.PaletteMapper;
import java.util.logging.Logger;

/**
 * play 阶段（1.20.4 / protocol 765）的 toClient 包分发。
 *
 * <p>只处理中继需要的包：登录/区块/方块变化/聊天/血量/游戏模式/背包/位置/心跳/踢出。
 * 其余包（实体、粒子、音效、时间等）直接忽略——中继不假装渲染它们。</p>
 *
 * <p>所有回调都在 {@link McClient} 的读线程上触发，调用方（会话）负责切回自己的线程。</p>
 */
public final class PlayHandler {

    private static final Logger LOG = Logger.getLogger("McWebRelay");

    private static final StateIdMapper MAPPER = new StateIdMapper();
    private static final int BASE_Y = Protocol.BASE_Y;
    private static final int WINDOW_HEIGHT = Protocol.WORLD_HEIGHT;

    private static boolean warnedMapper = false;

    private PlayHandler() {
    }

    public static void handle(McClient c, int packetId, PacketBuf buf) {
        switch (packetId) {
            case 0x29 -> handleLogin(c, buf);
            case 0x25 -> handleMapChunk(c, buf);
            case 0x09 -> handleBlockChange(c, buf);
            case 0x47 -> handleMultiBlockChange(c, buf);
            case 0x1f -> handleUnloadChunk(c, buf);
            case 0x69 -> handleSystemChat(c, buf);
            case 0x37 -> handlePlayerChat(c, buf);
            case 0x1c -> handleProfilelessChat(c, buf);
            case 0x5b -> handleHealth(c, buf);
            case 0x20 -> handleGameState(c, buf);
            case 0x45 -> handleRespawn(c, buf);
            case 0x13 -> handleWindowItems(c, buf);
            case 0x15 -> handleSetSlot(c, buf);
            case 0x51 -> handleHeldItemSlot(c, buf);
            case 0x3e -> handlePosition(c, buf);
            case 0x24 -> handleKeepAlive(c, buf);
            case 0x33 -> handlePing(c, buf);
            case 0x1b -> handleKick(c, buf);
            case 0x0d -> { /* chunk_batch_start：无字段 */ }
            case 0x0c -> handleChunkBatchFinished(c, buf);
            case 0x3c -> handlePlayerInfo(c, buf);
            case 0x3b -> handlePlayerRemove(c, buf);
            case 0x01 -> handleSpawnEntity(c, buf);
            case 0x2c -> handleRelEntityMove(c, buf);
            case 0x2d -> handleEntityMoveLook(c, buf);
            case 0x6d -> handleEntityTeleport(c, buf);
            case 0x40 -> handleEntityDestroy(c, buf);
            default -> { /* 未使用的包忽略 */ }
        }
    }

    // ---------------------------------------------------------------- 登录/世界

    private static void handleLogin(McClient c, PacketBuf buf) {
        int entityId = buf.readInt();
        buf.readBool(); // isHardcore
        int worldCount = buf.readVarInt();
        for (int i = 0; i < worldCount; i++) buf.readString();
        buf.readVarInt(); // maxPlayers
        buf.readVarInt(); // viewDistance
        buf.readVarInt(); // simulationDistance
        buf.readBool(); // reducedDebugInfo
        buf.readBool(); // enableRespawnScreen
        buf.readBool(); // doLimitedCrafting
        buf.readString(); // worldType
        String worldName = buf.readString();
        buf.readLong(); // hashedSeed
        int gameMode = buf.readUnsignedByte();
        buf.readByte(); // previousGameMode
        buf.readBool(); // isDebug
        buf.readBool(); // isFlat
        if (buf.readBool()) { // death location option
            buf.readString();
            buf.readLong();
        }
        buf.readVarInt(); // portalCooldown

        c.setWorldGeometry(-64, 384);
        c.setLogin(entityId, gameMode, worldName);
        c.markReady();
        if (!MAPPER.available() && !warnedMapper) {
            warnedMapper = true;
            LOG.warning("StateIdMapper 反射不可用：方块 state id 无法映射，区块将渲染为空气。"
                + "请确认服务端版本为 1.20.4（protocol 765）。");
        }
        c.listener().onLogin(entityId, gameMode, worldName);
    }

    private static void handleRespawn(McClient c, PacketBuf buf) {
        buf.readString(); // dimension
        String worldName = buf.readString();
        buf.readLong(); // hashedSeed
        int gameMode = buf.readByte();
        buf.readUnsignedByte(); // previousGamemode
        buf.readBool(); // isDebug
        buf.readBool(); // isFlat
        if (buf.readBool()) { // death location option
            buf.readString();
            buf.readLong();
        }
        buf.readVarInt(); // portalCooldown
        buf.readBool(); // copyMetadata
        if (gameMode >= 0) {
            c.setLogin(c.entityId(), gameMode, worldName);
            c.listener().onGamemode(gameMode);
        }
    }

    private static void handleGameState(McClient c, PacketBuf buf) {
        int reason = buf.readUnsignedByte();
        float value = buf.readFloat();
        if (reason == 3) c.listener().onGamemode((int) value);
    }

    // ---------------------------------------------------------------- 区块/方块

    private static void handleMapChunk(McClient c, PacketBuf buf) {
        int cx = buf.readInt();
        int cz = buf.readInt();
        try {
            buf.skipNbt(); // heightmaps
            int dataLen = buf.readVarInt();
            byte[] chunkData = buf.readBytes(dataLen);
            int blockEntities = buf.readVarInt();
            for (int i = 0; i < blockEntities; i++) {
                buf.readUnsignedByte(); // packed xz
                buf.readShort(); // y
                buf.readVarInt(); // type
                buf.skipOptionalNbt();
            }
            for (int i = 0; i < 4; i++) { // sky/block light masks + empty masks
                int n = buf.readVarInt();
                buf.skip(n * 8);
            }
            for (int i = 0; i < 2; i++) { // skyLight, blockLight
                int n = buf.readVarInt();
                for (int j = 0; j < n; j++) {
                    int len = buf.readVarInt();
                    buf.skip(len);
                }
            }
            ChunkDecoder.Decoded decoded = ChunkDecoder.decode(chunkData, c.minY(), c.worldHeight(),
                BASE_Y, WINDOW_HEIGHT, MAPPER, c.biomeNames());
            c.listener().onChunk(cx, cz, ChunkDecoder.encodeRle(decoded.voxels()), decoded.biomes());
        } catch (RuntimeException e) {
            LOG.warning("map_chunk 解析失败 (" + cx + "," + cz + ") pos=" + buf.pos()
                + " remaining=" + buf.remaining() + ": " + e.getMessage());
            throw e;
        }
    }

    private static void handleBlockChange(McClient c, PacketBuf buf) {
        long packed = buf.readPosition();
        int stateId = buf.readVarInt();
        int id = MAPPER.paletteOf(stateId);
        if (id < 0) id = PaletteMapper.STONE;
        c.listener().onBlockChange(PacketBuf.posX(packed), PacketBuf.posY(packed),
            PacketBuf.posZ(packed), id);
    }

    private static void handleMultiBlockChange(McClient c, PacketBuf buf) {
        long packed = buf.readLong();
        int cx = (int) (packed >> 42);
        int cz = (int) ((packed << 22) >> 42);
        int cy = (int) ((packed << 44) >> 44);
        int count = buf.readVarInt();
        if (count < 0 || count > 4096) throw new IllegalArgumentException("multi_block_change 数量非法: " + count);
        int[] lx = new int[count];
        int[] ly = new int[count];
        int[] lz = new int[count];
        int[] ids = new int[count];
        for (int i = 0; i < count; i++) {
            int rec = buf.readVarInt();
            int stateId = rec >>> 12;
            lx[i] = (rec >> 8) & 0xF;
            lz[i] = (rec >> 4) & 0xF;
            ly[i] = cy * 16 + (rec & 0xF);
            int id = MAPPER.paletteOf(stateId);
            ids[i] = id < 0 ? PaletteMapper.STONE : id;
        }
        c.listener().onMultiBlockChange(cx, cz, lx, ly, lz, ids);
    }

    private static void handleUnloadChunk(McClient c, PacketBuf buf) {
        int cz = buf.readInt();
        int cx = buf.readInt();
        c.listener().onUnloadChunk(cx, cz);
    }

    // ---------------------------------------------------------------- 聊天

    private static void handleSystemChat(McClient c, PacketBuf buf) {
        String text = NbtText.parse(buf);
        boolean actionBar = buf.readBool();
        if (actionBar) return;
        c.listener().onChat("", text);
    }

    private static void handlePlayerChat(McClient c, PacketBuf buf) {
        buf.readUuid(); // senderUuid
        buf.readVarInt(); // index
        if (buf.readBool()) buf.skip(256); // signature
        String plain = buf.readString();
        buf.readLong(); // timestamp
        buf.readLong(); // salt
        int prevCount = buf.readVarInt();
        for (int i = 0; i < prevCount; i++) {
            buf.readVarInt(); // messageId
            if (buf.readBool()) buf.skip(256); // signature（option buffer 256）
        }
        if (buf.readBool()) buf.skipNbt(); // unsignedChatContent
        int filterType = buf.readVarInt();
        if (filterType == 2) { // filterTypeMask：仅 filterType==2 时存在（array of i64）
            int n = buf.readVarInt();
            buf.skip(n * 8);
        }
        buf.readVarInt(); // type
        String networkName = NbtText.parse(buf);
        if (buf.readBool()) buf.skipNbt(); // networkTargetName
        c.listener().onChat(networkName, plain);
    }

    private static void handleProfilelessChat(McClient c, PacketBuf buf) {
        String message = NbtText.parse(buf);
        buf.readVarInt(); // type
        String name = NbtText.parse(buf);
        if (buf.readBool()) buf.skipNbt(); // target
        c.listener().onChat(name, message);
    }

    // ---------------------------------------------------------------- 状态

    private static void handleHealth(McClient c, PacketBuf buf) {
        float health = buf.readFloat();
        int food = buf.readVarInt();
        float saturation = buf.readFloat();
        c.listener().onHealth(health, food, saturation);
    }

    private static void handleWindowItems(McClient c, PacketBuf buf) {
        int windowId = buf.readUnsignedByte();
        buf.readVarInt(); // stateId
        int count = buf.readVarInt();
        if (count < 0 || count > 256) throw new IllegalArgumentException("window_items 槽数非法: " + count);
        McClient.Slot[] slots = new McClient.Slot[count];
        for (int i = 0; i < count; i++) slots[i] = readSlot(buf);
        readSlot(buf); // carriedItem
        if (windowId == 0) {
            for (int i = 0; i < 9; i++) {
                int idx = 36 + i;
                c.setHotbarSlot(i, idx < count ? slots[idx] : McClient.EMPTY_SLOT);
            }
            c.emitInventory();
        }
    }

    private static void handleSetSlot(McClient c, PacketBuf buf) {
        int windowId = buf.readByte();
        buf.readVarInt(); // stateId
        int slot = buf.readShort();
        McClient.Slot s = readSlot(buf);
        if (windowId == 0 && slot >= 36 && slot <= 44) {
            c.setHotbarSlot(slot - 36, s);
            c.emitInventory();
        }
    }

    private static void handleHeldItemSlot(McClient c, PacketBuf buf) {
        int slot = buf.readByte();
        c.setSelectedSlot(slot);
        c.emitInventory();
    }

    private static McClient.Slot readSlot(PacketBuf buf) {
        if (!buf.readBool()) return McClient.EMPTY_SLOT;
        int itemId = buf.readVarInt();
        int count = buf.readByte();
        buf.skipOptionalNbt();
        return new McClient.Slot(itemId, count, ItemIdMapper.nameOf(itemId),
            ItemIdMapper.labelOf(itemId), ItemIdMapper.blockIdOf(itemId));
    }

    // ---------------------------------------------------------------- 位置/心跳/断开

    private static void handlePosition(McClient c, PacketBuf buf) {
        double x = buf.readDouble();
        double y = buf.readDouble();
        double z = buf.readDouble();
        float yaw = buf.readFloat();
        float pitch = buf.readFloat();
        buf.readByte(); // flags
        int teleportId = buf.readVarInt();
        c.listener().onPosition(x, y, z, yaw, pitch);
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.varInt(teleportId);
        c.sendPlay(0x00, w); // teleport_confirm
    }

    private static void handleKeepAlive(McClient c, PacketBuf buf) {
        long id = buf.readLong();
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.int64(id);
        c.sendPlay(0x15, w); // keep_alive (toServer)
    }

    /**
     * play 阶段 clientbound ping（1.20.4 / protocol 765，0x33，int id）→ serverbound pong（0x24）。
     *
     * <p>原版客户端收到 ping 必须原样回 pong；不回包时反作弊（GrimAC 等）约 60 秒后按
     * disconnect.timeout 踢出。keep_alive 自动应答不能代替它。</p>
     */
    private static void handlePing(McClient c, PacketBuf buf) {
        int id = buf.readInt();
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.int32(id);
        c.sendPlay(0x24, w); // pong (toServer)
    }

    private static void handleKick(McClient c, PacketBuf buf) {
        String reason = NbtText.parse(buf);
        c.listener().onDisconnect(reason);
        c.close();
    }

    // ---------------------------------------------------------------- 区块批次

    /** 1.20.4 区块批次：收到 chunk_batch_finished 必须回 chunk_batch_received，否则服务端停发区块。 */
    private static void handleChunkBatchFinished(McClient c, PacketBuf buf) {
        buf.readVarInt(); // batchSize
        PacketBuf.Writer w = new PacketBuf.Writer();
        w.float32(9.0f); // chunksPerTick
        c.sendPlay(0x07, w);
    }

    // ---------------------------------------------------------------- 玩家/实体

    private static void handlePlayerInfo(McClient c, PacketBuf buf) {
        try {
            int action = buf.readUnsignedByte();
            int count = buf.readVarInt();
            if (count < 0 || count > 2048) throw new IllegalArgumentException("player_info 数量非法: " + count);
            boolean add = (action & 0x01) != 0;
            boolean initChat = (action & 0x02) != 0;
            boolean updGm = (action & 0x04) != 0;
            boolean updListed = (action & 0x08) != 0;
            boolean updLatency = (action & 0x10) != 0;
            boolean updDisplay = (action & 0x20) != 0;
            for (int i = 0; i < count; i++) {
                java.util.UUID uuid = buf.readUuid();
                if (add) {
                    String name = buf.readString();
                    int props = buf.readVarInt();
                    for (int j = 0; j < props; j++) {
                        buf.readString(); // name
                        buf.readString(); // value
                        if (buf.readBool()) buf.readString(); // signature
                    }
                    c.addPlayer(uuid, name);
                }
                if (initChat) {
                    if (buf.readBool()) { // chat_session option
                        buf.skip(16); // sessionId
                        buf.readLong(); // expiresAt
                        int keyLen = buf.readVarInt();
                        buf.skip(keyLen);
                        int sigLen = buf.readVarInt();
                        buf.skip(sigLen);
                    }
                }
                if (updGm) buf.readVarInt();
                if (updListed) buf.readVarInt();
                if (updLatency) buf.readVarInt();
                if (updDisplay) buf.skipOptionalNbt();
            }
        } catch (RuntimeException e) {
            // 结构不符（例如含未预期的 chat_session 字段）时丢弃该包，不断开连接
            LOG.warning("player_info 解析失败，已忽略: " + e.getMessage());
        }
    }

    private static void handlePlayerRemove(McClient c, PacketBuf buf) {
        int n = buf.readVarInt();
        if (n < 0 || n > 2048) throw new IllegalArgumentException("player_remove 数量非法: " + n);
        java.util.List<java.util.UUID> uuids = new java.util.ArrayList<>(n);
        for (int i = 0; i < n; i++) uuids.add(buf.readUuid());
        c.removePlayers(uuids);
    }

    private static void handleSpawnEntity(McClient c, PacketBuf buf) {
        int entityId = buf.readVarInt();
        java.util.UUID uuid = buf.readUuid();
        int type = buf.readVarInt();
        double x = buf.readDouble();
        double y = buf.readDouble();
        double z = buf.readDouble();
        float pitch = buf.readByte() * 360f / 256f;
        float yaw = buf.readByte() * 360f / 256f;
        buf.readByte(); // headPitch
        buf.readVarInt(); // objectData
        buf.skip(6); // velocity
        c.spawnEntity(entityId, uuid, type, x, y, z, yaw, pitch);
    }

    private static void handleRelEntityMove(McClient c, PacketBuf buf) {
        int entityId = buf.readVarInt();
        double dx = buf.readShort() / 4096.0;
        double dy = buf.readShort() / 4096.0;
        double dz = buf.readShort() / 4096.0;
        buf.readBool(); // onGround
        c.moveEntity(entityId, dx, dy, dz, 0f, 0f, false);
    }

    private static void handleEntityMoveLook(McClient c, PacketBuf buf) {
        int entityId = buf.readVarInt();
        double dx = buf.readShort() / 4096.0;
        double dy = buf.readShort() / 4096.0;
        double dz = buf.readShort() / 4096.0;
        float yaw = buf.readByte() * 360f / 256f;
        float pitch = buf.readByte() * 360f / 256f;
        buf.readBool(); // onGround
        c.moveEntity(entityId, dx, dy, dz, yaw, pitch, true);
    }

    private static void handleEntityTeleport(McClient c, PacketBuf buf) {
        int entityId = buf.readVarInt();
        double x = buf.readDouble();
        double y = buf.readDouble();
        double z = buf.readDouble();
        float yaw = buf.readByte() * 360f / 256f;
        float pitch = buf.readByte() * 360f / 256f;
        buf.readBool(); // onGround
        c.teleportEntity(entityId, x, y, z, yaw, pitch);
    }

    private static void handleEntityDestroy(McClient c, PacketBuf buf) {
        int n = buf.readVarInt();
        if (n < 0 || n > 4096) throw new IllegalArgumentException("entity_destroy 数量非法: " + n);
        int[] ids = new int[n];
        for (int i = 0; i < n; i++) ids[i] = buf.readVarInt();
        c.destroyEntities(ids);
    }
}
