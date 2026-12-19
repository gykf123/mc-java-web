package io.github.gykf123.mcwebrelay.world;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Material → 前端调色板 ID 的映射。
 *
 * <p>前端只认 0..15 的调色板（与离线演示模式、Node 网关 live 模式共用同一张表），
 * 因此这里必须把 Paper 的 Material 名字降级到最接近的调色板项。
 * 未覆盖的方块统一按石头渲染：宁可多一块实心石头，也不要出现「空气墙」导致
 * 前端碰撞判定与实际地形不一致。</p>
 */
public final class PaletteMapper {

    public static final int AIR = 0;
    public static final int STONE = 1;
    public static final int DIRT = 2;
    public static final int GRASS = 3;
    public static final int SAND = 4;
    public static final int WATER = 5;
    public static final int LOG = 6;
    public static final int LEAVES = 7;
    public static final int PLANKS = 8;
    public static final int GLASS = 9;
    public static final int COBBLESTONE = 10;
    public static final int BEDROCK = 11;
    public static final int GRAVEL = 12;
    public static final int COAL_ORE = 13;
    public static final int IRON_ORE = 14;
    public static final int SNOW = 15;

    /** 顺序即优先级：先匹配到的规则生效。 */
    private static final Rule[] RULES = new Rule[] {
        new Rule("^(air|cave_air|void_air)$", AIR),
        new Rule("water", WATER),
        new Rule("^bedrock$", BEDROCK),
        new Rule("^grass_block$", GRASS),
        new Rule("^(dirt|coarse_dirt|rooted_dirt|podzol|mycelium|farmland|dirt_path)$", DIRT),
        new Rule("^(sand|red_sand|sandstone|suspicious_sand)$", SAND),
        new Rule("^gravel$", GRAVEL),
        new Rule("^(snow|snow_block|powder_snow)$", SNOW),
        new Rule("^(glass|glass_pane|tinted_glass)$", GLASS),
        new Rule("^(cobblestone|mossy_cobblestone)$", COBBLESTONE),
        new Rule("^(coal_ore|deepslate_coal_ore)$", COAL_ORE),
        new Rule("^(iron_ore|deepslate_iron_ore)$", IRON_ORE),
        new Rule("(_log|_wood|_stem|_hyphae)$", LOG),
        new Rule("_leaves$", LEAVES),
        new Rule("_planks$", PLANKS),
        new Rule("stone", STONE),
    };

    private PaletteMapper() {
    }

    /** Material 名（大小写不敏感）→ 调色板 ID。 */
    public static int toPalette(String materialName) {
        String name = materialName.toLowerCase(Locale.ROOT);
        for (Rule r : RULES) {
            if (r.pattern.matcher(name).find()) return r.id;
        }
        return STONE;
    }

    /** 调色板 ID → 可放置的 Material 名（浏览器放置方块时使用）。 */
    public static String toMaterialName(int paletteId) {
        switch (paletteId) {
            case STONE: return "STONE";
            case DIRT: return "DIRT";
            case GRASS: return "GRASS_BLOCK";
            case SAND: return "SAND";
            case WATER: return "WATER";
            case LOG: return "OAK_LOG";
            case LEAVES: return "OAK_LEAVES";
            case PLANKS: return "OAK_PLANKS";
            case GLASS: return "GLASS";
            case COBBLESTONE: return "COBBLESTONE";
            case BEDROCK: return "BEDROCK";
            case GRAVEL: return "GRAVEL";
            case COAL_ORE: return "COAL_ORE";
            case IRON_ORE: return "IRON_ORE";
            case SNOW: return "SNOW_BLOCK";
            default: return "AIR";
        }
    }

    private static final class Rule {
        final Pattern pattern;
        final int id;

        Rule(String regex, int id) {
            this.pattern = Pattern.compile(regex);
            this.id = id;
        }
    }
}
