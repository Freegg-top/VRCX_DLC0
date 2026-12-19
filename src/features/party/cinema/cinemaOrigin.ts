// 放映厅的「从哪儿来」。
//
// B 站播放页把视频送进放映厅之后会跳到放映厅页；顶栏的返回按钮要回到原来的
// 页面（接着逛小 B 站），而不是一律回频道页。来源记在路由的 state 上
// （`navigate(CINEMA_ROUTE, { state })`）：它只跟着这一条历史记录，从频道页
// 正常打开放映厅时没有，返回按钮就退回到频道页（`actions.backTo`）。

/** 路由 state 里存「从哪儿来」的键。 */
const CINEMA_ORIGIN_KEY = 'cinemaOrigin';

export type CinemaOriginState = Record<typeof CINEMA_ORIGIN_KEY, string>;

/** 只认应用内的地址（单斜杠开头），别的（外链、空串）一律不记。 */
function normalizeOrigin(path: unknown): string | null {
    if (typeof path !== 'string') {
        return null;
    }
    const value = path.trim();
    if (!value.startsWith('/') || value.startsWith('//')) {
        return null;
    }
    return value;
}

/** 跳放映厅时带的 state；地址不合法就不带（返回按钮退回频道页）。 */
export function cinemaOriginState(path: string): CinemaOriginState | undefined {
    const origin = normalizeOrigin(path);
    return origin === null ? undefined : { [CINEMA_ORIGIN_KEY]: origin };
}

/** 从路由 state 里读出「从哪儿来」；没有就返回 null。 */
export function readCinemaOrigin(state: unknown): string | null {
    if (!state || typeof state !== 'object') {
        return null;
    }
    return normalizeOrigin(
        (state as Record<string, unknown>)[CINEMA_ORIGIN_KEY]
    );
}
