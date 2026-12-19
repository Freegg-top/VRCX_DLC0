import { parsePath } from 'react-router';

/**
 * 「始终收起右栏（好友侧栏）」的路由白名单。
 *
 * 规则（2026-12-18 用户定案）：
 * - 小B站 `/mini-bili` 与网易云 `/netease-music` 里好友侧栏始终收起；
 * - 放映厅 `/channel/cinema` 需要整幅画面，同样收起；
 * - 频道页 `/channel` 自己就是三栏（成员栏已经占了右边），也收起；
 * - 其它页面跟随用户的全局开关（`useShellStore.rightSidebarOpen`）。
 *
 * 白名单只决定「实际是否显示」，不改写用户的开关与它的持久化值：
 * 在这些页面里退出应用、切换页面，都不会丢掉用户「展开」的偏好。
 *
 * 模块保留下来，是为了让「哪些路由强制收起右栏」有唯一、可测试的落点：
 * 以后要按路由收起右栏，只需要往这里加路径。
 */
const sidePanelHiddenPaths: readonly string[] = [
    '/mini-bili',
    '/netease-music',
    // 更具体的路径排在前面：`/channel/cinema` 命中的是它自己，而不是父路径 `/channel`。
    '/channel/cinema',
    // 群组频道页和频道页一样是整幅聊天界面，右栏（好友侧栏）同样收起。
    // 群组频道的放映厅（`/channel/group/:groupId/cinema`）也在这个前缀下面：
    // `matchesPath` 认「等于或以 `路径/` 开头」，所以不需要单独写一条。
    '/channel/group',
    '/channel'
];

function matchesPath(pathname: string, path: string) {
    return pathname === path || pathname.startsWith(`${path}/`);
}

/** 当前路由若命中白名单则返回该路径，否则 undefined。 */
export function getDefaultHiddenSidePanelPath(
    pathname: string
): string | undefined {
    return sidePanelHiddenPaths.find((path) => matchesPath(pathname, path));
}

/** 当前路由是否强制收起右栏（命中白名单）。 */
export function isSidePanelForcedHiddenPath(pathname: string): boolean {
    return getDefaultHiddenSidePanelPath(pathname) !== undefined;
}

/**
 * 判断右栏时该用哪个路径。
 *
 * 启动恢复上次页面时入口是 `/`，挂的是 `RememberedPageRedirect`：它要到 effect 里
 * 才真正跳转，而外壳已经先在 `/` 上渲染过一次。这一帧若按 `/` 判断，强制收起的
 * 页面（小B站 / 网易云）会先闪一帧右栏 —— 所以入口是 `/` 时改按「将要恢复到的
 * 页面」判断（`lastRoute` 可能带 search / hash，只取 pathname）。
 *
 * 其它路径原样返回：深链直接进 `/mini-bili` 时不经过 `/`，没有这一帧。
 */
export function resolveSidePanelPathname(
    pathname: string,
    rememberedRoute: string
): string {
    if (pathname !== '/') {
        return pathname;
    }
    const { pathname: rememberedPathname = '' } = parsePath(rememberedRoute);
    return rememberedPathname || pathname;
}
