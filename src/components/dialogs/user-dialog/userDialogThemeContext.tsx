import { createContext, useContext, type ReactNode } from 'react';

import type { ProfileThemeColors } from './profileThemeColors';

/**
 * 当前资料页的 VRC+ 主题配色（已过可读性修正）。
 *
 * 由 `UserDialogTabbedView` 计算一次（跟随「显示 VRC+ 资料主题」开关），
 * 标签栏 / 「…」按钮 / 信息页标签与图标 / 滚动条都从这里取色；
 * `null` 表示没有主题色（全部保持默认外观）。
 */
const UserDialogThemeColorsContext = createContext<ProfileThemeColors | null>(
    null
);

export function UserDialogThemeColorsProvider({
    colors,
    children
}: {
    colors: ProfileThemeColors | null;
    children: ReactNode;
}) {
    return (
        <UserDialogThemeColorsContext value={colors}>
            {children}
        </UserDialogThemeColorsContext>
    );
}

export function useUserDialogThemeColors(): ProfileThemeColors | null {
    return useContext(UserDialogThemeColorsContext);
}
