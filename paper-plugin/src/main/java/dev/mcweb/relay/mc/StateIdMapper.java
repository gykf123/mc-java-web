package dev.mcweb.relay.mc;

import dev.mcweb.relay.world.PaletteMapper;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;
import org.bukkit.Material;

/**
 * 全局 block state id → 前端调色板 ID 的映射。
 *
 * <p>协议里的区块数据只给 state id（全局调色板索引），要变成前端的 0..15 调色板
 * 必须知道方块名字。Paper 没有公开 API 做这件事，因此这里用反射走服务端内部表：
 * {@code Block.q}（{@code RegistryBlockID<IBlockData>}）→ {@code a(int)} →
 * {@code IBlockData.getBukkitMaterial()} → {@link PaletteMapper}。</p>
 *
 * <p>反射失败（服务端版本不匹配）时 {@link #paletteOf(int)} 返回 -1，调用方按
 * 「未知方块」处理（渲染为石头），并在日志里提示一次，绝不假装映射成功。</p>
 */
public final class StateIdMapper {

    private static final int UNKNOWN = -1;

    private final Object stateRegistry;
    private final Method fromId;
    private final Method stateByIdStatic;
    private final Method getBukkitMaterial;
    private final Map<Integer, Integer> cache = new HashMap<>();
    private final boolean available;

    public StateIdMapper() {
        Object reg = null;
        Method byId = null;
        Method staticById = null;
        Method material = null;
        try {
            Class<?> blockClass = Class.forName("net.minecraft.world.level.block.Block");
            // Paper 1.21.4+ / 26.x（Mojang 映射）：Block.stateById(int) 静态方法
            // + net.minecraft.world.level.block.state.BlockState#getBukkitMaterial()
            try {
                staticById = blockClass.getMethod("stateById", int.class);
                Class<?> stateClass = Class.forName("net.minecraft.world.level.block.state.BlockState");
                material = stateClass.getMethod("getBukkitMaterial");
            } catch (Throwable ignored) {
                staticById = null;
                material = null;
            }
            if (staticById == null) {
                // 旧版（1.20.4 混淆名）：Block.q -> a(int) -> IBlockData.getBukkitMaterial()
                Field f = findField(blockClass, "q", "BLOCK_STATE_REGISTRY");
                if (f != null) {
                    f.setAccessible(true);
                    reg = f.get(null);
                    if (reg != null) {
                        byId = findMethod(reg.getClass(), "a", "fromId", "byId");
                        Class<?> stateClass = Class.forName("net.minecraft.world.level.block.state.IBlockData");
                        material = stateClass.getMethod("getBukkitMaterial");
                    }
                }
            }
        } catch (Throwable t) {
            reg = null;
        }
        this.stateRegistry = reg;
        this.fromId = byId;
        this.stateByIdStatic = staticById;
        this.getBukkitMaterial = material;
        this.available = material != null && (staticById != null || (reg != null && byId != null));
    }

    public boolean available() {
        return available;
    }

    /** state id → 调色板 ID；0（空气）恒为 0；映射失败返回 -1。 */
    public int paletteOf(int stateId) {
        if (stateId == 0) return 0;
        Integer hit = cache.get(stateId);
        if (hit != null) return hit;
        int id = UNKNOWN;
        if (available) {
            try {
                Object state = stateByIdStatic != null
                        ? stateByIdStatic.invoke(null, stateId)
                        : fromId.invoke(stateRegistry, stateId);
                if (state != null) {
                    Object mat = getBukkitMaterial.invoke(state);
                    if (mat instanceof Material m) {
                        id = PaletteMapper.toPalette(m.name());
                    }
                }
            } catch (Throwable t) {
                id = UNKNOWN;
            }
        }
        cache.put(stateId, id);
        return id;
    }

    private static Field findField(Class<?> c, String... names) {
        for (String n : names) {
            try {
                return c.getDeclaredField(n);
            } catch (NoSuchFieldException ignored) {
                // 试下一个候选名
            }
        }
        return null;
    }

    private static Method findMethod(Class<?> c, String... names) {
        for (String n : names) {
            try {
                return c.getMethod(n, int.class);
            } catch (NoSuchMethodException ignored) {
                // 试下一个候选名
            }
        }
        return null;
    }
}
