/**
 * 「默认隐藏右栏」的路由白名单。
 *
 * 定案：任何页面都保持右栏（方便随时切换聚焦账号）。历史上这里有三条路由
 * （`/friends-locations`、`/social/friend-list`、`/charts/mutual`）默认隐藏右栏，
 * 必须该路由单独 opt-in 才显示 —— 白名单已清空，右栏在所有路由上都跟随全局开关。
 *
 * 模块保留下来，是为了让「哪些路由默认隐藏右栏」有唯一、可测试的落点：
 * 以后真要按路由隐藏，只需要往这里加路径。
 */
const sidePanelHiddenPaths: readonly string[] = [];

function matchesPath(pathname: string, path: string) {
    return pathname === path || pathname.startsWith(`${path}/`);
}

/** 当前路由若命中白名单则返回该路径，否则 undefined（白名单清空后恒为 undefined）。 */
export function getDefaultHiddenSidePanelPath(
    pathname: string
): string | undefined {
    return sidePanelHiddenPaths.find((path) => matchesPath(pathname, path));
}
