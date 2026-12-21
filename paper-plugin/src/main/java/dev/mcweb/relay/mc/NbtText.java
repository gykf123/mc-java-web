package dev.mcweb.relay.mc;

import java.util.ArrayList;
import java.util.List;

/**
 * 1.20.4 的 anonymous NBT 聊天组件 → 纯文本。
 *
 * <p>服务端下发的聊天内容（{@code system_chat}、{@code player_chat} 的
 * networkName、{@code kick_disconnect} 的 reason 等）都是 NBT 形式的组件树。
 * 前端只需要可读文本，因此这里做「尽力而为」的扁平化：</p>
 * <ul>
 *   <li>根类型 8（string）→ 直接返回字符串；</li>
 *   <li>根类型 9（list）→ 拼接所有元素；</li>
 *   <li>根类型 10（compound）→ 取 {@code text}、{@code translate}（+{@code with}）、
 *       {@code extra}，其余字段跳过；</li>
 *   <li>其他类型 → 跳过负载并返回空串。</li>
 * </ul>
 *
 * <p>不解析样式（颜色/粗体/点击事件），因为前端聊天框只显示纯文本。</p>
 */
public final class NbtText {

    private NbtText() {
    }

    /** 解析一个 anonymous NBT 组件（根 tag 类型字节 + 负载）。 */
    public static String parse(PacketBuf b) {
        int type = b.readUnsignedByte();
        if (type == 0) return "";
        return readPayload(b, type);
    }

    /** 解析 anonOptionalNbt（0 表示无内容）。 */
    public static String parseOptional(PacketBuf b) {
        int type = b.readUnsignedByte();
        if (type == 0) return "";
        return readPayload(b, type);
    }

    private static String readPayload(PacketBuf b, int type) {
        switch (type) {
            case 8 -> {
                return b.readNbtString();
            }
            case 9 -> {
                int elem = b.readUnsignedByte();
                int n = b.readInt();
                if (n <= 0) return "";
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < n; i++) sb.append(readPayload(b, elem));
                return sb.toString();
            }
            case 10 -> {
                return readCompound(b);
            }
            default -> {
                b.skipNbtPayload(type);
                return "";
            }
        }
    }

    private static String readCompound(PacketBuf b) {
        String text = null;
        String translate = null;
        String extra = "";
        List<String> with = new ArrayList<>();
        while (true) {
            int t = b.readUnsignedByte();
            if (t == 0) break;
            String name = b.readNbtString();
            switch (name) {
                case "text" -> text = readPayload(b, t);
                case "translate" -> translate = readPayload(b, t);
                case "extra" -> extra = readPayload(b, t);
                case "with" -> {
                    if (t == 9) {
                        int elem = b.readUnsignedByte();
                        int n = b.readInt();
                        for (int i = 0; i < n; i++) with.add(readPayload(b, elem));
                    } else {
                        with.add(readPayload(b, t));
                    }
                }
                default -> b.skipNbtPayload(t);
            }
        }
        StringBuilder sb = new StringBuilder();
        if (text != null) sb.append(text);
        if (translate != null) {
            sb.append(translate);
            if (!with.isEmpty()) {
                sb.append(' ');
                sb.append(String.join(" ", with));
            }
        } else if (text == null && !with.isEmpty()) {
            sb.append(String.join(" ", with));
        }
        sb.append(extra);
        return sb.toString();
    }
}
