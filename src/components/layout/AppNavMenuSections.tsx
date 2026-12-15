import {
    PanelLeftIcon,
    SettingsIcon,
    PlusIcon,
    CircleHelpIcon
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShortcutKey } from '@/components/keyboard/ShortcutHintPanel';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import {
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuBadge,
    SidebarMenuButton,
    SidebarMenuItem
} from '@/ui/shadcn/sidebar';

import { navMenuLucideClassName } from './app-nav-menu/AppNavMenuIcons';
import type { NavMenuActionHandlers } from './app-nav-menu/types';
import {
    isEntryActive,
    NavItemContextMenu,
    NavMenuEntryItem,
    NavMenuFolderItem
} from './AppNavMenuParts';
import type { NavMenuItem } from './navMenuModel';
import { getUnsupportedNavKeyLabel } from './navUnsupportedKeys';

/** 翻译函数的最小形状（i18next 的 t 满足；缺键时原样返回键名）。 */
type TranslateKey = (
    key: string,
    options?: { defaultValue?: string }
) => unknown;

function AppNavCreateDashboardHeader({
    visible,
    disabled,
    onCreateDashboard
}: {
    visible: boolean;
    disabled: boolean;
    onCreateDashboard: () => void | Promise<void>;
}) {
    const { t } = useTranslation();

    if (!visible) {
        return null;
    }

    return (
        <SidebarHeader className="px-2 py-2">
            <SidebarMenu>
                <SidebarMenuItem>
                    <SidebarMenuButton
                        type="button"
                        tooltip={t('dashboard.new_dashboard')}
                        disabled={disabled}
                        className={cn(
                            'text-sidebar-foreground/65 border border-dashed',
                            navMenuLucideClassName
                        )}
                        onClick={() => {
                            onCreateDashboard();
                        }}
                    >
                        <PlusIcon />
                        <span>{t('dashboard.new_dashboard')}</span>
                    </SidebarMenuButton>
                </SidebarMenuItem>
            </SidebarMenu>
        </SidebarHeader>
    );
}

/**
 * 待支持条目的可读名：优先走语言包（主会话补键），缺键时用静态映射的兜底名，
 * 映射里没有的 key 原样显示（保证以后新增的未知 key 也看得到）。
 */
function unsupportedKeyLabel(key: string, t: TranslateKey): string {
    const entry = getUnsupportedNavKeyLabel(key);
    if (!entry) {
        return key;
    }
    const translated = t(entry.i18nKey, { defaultValue: entry.fallback });
    // i18next 缺键时原样返回键名（测试里的 t 也是）：这种情况下用兜底名。
    return typeof translated === 'string' && translated !== entry.i18nKey
        ? translated
        : entry.fallback;
}

