/**
 * 移动端复制到剪贴板。
 *
 * 移动命令面里**没有**剪贴板命令（桌面 `copyTextToClipboard` 直接用 Web Clipboard
 * API）。这里照同一条路走，并补一条 `execCommand('copy')` 兜底：安卓 WebView 在
 * 非安全上下文里 `navigator.clipboard` 可能是 `undefined` 或直接抛错。
 *
 * 两条都失败时返回 `false`，调用方必须给出替代：把文本显示出来供长按复制
 * （`CopyTextSheet`）。
 */
export async function copyMobileText(text: string): Promise<boolean> {
    const value = String(text ?? '');
    if (!value) {
        return false;
    }

    try {
        const clipboard =
            typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
        if (clipboard?.writeText) {
            await clipboard.writeText(value);
            return true;
        }
    } catch (error) {
        console.debug('[mobile-clipboard] navigator.clipboard failed:', error);
    }

    if (typeof document === 'undefined') {
        return false;
    }
    try {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.setAttribute('readonly', 'true');
        textarea.setAttribute('aria-hidden', 'true');
        textarea.style.position = 'fixed';
        textarea.style.top = '-1000px';
        textarea.style.left = '-1000px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, value.length);
        const copied = document.execCommand('copy');
        document.body.removeChild(textarea);
        return copied === true;
    } catch (error) {
        console.debug('[mobile-clipboard] execCommand copy failed:', error);
        return false;
    }
}
