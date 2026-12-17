// freegg 网站账号的登录表单状态：歌单解析页与网易云页的登录对话框共用。
// 只管表单本身（输入 / 提交 / 报错），登录成功后要做什么交给调用方。

import { useCallback, useState } from 'react';

import { freeggLogin } from '@/features/freegg-parse/freeggApiRepository';

import { readApiError } from './MusicParseModel';

/** `message` 为空表示拿不到服务器文案，界面退回通用提示。 */
export type FreeggLoginErrorState = {
    message: string | null;
};

function toErrorState(error: unknown): FreeggLoginErrorState {
    return { message: readApiError(error)?.message ?? null };
}

export function useFreeggLogin(
    onLoggedIn?: (username: string) => void | Promise<void>
) {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [remember, setRemember] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<FreeggLoginErrorState | null>(null);

    const submit = useCallback(async () => {
        if (busy) {
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const loggedIn = await freeggLogin({
                username,
                password,
                remember
            });
            if (!loggedIn.loggedIn) {
                // 程序侧的网络类失败（文案以 "Freegg API" 开头）不带网站说明：
                // 留空让登录对话框显示翻译好的「登录失败」，而不是一句英文报错。
                const message = loggedIn.message ?? null;
                setError({
                    message:
                        message && !message.startsWith('Freegg API')
                            ? message
                            : null
                });
                return;
            }
            setPassword('');
            await onLoggedIn?.(loggedIn.username ?? username);
        } catch (requestError) {
            setError(toErrorState(requestError));
        } finally {
            setBusy(false);
        }
    }, [busy, onLoggedIn, password, remember, username]);

    return {
        username,
        password,
        remember,
        busy,
        error,
        setUsername,
        setPassword,
        setRemember,
        submit
    };
}

export type FreeggLoginController = ReturnType<typeof useFreeggLogin>;
