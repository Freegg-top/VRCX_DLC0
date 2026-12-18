// 网易云客户端外壳的对外出口。

export { NeteaseShell, type NeteaseShellProps } from './NeteaseShell';
export {
    Sidebar,
    SidebarWithOwnAccount,
    type NeteaseShellAccount,
    type SidebarProps,
    type SidebarWithOwnAccountProps
} from './Sidebar';
export { TopBar, type TopBarProps } from './TopBar';
export {
    isSameNeteaseRoute,
    resetNeteaseNav,
    useNeteaseNav,
    useNeteaseNavStore,
    type NeteaseNavEntry,
    type NeteaseNavKind,
    type NeteaseRoute
} from './neteaseNav';
