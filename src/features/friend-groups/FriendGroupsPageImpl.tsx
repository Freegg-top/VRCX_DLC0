import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { Button } from '@/ui/shadcn/button';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';

import { FriendGroupRow } from './components/FriendGroupRow';
import { FriendGroupsToolbar } from './components/FriendGroupsToolbar';
import { useFriendGroupsPageState } from './useFriendGroupsPageState';

export function FriendGroupsPage() {
    const { t } = useTranslation();
    const state = useFriendGroupsPageState();
    const { actions } = state;

    // 标题里的账号名必须跟着数据范围走：聚合态挂的是全部账号的快照，
    // 聚焦态挂聚焦账号名，单账号（多账号 UI 不可见）保持今天的行为。
    const scopeAccountLabel =
        state.ownerScopeKind === 'aggregate'
            ? t('accounts.aggregate.all_accounts')
            : state.ownerScopeKind === 'focused'
              ? state.focusedAccountDisplayName
              : state.currentUserDisplayName;

    return (
        <PageScaffold id="friend-groups">
            <PageHeader>
                <PageTitle className="flex flex-wrap items-baseline gap-x-2">
                    <span>{t('view.friend_groups.header')}</span>
                    {scopeAccountLabel ? (
                        <span className="text-muted-foreground text-xs font-normal">
                            {scopeAccountLabel}
                        </span>
                    ) : null}
                </PageTitle>
                <PageDescription>
                    {t('view.friend_groups.description')}
                </PageDescription>
            </PageHeader>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
                <FriendGroupsToolbar
                    fetch={state.fetch}
                    isFriendsLoaded={state.isFriendsLoaded}
                    loading={state.loading}
                    onLoad={() => void actions.load()}
                    onRefresh={() => void actions.refresh()}
                    onSearchChange={actions.setSearch}
                    onSortChange={actions.setSort}
                    search={state.search}
                    snapshotError={state.snapshotError}
                    sort={state.sort}
                />

                <section className="flex flex-col rounded-lg border p-4">
                    {state.visibleGroups.length === 0 ? (
                        <p className="text-muted-foreground py-6 text-center text-sm">
                            {state.loading
                                ? t('view.friend_groups.loading')
                                : t('view.friend_groups.empty')}
                        </p>
                    ) : (
                        <>
                            <div role="list" className="flex flex-col">
                                {state.visibleGroups.map((entry) => (
                                    <FriendGroupRow
                                        key={entry.id}
                                        entry={entry}
                                        expanded={state.expandedIds.has(
                                            entry.id
                                        )}
                                        memberCount={
                                            state.memberCounts.get(entry.id) ??
                                            0
                                        }
                                        memberPage={
                                            state.memberPages.get(entry.id) ?? 1
                                        }
                                        onOpenGroup={actions.openGroup}
                                        onOpenUser={actions.openUser}
                                        onSetMemberPage={actions.setMemberPage}
                                        onToggle={actions.toggleExpand}
                                    />
                                ))}
                            </div>
                            {state.totalCount > 0 ? (
                                <div className="mt-1 flex w-full flex-wrap items-center justify-end gap-2">
                                    <span className="text-muted-foreground text-xs">
                                        {t('table.pagination.rows_per_page')}
                                    </span>
                                    <Select<string>
                                        value={String(state.page.size)}
                                        onValueChange={(value) => {
                                            if (value) {
                                                actions.changePageSize(
                                                    Number(value)
                                                );
                                            }
                                        }}
                                    >
                                        <SelectTrigger
                                            size="sm"
                                            aria-label={t(
                                                'table.pagination.rows_per_page'
                                            )}
                                            title={t(
                                                'table.pagination.rows_per_page'
                                            )}
                                            className="w-auto"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="end">
                                            <SelectGroup>
                                                {state.page.sizes.map(
                                                    (size) => (
                                                        <SelectItem
                                                            key={size}
                                                            value={String(size)}
                                                        >
                                                            {size}
                                                        </SelectItem>
                                                    )
                                                )}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                    <span className="text-muted-foreground text-xs tabular-nums">
                                        {t('view.friend_groups.page_info', {
                                            page: state.page.num,
                                            total: state.page.total
                                        })}
                                    </span>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t(
                                            'table.pagination.previous'
                                        )}
                                        title={t('table.pagination.previous')}
                                        disabled={state.page.num <= 1}
                                        onClick={() =>
                                            actions.setPageNum(
                                                state.page.num - 1
                                            )
                                        }
                                    >
                                        <ChevronLeftIcon />
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t('table.pagination.next')}
                                        title={t('table.pagination.next')}
                                        disabled={
                                            state.page.num >= state.page.total
                                        }
                                        onClick={() =>
                                            actions.setPageNum(
                                                state.page.num + 1
                                            )
                                        }
                                    >
                                        <ChevronRightIcon />
                                    </Button>
                                </div>
                            ) : null}
                        </>
                    )}
                </section>
            </div>
        </PageScaffold>
    );
}
