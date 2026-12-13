import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';

import { MobileAvatar } from '../MobileAvatar';
import {
    searchUserStatusLabelKey,
    type MobileSearchGroup,
    type MobileSearchResult,
    type MobileSearchUser,
    type MobileSearchWorld
} from './searchResultModel';

/** 行高（px）：虚拟滚动按类型取固定高度。 */
export const SEARCH_USER_ROW_HEIGHT = 76;
export const SEARCH_WORLD_ROW_HEIGHT = 88;
export const SEARCH_GROUP_ROW_HEIGHT = 76;

export function getSearchRowHeight(result: MobileSearchResult): number {
    switch (result.kind) {
        case 'world':
            return SEARCH_WORLD_ROW_HEIGHT;
        case 'group':
            return SEARCH_GROUP_ROW_HEIGHT;
        default:
            return SEARCH_USER_ROW_HEIGHT;
    }
}

function UserResult({ result }: { result: MobileSearchUser }) {
    const { t } = useTranslation('mobile');
    const statusLabel = t(searchUserStatusLabelKey(result.status));
    const description =
        result.statusDescription ||
        (result.username ? `@${result.username}` : statusLabel);

    return (
        <Link
            to={`/friend/${encodeURIComponent(result.id)}`}
            className="mobile-pressable flex h-full w-full items-center gap-3 px-4"
        >
            <MobileAvatar
                imageUrl={result.imageUrl}
                name={result.displayName}
                className="size-12 [&_img]:size-full"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-base font-medium">
                        {result.displayName}
                    </span>
                    {result.isFriend ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 text-[10px] leading-4">
                            {t('search.user.friend')}
                        </span>
                    ) : null}
                </span>
                <span className="text-muted-foreground truncate text-sm">
                    {description}
                </span>
                <span
                    className={cn(
                        'truncate text-xs',
                        result.status === 'offline' || !result.status
                            ? 'text-muted-foreground'
                            : 'text-foreground'
                    )}
                >
                    {statusLabel}
                </span>
            </span>
        </Link>
    );
}

function WorldResult({ result }: { result: MobileSearchWorld }) {
    const { t } = useTranslation('mobile');
    const meta = [
        result.authorName
            ? `${t('search.world.author')} ${result.authorName}`
            : '',
        result.capacity
            ? `${t('search.world.capacity')} ${result.capacity}`
            : '',
        `${t('search.world.occupants')} ${result.occupants}`,
        `${t('search.world.favorites')} ${result.favorites}`
    ].filter(Boolean);

    return (
        <div className="flex h-full w-full items-center gap-3 px-4">
            <MobileAvatar
                imageUrl={result.imageUrl}
                name={result.name}
                className="size-14 [&_img]:size-full"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base font-medium">
                    {result.name}
                </span>
                <span className="text-muted-foreground truncate text-sm">
                    {meta.join(' · ')}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                    {result.releaseStatus === 'private'
                        ? t('search.world.private')
                        : `${t('search.world.heat')} ${result.heat}`}
                </span>
            </span>
        </div>
    );
}

function GroupResult({ result }: { result: MobileSearchGroup }) {
    const { t } = useTranslation('mobile');
    const shortCode = result.shortCode
        ? result.discriminator
            ? `${result.shortCode}.${result.discriminator}`
            : result.shortCode
        : '';

    return (
        <div className="flex h-full w-full items-center gap-3 px-4">
            <MobileAvatar
                imageUrl={result.imageUrl}
                name={result.name}
                className="size-12 [&_img]:size-full"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base font-medium">
                    {result.name}
                </span>
                <span className="text-muted-foreground truncate text-sm">
                    {shortCode
                        ? `${t('search.group.short_code')} ${shortCode}`
                        : t('search.group.open')}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                    {`${t('search.group.members')} ${result.memberCount}`}
                    {result.membershipStatus === 'member'
                        ? ` · ${t('search.group.joined')}`
                        : ''}
                </span>
            </span>
        </div>
    );
}

/**
 * 搜索结果行。
 *
 * 用户行整块可点（跳好友资料页）；世界 / 群组这一波只做「结果卡片 + 关键信息」，
 * 详情页后续波次再接，所以它们是纯展示卡片。
 */
export function SearchResultRow({ result }: { result: MobileSearchResult }) {
    switch (result.kind) {
        case 'user':
            return <UserResult result={result} />;
        case 'world':
            return <WorldResult result={result} />;
        case 'group':
            return <GroupResult result={result} />;
        default:
            return null;
    }
}
