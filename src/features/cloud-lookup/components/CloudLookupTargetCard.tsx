// 单个查询目标卡片: 头像/名称/ID + 回溯按钮 + 移除, 组合四个数据区块
// (云端历史 / 全量查询 / 高频同行 / 实例名册)。移植自旧版 CloudLookupTargetCard.vue。

import { Cloud, User as UserIcon, X } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useKnownUserFact } from '@/lib/useKnownUser';
import { openUserDialog } from '@/services/dialogService';
import { userImage } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    Item,
    ItemActions,
    ItemContent,
    ItemDescription,
    ItemMedia,
    ItemTitle
} from '@/ui/shadcn/item';
import { Spinner } from '@/ui/shadcn/spinner';

import { CloudLookupCompanionsSection } from './CloudLookupCompanionsSection';
import { CloudLookupHistorySection } from './CloudLookupHistorySection';
import { CloudLookupLookupSection } from './CloudLookupLookupSection';
import { CloudLookupRosterSection } from './CloudLookupRosterSection';
import { useCloudLookupSearch } from './useCloudLookupSearch';

export function CloudLookupTargetCard({
    userId,
    available,
    onRemove
}: {
    userId: string;
    available: boolean;
    onRemove: (userId: string) => void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const knownUser = useKnownUserFact(userId);
    const [refreshToken, setRefreshToken] = useState(0);

    const displayName = useMemo(
        () =>
            (typeof knownUser?.displayName === 'string'
                ? knownUser.displayName.trim()
                : '') || userId,
        [knownUser, userId]
    );
    const imageUrl = userImage(knownUser, 96);

    const handleCompleted = useCallback(() => {
        setRefreshToken((token) => token + 1);
    }, []);

    const search = useCloudLookupSearch({
        userId,
        displayName,
        available,
        onCompleted: handleCompleted
    });

    async function confirmRemove() {
        const { ok } = await confirm({
            title: t('view.feed.cloud_lookup.remove_confirm_title'),
            description: t(
                'view.feed.cloud_lookup.remove_confirm_description',
                { name: displayName }
            ),
            confirmText: t('view.feed.cloud_lookup.remove_target', {
                name: displayName
            }),
            destructive: true
        });
        if (!ok) {
            return;
        }
        onRemove(userId);
        toast.add({
            type: 'success',
            title: t('view.feed.cloud_lookup.removed_toast', {
                name: displayName
            })
        });
    }

    return (
        <Item
            variant="outline"
            size="sm"
            className="min-w-0 flex-col items-stretch gap-0 overflow-hidden p-0"
            data-testid={`cloud-lookup-target-${userId}`}
        >
            <div
                className="flex min-w-0 flex-wrap items-start rounded-md px-3 py-3"
                data-testid={`cloud-lookup-target-header-${userId}`}
            >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                    <ItemMedia className="size-10 flex-none">
                        <button
                            type="button"
                            className="focus-visible:ring-ring size-10 rounded-full outline-none focus-visible:ring-2"
                            aria-label={t(
                                'view.feed.cloud_lookup.open_profile',
                                { name: displayName }
                            )}
                            data-testid={`cloud-lookup-target-avatar-${userId}`}
                            onClick={openProfile}
                        >
                            <Avatar className="size-full">
                                {imageUrl ? (
                                    <AvatarImage
                                        src={imageUrl}
                                        loading="lazy"
                                    />
                                ) : null}
                                <AvatarFallback>
                                    <UserIcon className="text-muted-foreground size-5" />
                                </AvatarFallback>
                            </Avatar>
                        </button>
                    </ItemMedia>
                    <ItemContent className="min-w-0 flex-1 gap-1">
                        <ItemTitle className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                className="min-w-0 truncate text-left font-medium hover:underline"
                                data-testid={`cloud-lookup-target-name-${userId}`}
                                onClick={openProfile}
                            >
                                {displayName}
                            </button>
                        </ItemTitle>
                        <ItemDescription className="font-mono text-xs! break-all">
                            {userId}
                        </ItemDescription>
                        {search.isRunning ? (
                            <p
                                className="text-muted-foreground flex min-h-6 flex-wrap items-center gap-2 text-xs"
                                role="status"
                                data-testid={`cloud-lookup-search-progress-${userId}`}
                            >
                                <Spinner className="size-3.5" />
                                {t('view.feed.cloud_lookup.search_pending')}
                                <button
                                    type="button"
                                    className="underline"
                                    onClick={search.cancelSearch}
                                >
                                    {t('view.feed.cloud_lookup.cancel')}
                                </button>
                            </p>
                        ) : null}
                    </ItemContent>
                </div>
                <ItemActions className="mt-2 flex w-full flex-none flex-wrap items-center justify-end gap-2 sm:mt-0 sm:w-auto sm:self-center sm:pl-2">
                    <Button
                        variant="outline"
                        size="sm"
                        className="min-h-6"
                        disabled={
                            !available ||
                            search.quotaLoading ||
                            search.isRunning
                        }
                        data-testid={`cloud-lookup-backfill-${userId}`}
                        onClick={() => void search.startSearch()}
                    >
                        {search.quotaLoading ? (
                            <Spinner className="size-4" />
                        ) : (
                            <Cloud className="size-4" />
                        )}
                        {t('view.feed.cloud_lookup.backfill')}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="size-8 px-0"
                        aria-label={t('view.feed.cloud_lookup.remove_target', {
                            name: displayName
                        })}
                        data-testid={`cloud-lookup-remove-${userId}`}
                        onClick={() => void confirmRemove()}
                    >
                        <X className="size-4" />
                    </Button>
                </ItemActions>
            </div>

            {search.searchErrorKind ? (
                <div
                    className="border-destructive/40 mx-3 mb-3 flex flex-col items-start gap-2 rounded-md border p-3"
                    role="alert"
                    data-testid={`cloud-lookup-search-error-${userId}`}
                >
                    <p className="text-sm">{search.searchErrorMessage}</p>
                    {search.canContinue ? (
                        <Button
                            variant="outline"
                            size="sm"
                            className="min-h-6"
                            data-testid={`cloud-lookup-continue-${userId}`}
                            onClick={search.continueSearch}
                        >
                            {t('view.feed.cloud_lookup.continue_query')}
                        </Button>
                    ) : null}
                </div>
            ) : null}

            {search.queryState === 'cancelled' ? (
                <p
                    className="text-muted-foreground mx-3 mb-3 text-xs"
                    role="status"
                    data-testid={`cloud-lookup-search-cancelled-${userId}`}
                >
                    {t('view.feed.cloud_lookup.search_cancelled')}
                </p>
            ) : null}

            <CloudLookupHistorySection
                userId={userId}
                available={available}
                refreshToken={refreshToken}
            />
            <CloudLookupLookupSection
                userId={userId}
                displayName={displayName}
                available={available}
                onCompleted={handleCompleted}
            />
            <CloudLookupCompanionsSection
                userId={userId}
                available={available}
            />
            <CloudLookupRosterSection available={available} />
        </Item>
    );

    function openProfile() {
        openUserDialog({
            userId,
            title: displayName,
            seedData: knownUser
                ? { ...knownUser, id: userId, displayName }
                : null
        });
    }
}