// 旧版布局迁移过来时，未移植功能的条目 key 会被丢弃。这里给一条可点击的提示：
// 点开列出各项的可读名称，并提供「清理失效条目」（把净化后的布局写回配置，
// 清理后这条提示消失）。悬停 title 同样列出可读名称。
function AppNavUnsupportedNotice({
    unsupportedKeys,
    onCleanUnsupportedKeys
}: {
    unsupportedKeys: string[];
    onCleanUnsupportedKeys: () => void | Promise<void>;
}) {
    const { t } = useTranslation();
    const [dialogOpen, setDialogOpen] = useState(false);
    const [cleaning, setCleaning] = useState(false);

    if (!unsupportedKeys.length) {
        return null;
    }

    const labels = unsupportedKeys.map((key) => unsupportedKeyLabel(key, t));

    async function handleClean() {
        setCleaning(true);
        try {
            await onCleanUnsupportedKeys();
            setDialogOpen(false);
        } catch {
            // 保存失败：对话框保持打开（调用方已经提示错误）。
        } finally {
            setCleaning(false);
        }
    }

    return (
        <SidebarMenuItem>
            <SidebarMenuButton
                type="button"
                title={labels.join('\n')}
                className={cn(
                    'text-sidebar-foreground/65 [&_.lucide]:opacity-70'
                )}
                onClick={() => setDialogOpen(true)}
            >
                <CircleHelpIcon />
                <span>
                    {t('nav.unsupported_items', {
                        count: unsupportedKeys.length
                    })}
                </span>
            </SidebarMenuButton>
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>
                            {t('nav.unsupported_dialog.title')}
                        </DialogTitle>
                        <DialogDescription>
                            {t('nav.unsupported_dialog.description')}
                        </DialogDescription>
                    </DialogHeader>
                    <ul className="flex max-h-[40vh] flex-col gap-1 overflow-auto py-1">
                        {unsupportedKeys.map((key, index) => (
                            <li
                                key={key}
                                className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm"
                            >
                                <span className="min-w-0 flex-1 truncate">
                                    {labels[index]}
                                </span>
                                <span className="text-muted-foreground shrink-0 text-xs">
                                    {key}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setDialogOpen(false)}
                        >
                            {t('common.actions.cancel')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            disabled={cleaning}
                            onClick={() => {
                                void handleClean();
                            }}
                        >
                            {t('nav.unsupported_dialog.clean')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </SidebarMenuItem>
    );
}

function AppNavMenuContent({
    menuItems,
    unsupportedKeys,
    onCleanUnsupportedKeys,
    isCollapsed,
    shortcutHintsVisible,
    shortcutPositionByIndex,
    activeIndex,
    pathname,
    notifiedKeys,
    hasNotifications,
    onSelect,
    onMarkAllRead,
    onCreateDashboard,
    onEditDashboard,
    onDeleteDashboard,
    onUnpinTool,
    onOpenCustomNav
}: NavMenuActionHandlers & {
    menuItems: NavMenuItem[];
    unsupportedKeys: string[];
    /** 「清理失效条目」：把净化后的布局写回配置（navMenuModel 的 sanitize 路径）。 */
    onCleanUnsupportedKeys: () => void | Promise<void>;
    isCollapsed: boolean;
    shortcutHintsVisible: boolean;
    shortcutPositionByIndex: ReadonlyMap<string, number>;
    activeIndex: string;
    pathname: string;
    notifiedKeys: ReadonlySet<string>;
    hasNotifications: boolean;
    onCreateDashboard: () => void | Promise<void>;
}) {
    // 折叠态文件夹下拉：同一时刻只开一个（老版 collapsedDropdownOpenId 的同款语义），
    // 点条目即关；导航一展开就把 id 归零（老版 watch 同款），下次折叠不会自己弹开。
    const [collapsedDropdownOpenId, setCollapsedDropdownOpenId] = useState<
        string | null
    >(null);

    useEffect(() => {
        if (!isCollapsed) {
            setCollapsedDropdownOpenId(null);
        }
    }, [isCollapsed]);

    return (
        <NavItemContextMenu
            hasNotifications={hasNotifications}
            showCreateDashboard
            onMarkAllRead={onMarkAllRead}
            onCreateDashboard={onCreateDashboard}
            onEditDashboard={onEditDashboard}
            onDeleteDashboard={onDeleteDashboard}
            onUnpinTool={onUnpinTool}
            onOpenCustomNav={onOpenCustomNav}
        >
            <SidebarContent className="text-sidebar-foreground/65 pt-2">
                <SidebarGroup>
                    <SidebarGroupContent>
                        <SidebarMenu>
                            {menuItems.map((item) => {
                                if (!item.children?.length) {
                                    return (
                                        <NavMenuEntryItem
                                            key={item.index}
                                            item={item}
                                            shortcutHintsVisible={
                                                shortcutHintsVisible
                                            }
                                            shortcutPositionByIndex={
                                                shortcutPositionByIndex
                                            }
                                            isActive={
                                                item.index === activeIndex
                                            }
                                            notifiedKeys={notifiedKeys}
                                            hasNotifications={hasNotifications}
                                            onSelect={onSelect}
                                            onMarkAllRead={onMarkAllRead}
                                            onEditDashboard={onEditDashboard}
                                            onDeleteDashboard={
                                                onDeleteDashboard
                                            }
                                            onUnpinTool={onUnpinTool}
                                            onOpenCustomNav={onOpenCustomNav}
                                        />
                                    );
                                }
                                const folderOwnsRoute = item.children.some(
                                    (entry) =>
                                        entry.index === activeIndex ||
                                        isEntryActive(entry, pathname)
                                );
                                return (
                                    <NavMenuFolderItem
                                        key={item.index}
                                        item={item}
                                        isCollapsed={isCollapsed}
                                        collapsedDropdownOpenId={
                                            collapsedDropdownOpenId
                                        }
                                        onCollapsedDropdownOpenChange={
                                            setCollapsedDropdownOpenId
                                        }
                                        shortcutHintsVisible={
                                            shortcutHintsVisible
                                        }
                                        shortcutPositionByIndex={
                                            shortcutPositionByIndex
                                        }
                                        activeIndex={
                                            folderOwnsRoute ? activeIndex : ''
                                        }
                                        pathname={
                                            folderOwnsRoute ? pathname : ''
                                        }
                                        notifiedKeys={notifiedKeys}
                                        hasNotifications={hasNotifications}
                                        onSelect={onSelect}
                                        onMarkAllRead={onMarkAllRead}
                                        onEditDashboard={onEditDashboard}
                                        onDeleteDashboard={onDeleteDashboard}
                                        onUnpinTool={onUnpinTool}
                                        onOpenCustomNav={onOpenCustomNav}
                                    />
                                );
                            })}
                            <AppNavUnsupportedNotice
                                unsupportedKeys={unsupportedKeys}
                                onCleanUnsupportedKeys={onCleanUnsupportedKeys}
                            />
                        </SidebarMenu>
                    </SidebarGroupContent>
                </SidebarGroup>
            </SidebarContent>
        </NavItemContextMenu>
    );
}

/**
 * 折叠入口的文案：老版 VRCX 的 `nav_tooltip.collapse_menu` / `expand_menu`
 * （展开时按钮是「折叠菜单」，折叠成图标条后 tooltip 是「展开菜单」）。
 * 折叠入口只有这一种形态 —— 悬停展开 / 固定（navPeekOnHover）那条路径已去掉。
 */
function navToggleLabelKey(sidebarOpen: boolean) {
    return sidebarOpen
        ? 'nav_tooltip.collapse_menu'
        : 'nav_tooltip.expand_menu';
}

function AppNavFooter({
    sidebarOpen,
    settingsActive,
    shortcutHintsVisible,
    onNavigateSettings,
    onToggleSidebar
}: {
    sidebarOpen: boolean;
    settingsActive: boolean;
    shortcutHintsVisible: boolean;
    onNavigateSettings: () => void;
    onToggleSidebar: () => void;
}) {
    const { t } = useTranslation();
    const toggleLabel = t(navToggleLabelKey(sidebarOpen));

    return (
        <SidebarFooter className="text-sidebar-foreground/65 px-2 py-3">
            <SidebarMenu>
                <SidebarMenuItem>
                    <SidebarMenuButton
                        type="button"
                        isActive={settingsActive}
                        tooltip={t('nav_tooltip.settings')}
                        className={cn(
                            navMenuLucideClassName,
                            shortcutHintsVisible && 'pr-8'
                        )}
                        onClick={onNavigateSettings}
                    >
                        <span className="relative inline-flex size-4 items-center justify-center">
                            <SettingsIcon />
                        </span>
                        <span>{t('nav_tooltip.settings')}</span>
                    </SidebarMenuButton>
                    {shortcutHintsVisible ? (
                        <SidebarMenuBadge className="p-0">
                            <ShortcutKey keys="," />
                        </SidebarMenuBadge>
                    ) : null}
                </SidebarMenuItem>

                <SidebarMenuItem>
                    <SidebarMenuButton
                        type="button"
                        tooltip={toggleLabel}
                        className={cn(
                            navMenuLucideClassName,
                            shortcutHintsVisible && 'pr-8'
                        )}
                        onClick={() => {
                            onToggleSidebar();
                        }}
                    >
                        <PanelLeftIcon />
                        <span>{toggleLabel}</span>
                    </SidebarMenuButton>
                    {shortcutHintsVisible ? (
                        <SidebarMenuBadge className="p-0">
                            <ShortcutKey keys="B" />
                        </SidebarMenuBadge>
                    ) : null}
                </SidebarMenuItem>
            </SidebarMenu>
        </SidebarFooter>
    );
}

export {
    AppNavCreateDashboardHeader,
    AppNavFooter,
    AppNavMenuContent,
    AppNavUnsupportedNotice,
    navToggleLabelKey
};
