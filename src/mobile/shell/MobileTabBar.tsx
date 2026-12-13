import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';

import { cn } from '@/lib/utils';

import { mobileTabs } from '../routes';

/**
 * 底部标签栏。
 *
 * - 5 个标签等分宽度，每个标签高度 ≥ 44px；
 * - 底部按 `env(safe-area-inset-bottom)` 留白（手势导航条 / 虚拟按键）；
 * - 选中态用主题色 + 加粗，不用桌面那套 hover / 侧栏折叠。
 */
export function MobileTabBar() {
    const { t } = useTranslation('mobile');

    return (
        <nav
            aria-label={t('tab.nav_label')}
            className="bg-background/95 supports-[backdrop-filter]:bg-background/80 border-border shrink-0 border-t backdrop-blur"
            style={{ paddingBottom: 'var(--mobile-safe-bottom)' }}
        >
            <ul
                className="grid grid-cols-5"
                style={{ height: 'var(--mobile-tabbar-height)' }}
            >
                {mobileTabs.map(({ id, path, labelKey, Icon }) => (
                    <li key={id} className="flex">
                        <NavLink
                            to={path}
                            className={({ isActive }) =>
                                cn(
                                    'flex min-h-11 w-full flex-col items-center justify-center gap-0.5',
                                    'text-muted-foreground transition-colors',
                                    isActive && 'text-foreground font-semibold'
                                )
                            }
                        >
                            {({ isActive }) => (
                                <>
                                    <span
                                        className={cn(
                                            'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
                                            isActive &&
                                                'bg-[var(--state-selected-surface)]'
                                        )}
                                    >
                                        <Icon className="size-5" />
                                    </span>
                                    <span className="max-w-full truncate px-1 text-[11px] leading-tight">
                                        {t(labelKey)}
                                    </span>
                                </>
                            )}
                        </NavLink>
                    </li>
                ))}
            </ul>
        </nav>
    );
}
