import {
    closestCenter,
    DndContext,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    type DragEndEvent
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { PlusIcon, RefreshCwIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccounts } from '@/components/accounts/useAccounts';
import {
    useMultiAccountEnabled,
    useMultiAccountUi
} from '@/components/accounts/useMultiAccountMode';
import { SettingsCard } from '@/components/layout/SettingsCard';
import { cn } from '@/lib/utils';
import {
    persistAccountOrder,
    reloadAccountRegistry
} from '@/services/accountRegistryService';
import { writeMultiAccountEnabled } from '@/services/multiAccountSettingsService';
import { toast } from '@/services/toastService';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

import { Field } from '../SettingsField';
import { SortableAccountRow } from './accounts/SortableAccountRow';

function accountLabel(account: AccountRecord) {
    return account.displayName || account.username || account.userId;
}

/**
 * 按给定顺序重排账号记录；顺序里未知 / 重复的 id 丢弃，缺失的账号按原顺序补在末尾。
 * `order` 为 null（没有进行中的排序写回）时直接返回注册表顺序。
 */
function applyOrder(
    accounts: readonly AccountRecord[],
    order: readonly string[] | null
): AccountRecord[] {
    if (!order) {
        return [...accounts];
    }
    const byId = new Map(accounts.map((account) => [account.userId, account]));
    const ordered: AccountRecord[] = [];
    for (const userId of order) {
        const account = byId.get(userId);
        if (account) {
            ordered.push(account);
            byId.delete(userId);
        }
    }
    for (const account of accounts) {
        if (byId.has(account.userId)) {
            ordered.push(account);
        }
    }
    return ordered;
}

function isSameOrder(left: readonly string[], right: readonly string[]) {
    return (
        left.length === right.length &&
        left.every((userId, index) => userId === right[index])
    );
}

/**
 * 设置页「账号」卡：列出已保存账号与各自的本地数据量摘要，
 * 每行提供「聚焦 / 恢复合流」动作与「实时连接」开关（活跃账号行不显示），
 * 底部是温备同步总开关。
 *
 * 数据源：`app__account_overview_list`（经 accountRegistryService 映射）。
 * 「添加账号」与标题栏 [+] 共用同一个 shell 级对话框。
 * 顶部「多账号模式」总开关关闭时，账号列表降级为单账号样式：
 * 不显示聚焦动作与「在线」开关，头像退回无色环。
 *
 * 多账号 UI 可见时账号行可拖拽排序（指针 + 键盘）：松手后把新顺序写回配置
 * `accountOrder`（`persistAccountOrder`），注册表 `order` 乐观更新，右栏头像簇 /
 * 聚合面板成员行 / Feed 来源列等消费方立刻跟随；写回失败回滚到原顺序并弹提示。
 */
export function SettingsAccountsCard() {
    const { t } = useTranslation();
    const { accounts, identitiesById, focusedUserId } = useAccounts();
    const toggleFocus = useAccountScopeStore((state) => state.toggleFocus);
    const restoreMergedView = useAccountScopeStore(
        (state) => state.restoreMergedView
    );
    // 「多账号模式」总开关（store 镜像；挂载时幂等水合一次）。
    const multiAccountEnabled = useMultiAccountEnabled();
    // 多账号 UI 可见 = 总开关开 + 账号数 ≥ 2；否则账号列表降级为单账号样式。
    const multiAccountUi = useMultiAccountUi();
    const [multiAccountSaving, setMultiAccountSaving] = useState(false);
    // 刚添加成功的账号播放一次 120ms 淡入（设计稿 §7）。
    const recentlyAddedUserId = useAccountAddDialogStore(
        (state) => state.recentlyAddedUserId
    );
    const [refreshing, setRefreshing] = useState(false);
    // 每账号在线开关的重读令牌：手动刷新账号列表时各行重新读一次 Rust 侧配置。
    const [realtimeReloadToken, setRealtimeReloadToken] = useState(0);
    // 排序写回期间的乐观顺序：写回链排空（成功 → 注册表已是新顺序；失败 → 注册表已回滚）后清空。
    const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
    // 键盘移动后把焦点还给被移动账号的手柄（token 每次 +1，重复移动同一行也生效）。
    const [focusRequest, setFocusRequest] = useState<{
        userId: string;
        token: number;
    } | null>(null);
    // 连续排序的写回串行化：连按方向键 / 连拖时后一次写回排在前一次之后，
    // 避免两次 IPC 交错把旧顺序写回去。
    const writeChainRef = useRef<Promise<void>>(Promise.resolve());
    const pendingWritesRef = useRef(0);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates
        })
    );

    const orderedAccounts = useMemo(
        () => applyOrder(accounts, pendingOrder),
        [accounts, pendingOrder]
    );
    const itemIds = useMemo(
        () => orderedAccounts.map((account) => account.userId),
        [orderedAccounts]
    );
    const namesById = useMemo(
        () =>
            new Map(
                orderedAccounts.map((account) => [
                    account.userId,
                    accountLabel(account)
                ])
            ),
        [orderedAccounts]
    );
    // 单账号 / 总开关关闭时顺序对全应用没有意义：不渲染手柄，保持既有样式。
    const reorderable = multiAccountUi && orderedAccounts.length > 1;

    const refresh = () => {
        setRefreshing(true);
        // 账号列表刷新时，各行的在线开关也重新读一次配置。
        setRealtimeReloadToken((token) => token + 1);
        void reloadAccountRegistry().finally(() => {
            setRefreshing(false);
        });
    };

    const changeMultiAccount = (enabled: boolean) => {
        const previous = multiAccountEnabled;
        // 乐观更新 store（全应用立即跟随），失败时回滚。
        useMultiAccountStore.getState().setEnabled(enabled);
        // 关掉总开关立刻退出聚焦：聚焦态属于多账号 UI。
        if (!enabled) {
            restoreMergedView();
        }
        setMultiAccountSaving(true);
        writeMultiAccountEnabled(enabled)
            .then((saved) => {
                useMultiAccountStore.getState().setEnabled(saved);
                if (!saved) {
                    restoreMergedView();
                }
            })
            .catch((error: unknown) => {
                console.warn(
                    'Failed to update the multi-account setting:',
                    error
                );
                useMultiAccountStore.getState().setEnabled(previous);
            })
            .finally(() => {
                setMultiAccountSaving(false);
            });
    };

    /** 把新顺序写回配置 `accountOrder`；失败回滚到原顺序并给出可读提示。 */
    const commitOrder = (nextOrder: string[]) => {
        if (isSameOrder(nextOrder, itemIds)) {
            return;
        }
        // 列表先按新顺序渲染；注册表镜像由 persistAccountOrder 乐观更新，
        // 全局消费方（右栏头像簇 / 聚合面板 / Feed 来源列）立刻跟随。
        setPendingOrder(nextOrder);
        pendingWritesRef.current += 1;
        writeChainRef.current = writeChainRef.current.then(async () => {
            try {
                await persistAccountOrder(nextOrder);
            } catch (error: unknown) {
                // 注册表已由 persistAccountOrder 回滚；这里只负责把提示给到用户。
                console.warn('Failed to persist the account order:', error);
                toast.add({
                    type: 'error',
                    title: t('accounts.settings.reorder_failed')
                });
            } finally {
                pendingWritesRef.current -= 1;
                if (pendingWritesRef.current === 0) {
                    setPendingOrder(null);
                }
            }
        });
    };

    const handleDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) {
            return;
        }
        const from = itemIds.indexOf(String(active.id));
        const to = itemIds.indexOf(String(over.id));
        if (from < 0 || to < 0) {
            return;
        }
        commitOrder(arrayMove(itemIds, from, to));
    };

    /** 键盘 ↑ / ↓：把某个账号上移 / 下移一行（越界时静默不动）。 */
    const moveAccount = (userId: string, delta: number) => {
        const from = itemIds.indexOf(userId);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= itemIds.length) {
            return;
        }
        commitOrder(arrayMove(itemIds, from, to));
        setFocusRequest((current) => ({
            userId,
            token: (current?.token ?? 0) + 1
        }));
    };

    const announcementName = (id: string | number) =>
        namesById.get(String(id)) ?? String(id);
    const announcementPosition = (id: string | number | null | undefined) =>
        id === null || id === undefined ? 0 : itemIds.indexOf(String(id)) + 1;

    return (
        <SettingsCard
            cardId="social.accounts"
            title={t('accounts.settings.header')}
            description={t('accounts.settings.description')}
            action={
                <div className="flex items-center gap-1">
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-settings-account-add=""
                        onClick={() => {
                            useAccountAddDialogStore.getState().setOpen(true);
                        }}
                    >
                        <PlusIcon data-icon="inline-start" />
                        {t('accounts.add_account')}
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('accounts.settings.refresh')}
                        disabled={refreshing}
                        onClick={refresh}
                    >
                        <RefreshCwIcon
                            data-icon="icon"
                            className={cn(refreshing && 'animate-spin')}
                        />
                    </Button>
                </div>
            }
        >
            {/* 顶部：「多账号模式」总开关（关闭后全应用退回单账号样式） */}
            <Field
                settingId="social.accounts.multi-account"
                label={t('accounts.settings.master_toggle_label')}
                description={
                    multiAccountEnabled
                        ? t('accounts.settings.master_toggle_description')
                        : t('accounts.settings.master_toggle_disabled_hint')
                }
                controlId="settings-multi-account"
            >
                <Switch
                    id="settings-multi-account"
                    data-settings-multi-account=""
                    checked={multiAccountEnabled}
                    disabled={multiAccountSaving}
                    onCheckedChange={changeMultiAccount}
                />
            </Field>
            {orderedAccounts.length === 0 ? (
                <div className="text-muted-foreground rounded-md border border-dashed px-3 py-2 text-sm">
                    {t('accounts.settings.empty')}
                </div>
            ) : (
                <DndContext
                    accessibility={{
                        container:
                            typeof document === 'undefined'
                                ? undefined
                                : document.body,
                        announcements: {
                            onDragStart: ({ active }) =>
                                t('accounts.settings.reorder_picked_up', {
                                    name: announcementName(active.id)
                                }),
                            onDragOver: ({ active, over }) =>
                                over
                                    ? t('accounts.settings.reorder_moved', {
                                          name: announcementName(active.id),
                                          position: announcementPosition(
                                              over.id
                                          )
                                      })
                                    : undefined,
                            onDragMove: ({ active, over }) =>
                                over
                                    ? t('accounts.settings.reorder_moved', {
                                          name: announcementName(active.id),
                                          position: announcementPosition(
                                              over.id
                                          )
                                      })
                                    : undefined,
                            onDragEnd: ({ active, over }) =>
                                over
                                    ? t('accounts.settings.reorder_dropped', {
                                          name: announcementName(active.id),
                                          position: announcementPosition(
                                              over.id
                                          )
                                      })
                                    : undefined,
                            onDragCancel: ({ active }) =>
                                t('accounts.settings.reorder_canceled', {
                                    name: announcementName(active.id)
                                })
                        },
                        screenReaderInstructions: {
                            draggable: t(
                                'accounts.settings.reorder_instructions'
                            )
                        }
                    }}
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    modifiers={[restrictToVerticalAxis]}
                    onDragEnd={handleDragEnd}
                >
                    <SortableContext
                        items={itemIds}
                        strategy={verticalListSortingStrategy}
                    >
                        <div className="flex flex-col">
                            {orderedAccounts.map((account) => (
                                <SortableAccountRow
                                    key={account.userId}
                                    account={account}
                                    identity={
                                        identitiesById[account.userId] ?? null
                                    }
                                    name={accountLabel(account)}
                                    multiAccountUi={multiAccountUi}
                                    reorderable={reorderable}
                                    isFocused={
                                        multiAccountUi &&
                                        focusedUserId === account.userId
                                    }
                                    recentlyAdded={
                                        recentlyAddedUserId === account.userId
                                    }
                                    realtimeReloadToken={realtimeReloadToken}
                                    focusRequest={focusRequest}
                                    onMove={moveAccount}
                                    onFocusAccount={toggleFocus}
                                    onRestoreMergedView={restoreMergedView}
                                />
                            ))}
                        </div>
                    </SortableContext>
                </DndContext>
            )}
        </SettingsCard>
    );
}
