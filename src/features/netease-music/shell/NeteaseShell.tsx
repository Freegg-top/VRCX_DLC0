// 网易云客户端的外壳：左侧栏 + 顶栏 + 内容区 + 底部播放条。
//
// 外壳是受控的：页面、播放条、盖在内容区上的层都由主会话通过属性传进来，外壳只管版式、
// 页面内导航（后退 / 前进 / 滚动位置）和侧栏的登录区。内容区的滚动位置由外壳负责恢复，
// 页面不要自己改内容区的滚动位置。

import { HammerIcon } from 'lucide-react';
import type { KeyboardEvent, ReactNode, RefObject, UIEvent } from 'react';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';

import type { SongLevel } from '../client/types';
import { NETEASE_THEME_VARS } from '../neteaseTheme';
import {
    useNeteaseNav,
    useNeteaseNavStore,
    type NeteaseRoute
} from './neteaseNav';
import {
    Sidebar,
    SidebarWithOwnAccount,
    type NeteaseShellAccount
} from './Sidebar';
import { TopBar } from './TopBar';

export type NeteaseShellProps = {
    /** 内容区：按当前路由渲染页面；返回 null 时显示「正在制作」占位。 */
    renderPage: (route: NeteaseRoute) => ReactNode;
    /** 底部播放条。 */
    playerBar?: ReactNode;
    /** 盖在内容区上的层（歌词页、队列、评论抽屉）。 */
    overlays?: ReactNode;
    /**
     * 挂到根元素上的键盘事件处理（空格播放 / 暂停、Ctrl + 方向键切歌）。
     * 事件原样透传：焦点在输入框里时要不要响应，由主会话自己判断。
     */
    onPlayerKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
    /** 未登录时点「私人FM」「每日推荐」或「登录账号」：打开登录对话框。 */
    onRequireLogin?: () => void;
    /** 回车或点搜索建议；不传时导航到搜索页。 */
    onSearch?: (keyword: string) => void;
    /** 当前音质与切换回调；外壳不保存，由主会话放在播放设置里。 */
    level: SongLevel;
    onLevelChange: (level: SongLevel) => void;
    /** 侧栏登录区用的账号信息；不传时侧栏自己用 `useNeteaseMusic` 维护一份。 */
    account?: NeteaseShellAccount;
    /** 顶栏右侧、音质下拉后面的额外内容（比如「VRChat 链接」按钮）。 */
    topBarExtra?: ReactNode;
};

/** 外壳宽度小于这个值时左侧栏收窄成 64px。 */
const NARROW_SHELL_WIDTH = 900;

