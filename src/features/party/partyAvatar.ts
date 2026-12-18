// 头像地址校验：云端 / 房间里带回来的头像地址统一走这里。
//
// 只接受 `https://` 开头的地址；其它（`http:`、`data:`、`javascript:`、相对路径、垃圾
// 文本）一律返回 null，界面用占位头像（`AvatarFallback`）。

export function safePartyAvatarUrl(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed.toLowerCase().startsWith('https://')) {
        return null;
    }
    try {
        const url = new URL(trimmed);
        return url.protocol === 'https:' ? trimmed : null;
    } catch {
        return null;
    }
}
