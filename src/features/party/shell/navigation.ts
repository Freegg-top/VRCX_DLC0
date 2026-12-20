// 界面自己需要的页面跳转（不是控制器发起的那些）。
//
// 标题栏胶囊、频道页都在路由树里，直接用 react-router 的 `useNavigate`。
// 网易云页头那枚胶囊是例外：它的宿主页面（`NeteaseMusicPage`）在现有单测里
// 没有包 Router，不能用 `useNavigate`，所以由全局宿主 `ChannelHost` 把跳转函数
// 登记到这里，胶囊点击时调用。
//
// 群组频道的「邀请进入频道」提示也走这里：点「加入频道」时要带上路由状态
// （`{ groupChannelInvite: true }`），页面据此自动加入一次。

type ChannelNavigate = (path: string, state?: unknown) => void;

let navigate: ChannelNavigate | null = null;

export function setChannelNavigate(next: ChannelNavigate | null): void {
    navigate = next;
}

export function channelNavigate(path: string, state?: unknown): void {
    // 没有路由状态时保持原来的单参数调用，不带多余的空参数。
    if (state === undefined) {
        navigate?.(path);
        return;
    }
    navigate?.(path, state);
}