function useCollapsedSidebar(rootRef: RefObject<HTMLDivElement | null>) {
    const [collapsed, setCollapsed] = useState(false);

    useEffect(() => {
        const element = rootRef.current;
        // 没有 ResizeObserver（单测 / 老环境）时保持展开
        if (!element || typeof ResizeObserver === 'undefined') {
            return;
        }
        const measure = () => {
            const width = element.clientWidth;
            setCollapsed(width > 0 && width < NARROW_SHELL_WIDTH);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => {
            observer.disconnect();
        };
    }, [rootRef]);

    return collapsed;
}

/** 按历史记录的 `scrollKey` 记住并恢复内容区的滚动位置。 */
function useScrollMemory(
    contentRef: RefObject<HTMLElement | null>,
    scrollKey: string,
    rememberScroll: (scrollKey: string, top: number) => void
) {
    // 还没恢复到位的目标位置；用户一动手就放弃
    const pendingRef = useRef<number | null>(null);

    const applyPending = useCallback(() => {
        const element = contentRef.current;
        const target = pendingRef.current;
        if (!element || target === null) {
            return;
        }
        if (element.scrollTop !== target) {
            element.scrollTop = target;
        }
        // 到位了就不再追；内容还不够长时浏览器会把位置夹住，等内容长出来再试
        if (element.scrollTop >= target) {
            pendingRef.current = null;
        }
    }, [contentRef]);

    useLayoutEffect(() => {
        const element = contentRef.current;
        if (!element) {
            return;
        }
        pendingRef.current =
            useNeteaseNavStore.getState().scroll[scrollKey] ?? 0;
        applyPending();
    }, [scrollKey, contentRef, applyPending]);

    // 页面内容是异步长出来的（骨架屏 → 列表）：内容尺寸一变就再试一次
    useEffect(() => {
        const element = contentRef.current;
        if (!element || typeof ResizeObserver === 'undefined') {
            return;
        }
        const observer = new ResizeObserver(() => {
            applyPending();
        });
        for (const child of Array.from(element.children)) {
            observer.observe(child);
        }
        return () => {
            observer.disconnect();
        };
    });

    const cancelPending = useCallback(() => {
        pendingRef.current = null;
    }, []);

    const handleScroll = useCallback(
        (event: UIEvent<HTMLElement>) => {
            // 还在等内容长出来：别把被夹住的位置写回去
            if (pendingRef.current !== null) {
                return;
            }
            rememberScroll(scrollKey, event.currentTarget.scrollTop);
        },
        [rememberScroll, scrollKey]
    );

    return { handleScroll, cancelPending };
}

function PagePlaceholder() {
    const { t } = useTranslation();
    return (
        <div
            className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center"
            data-testid="ne-shell-placeholder"
        >
            <HammerIcon className="size-8 text-(--ne-text-3)" />
            <p className="text-[17px] font-bold text-(--ne-text)">
                {t('view.netease_client.placeholder_title')}
            </p>
            <p className="max-w-sm text-[13px] text-(--ne-text-2)">
                {t('view.netease_client.placeholder_hint')}
            </p>
        </div>
    );
}

export function NeteaseShell({
    renderPage,
    playerBar,
    overlays,
    onPlayerKeyDown,
    onRequireLogin,
    onSearch,
    level,
    onLevelChange,
    account,
    topBarExtra
}: NeteaseShellProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLElement>(null);
    const collapsed = useCollapsedSidebar(rootRef);
    const {
        route,
        scrollKey,
        selectedKind,
        canGoBack,
        canGoForward,
        navigate,
        back,
        forward,
        rememberScroll
    } = useNeteaseNav();
    const { handleScroll, cancelPending } = useScrollMemory(
        contentRef,
        scrollKey,
        rememberScroll
    );

    const defaultSearch = useCallback(
        (keyword: string) => {
            navigate({ kind: 'search', keyword });
        },
        [navigate]
    );
    const handleSearch = onSearch ?? defaultSearch;

    const page = renderPage(route);
    const hasPage = page !== null && page !== undefined && page !== false;
    const sidebarProps = {
        collapsed,
        selectedKind,
        canGoBack,
        canGoForward,
        onBack: back,
        onForward: forward,
        onNavigate: navigate
    };

    return (
        <div
            ref={rootRef}
            role="presentation"
            className="relative flex h-full min-h-0 overflow-hidden bg-(--ne-content) text-(--ne-text)"
            style={NETEASE_THEME_VARS}
            tabIndex={-1}
            onKeyDown={onPlayerKeyDown}
            data-testid="ne-shell"
        >
            {account ? (
                <Sidebar
                    {...sidebarProps}
                    account={account}
                    onRequireLogin={onRequireLogin ?? account.openLogin}
                />
            ) : (
                <SidebarWithOwnAccount
                    {...sidebarProps}
                    onRequireLogin={onRequireLogin}
                />
            )}

            <div className="flex min-w-0 flex-1 flex-col">
                <TopBar
                    level={level}
                    onLevelChange={onLevelChange}
                    onSearch={handleSearch}
                    keyword={
                        route.kind === 'search' ? route.keyword : undefined
                    }
                    extra={topBarExtra}
                />

                <div className="relative min-h-0 flex-1">
                    <main
                        ref={contentRef}
                        onScroll={handleScroll}
                        onWheel={cancelPending}
                        onPointerDown={cancelPending}
                        onTouchStart={cancelPending}
                        className="h-full overflow-y-auto"
                        data-testid="ne-shell-content"
                    >
                        {hasPage ? page : <PagePlaceholder />}
                    </main>
                    {overlays ? (
                        <div
                            className="pointer-events-none absolute inset-0 z-20 overflow-hidden [&>*]:pointer-events-auto"
                            data-testid="ne-shell-overlays"
                        >
                            {overlays}
                        </div>
                    ) : null}
                </div>

                {playerBar ? (
                    <div
                        className="h-(--ne-playerbar-height) shrink-0 border-t border-(--ne-border) bg-(--ne-content) shadow-(--ne-shadow-bar)"
                        data-testid="ne-shell-playerbar"
                    >
                        {playerBar}
                    </div>
                ) : null}
            </div>
        </div>
    );
}
