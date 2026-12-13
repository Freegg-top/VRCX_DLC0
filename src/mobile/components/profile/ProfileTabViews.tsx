import { ImageIcon, ServerOffIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { SettingsFailure } from '../settings/SettingsPrimitives';
import {
    formatProfileTabCount,
    PROFILE_TAB_LABEL_KEYS,
    type ProfileTabId
} from './profileTabs';
import type { ProfileTabState } from './useProfileTabData';

/**
 * 资料页页签的共用视图。
 *
 * - `ProfileTabBar`：横向滚动的触屏页签条（每个页签 ≥ 44px 高）；
 * - `ProfileTabBody`：页签自己的加载 / 失败 / 空态（失败永远内联，不上抛）；
 * - `ProfileEntityRow` / `ProfileListCard` / `ProfileThumbnail`：各页签共用的行原语。
 */

/** 页签条。 */
export function ProfileTabBar({
    tabs,
    activeTab,
    counts,
    onChange
}: {
    tabs: readonly ProfileTabId[];
    activeTab: ProfileTabId;
    counts: Parameters<typeof formatProfileTabCount>[1];
    onChange: (tab: ProfileTabId) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div
            role="tablist"
            aria-label={t('friends.tabs_label')}
            className="border-border bg-background sticky top-0 z-10 flex shrink-0 [scrollbar-width:none] gap-1 overflow-x-auto border-b px-2 [&::-webkit-scrollbar]:hidden"
        >
            {tabs.map((tab) => {
                const selected = tab === activeTab;
                const count = formatProfileTabCount(tab, counts);
                return (
                    <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onChange(tab)}
                        className={cn(
                            'flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap',
                            selected
                                ? 'border-primary text-foreground font-medium'
                                : 'text-muted-foreground border-transparent'
                        )}
                    >
                        <span>{t(PROFILE_TAB_LABEL_KEYS[tab])}</span>
                        {count ? (
                            <span className="text-muted-foreground text-xs tabular-nums">
                                {count}
                            </span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}

/**
 * 页签内容容器：按页签自己的状态渲染加载 / 失败 / 空态 / 内容。
 *
 * `children` 只在数据就绪时调用，参数是页签数据。
 */
export function ProfileTabBody<T>({
    state,
    onRetry,
    isEmpty,
    emptyKey,
    children
}: {
    state: ProfileTabState<T>;
    onRetry: () => void;
    isEmpty: (data: T) => boolean;
    emptyKey: string;
    children: (data: T) => ReactNode;
}) {
    const { t } = useTranslation('mobile');

    if (state.status === 'error') {
        if (state.errorKind === 'host-unavailable') {
            return (
                <div className="text-muted-foreground flex flex-col items-center gap-2 px-6 py-10 text-center">
                    <ServerOffIcon className="size-6" />
                    <p className="text-foreground text-sm font-medium">
                        {t('friends.tab_host_unavailable')}
                    </p>
                    <p className="max-w-sm text-xs leading-relaxed">
                        {t('friends.tab_host_unavailable_hint')}
                    </p>
                </div>
            );
        }
        return (
            <div className="flex flex-col gap-2 px-4 py-6">
                <SettingsFailure
                    message={t('friends.tab_load_failed')}
                    detail={state.error}
                />
                <button
                    type="button"
                    onClick={onRetry}
                    className="border-border min-h-11 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('common.retry')}
                </button>
            </div>
        );
    }

    if (state.status !== 'ready' || state.data === null) {
        return (
            <div className="text-muted-foreground flex items-center justify-center gap-2 px-6 py-10">
                <Spinner className="size-4" />
                <p className="text-sm">{t('common.loading')}</p>
            </div>
        );
    }

    if (isEmpty(state.data)) {
        return (
            <div className="text-muted-foreground flex items-center justify-center px-6 py-10 text-center">
                <p className="text-sm">{t(emptyKey)}</p>
            </div>
        );
    }

    return <>{children(state.data)}</>;
}

/** 页签内的分组卡片（与设置 / 资料卡同一套圆角卡片）。 */
export function ProfileListCard({ children }: { children: ReactNode }) {
    return (
        <div className="border-border bg-card overflow-hidden rounded-xl border">
            {children}
        </div>
    );
}

export function ProfileSectionTitle({ children }: { children: ReactNode }) {
    return (
        <h3 className="text-muted-foreground px-1 text-xs font-medium">
            {children}
        </h3>
    );
}

/** 方形缩略图（世界封面 / 模型封面）；没有图就显示占位图标。 */
export function ProfileThumbnail({
    imageUrl,
    name,
    className
}: {
    imageUrl: string;
    name: string;
    className?: string;
}) {
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const src = convertFileUrlToImageUrl(imageUrl, 128, endpoint || null);

    return (
        <span
            className={cn(
                'bg-muted border-border flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border',
                className
            )}
        >
            {src ? (
                <img
                    src={src}
                    alt=""
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                />
            ) : (
                <ImageIcon
                    aria-label={name}
                    className="text-muted-foreground size-5"
                />
            )}
        </span>
    );
}

/**
 * 实体行：缩略图 + 主标题 + 副标题 + 右侧信息。
 *
 * `to` 给定时整行是链接（≥ 44px 触控目标），否则是纯展示行。
 */
export function ProfileEntityRow({
    imageUrl,
    title,
    subtitle,
    meta,
    to
}: {
    imageUrl: string;
    title: string;
    subtitle?: string;
    meta?: string;
    to?: string;
}) {
    const body = (
        <>
            <ProfileThumbnail imageUrl={imageUrl} name={title} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{title}</span>
                {subtitle ? (
                    <span className="text-muted-foreground truncate text-xs">
                        {subtitle}
                    </span>
                ) : null}
            </span>
            {meta ? (
                <span className="text-muted-foreground max-w-[38%] shrink-0 truncate text-right text-xs tabular-nums">
                    {meta}
                </span>
            ) : null}
        </>
    );

    const className =
        'border-border flex min-h-14 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0';

    if (to) {
        return (
            <Link to={to} className={cn('mobile-pressable', className)}>
                {body}
            </Link>
        );
    }
    return <div className={className}>{body}</div>;
}
