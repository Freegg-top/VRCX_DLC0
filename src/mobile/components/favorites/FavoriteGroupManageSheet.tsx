import {
    ArrowDownIcon,
    ArrowUpIcon,
    CheckIcon,
    EyeIcon,
    PencilIcon,
    PlusIcon,
    Trash2Icon,
    XIcon
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { FavoriteGroupVisibility } from '../../bindings';
import { BottomSheet } from '../feed/BottomSheet';
import type { MobileFavoriteGroupView } from './favoritesModel';

/**
 * 分组管理面板（新建 / 重命名 / 删除 / 排序 / 清空 / 可见性）。
 *
 * 桌面这些动作散在分组栏的右键菜单 + 模态 prompt / confirm 里；手机端统一落到这块
 * 底部面板：
 * - 本地分组：新建（重名拒绝由控制器兜）、行内重命名、删除（页面二次确认）、上移 / 下移排序；
 * - 远端分组：重命名、可见性（公开 / 好友 / 私密）、清空（页面二次确认）；
 * - 模型「本地历史」：清空（页面二次确认）。
 *
 * 桌面用拖拽排序；手机端不做拖拽（与触控滚动打架），改成一行的上移 / 下移按钮。
 */
const VISIBILITY_ORDER: FavoriteGroupVisibility[] = [
    'public',
    'friends',
    'private'
];

function GroupRowShell({ children }: { children: ReactNode }) {
    return (
        <div className="border-border flex min-h-13 items-center gap-2 border-b px-2 py-2 last:border-b-0">
            {children}
        </div>
    );
}

export function FavoriteGroupManageSheet({
    open,
    remoteGroups,
    localGroups,
    historyGroups,
    busy = false,
    onClose,
    onCreateLocalGroup,
    onRenameLocalGroup,
    onDeleteLocalGroup,
    onMoveLocalGroup,
    onRenameRemoteGroup,
    onChangeRemoteVisibility,
    onClearRemoteGroup,
    onClearHistory
}: {
    open: boolean;
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
    historyGroups: readonly MobileFavoriteGroupView[];
    busy?: boolean;
    onClose: () => void;
    onCreateLocalGroup: (name: string) => void;
    onRenameLocalGroup: (group: MobileFavoriteGroupView, name: string) => void;
    onDeleteLocalGroup: (group: MobileFavoriteGroupView) => void;
    onMoveLocalGroup: (index: number, direction: -1 | 1) => void;
    onRenameRemoteGroup: (group: MobileFavoriteGroupView, name: string) => void;
    onChangeRemoteVisibility: (
        group: MobileFavoriteGroupView,
        visibility: FavoriteGroupVisibility
    ) => void;
    onClearRemoteGroup: (group: MobileFavoriteGroupView) => void;
    onClearHistory: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [newName, setNewName] = useState('');
    const [renamingKey, setRenamingKey] = useState('');
    const [renameDraft, setRenameDraft] = useState('');

    const startRename = (group: MobileFavoriteGroupView) => {
        setRenamingKey(`${group.source}:${group.key}`);
        setRenameDraft(group.label);
    };
    const cancelRename = () => {
        setRenamingKey('');
        setRenameDraft('');
    };
    const commitRename = (group: MobileFavoriteGroupView) => {
        const nextName = renameDraft.trim();
        cancelRename();
        if (!nextName || nextName === group.label) {
            return;
        }
        if (group.source === 'local') {
            onRenameLocalGroup(group, nextName);
        } else {
            onRenameRemoteGroup(group, nextName);
        }
    };

    return (
        <BottomSheet
            open={open}
            title={t('favorites.manage.title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                <section className="flex flex-col gap-2">
                    <h3 className="text-muted-foreground px-2 text-xs font-medium">
                        {t('favorites.manage.new_local_group')}
                    </h3>
                    <div className="flex items-center gap-2 px-2">
                        <input
                            type="text"
                            value={newName}
                            onChange={(event) => setNewName(event.target.value)}
                            placeholder={t(
                                'favorites.manage.new_group_placeholder'
                            )}
                            aria-label={t('favorites.manage.new_local_group')}
                            className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 min-w-0 flex-1 rounded-xl border px-3.5 text-base outline-none focus-visible:ring-3"
                        />
                        <button
                            type="button"
                            disabled={busy || !newName.trim()}
                            onClick={() => {
                                const name = newName.trim();
                                if (!name) {
                                    return;
                                }
                                setNewName('');
                                onCreateLocalGroup(name);
                            }}
                            className="bg-primary text-primary-foreground flex min-h-12 shrink-0 items-center gap-1 rounded-xl px-4 text-sm disabled:opacity-50"
                        >
                            <PlusIcon className="size-4" />
                            {t('favorites.manage.create')}
                        </button>
                    </div>
                </section>

                <section className="flex flex-col">
                    <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
                        {t('favorites.group.local_section')}
                    </h3>
                    <div className="border-border bg-card overflow-hidden rounded-xl border">
                        {localGroups.length ? (
                            localGroups.map((group, index) => {
                                const rowKey = `local:${group.key}`;
                                const renaming = renamingKey === rowKey;
                                return (
                                    <GroupRowShell key={rowKey}>
                                        {renaming ? (
                                            <>
                                                <input
                                                    type="text"
                                                    value={renameDraft}
                                                    onChange={(event) =>
                                                        setRenameDraft(
                                                            event.target.value
                                                        )
                                                    }
                                                    aria-label={t(
                                                        'favorites.manage.rename'
                                                    )}
                                                    className="border-input bg-background h-11 min-w-0 flex-1 rounded-lg border px-3 text-base outline-none"
                                                />
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.save'
                                                    )}
                                                    onClick={() =>
                                                        commitRename(group)
                                                    }
                                                    className="text-primary flex size-11 shrink-0 items-center justify-center rounded-full"
                                                >
                                                    <CheckIcon className="size-5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'common.cancel'
                                                    )}
                                                    onClick={cancelRename}
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full"
                                                >
                                                    <XIcon className="size-5" />
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <span className="flex min-w-0 flex-1 flex-col">
                                                    <span className="truncate text-sm">
                                                        {group.label}
                                                    </span>
                                                    <span className="text-muted-foreground text-xs tabular-nums">
                                                        {t(
                                                            'favorites.manage.group_count',
                                                            {
                                                                count: Number(
                                                                    group.count ??
                                                                        0
                                                                )
                                                            }
                                                        )}
                                                    </span>
                                                </span>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.move_up'
                                                    )}
                                                    disabled={
                                                        busy || index === 0
                                                    }
                                                    onClick={() =>
                                                        onMoveLocalGroup(
                                                            index,
                                                            -1
                                                        )
                                                    }
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-30"
                                                >
                                                    <ArrowUpIcon className="size-5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.move_down'
                                                    )}
                                                    disabled={
                                                        busy ||
                                                        index ===
                                                            localGroups.length -
                                                                1
                                                    }
                                                    onClick={() =>
                                                        onMoveLocalGroup(
                                                            index,
                                                            1
                                                        )
                                                    }
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-30"
                                                >
                                                    <ArrowDownIcon className="size-5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.rename'
                                                    )}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        startRename(group)
                                                    }
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                                                >
                                                    <PencilIcon className="size-4" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.delete'
                                                    )}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        onDeleteLocalGroup(
                                                            group
                                                        )
                                                    }
                                                    className="text-destructive flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                                                >
                                                    <Trash2Icon className="size-4" />
                                                </button>
                                            </>
                                        )}
                                    </GroupRowShell>
                                );
                            })
                        ) : (
                            <p className="text-muted-foreground px-3 py-4 text-sm">
                                {t('favorites.group.empty_local')}
                            </p>
                        )}
                    </div>
                </section>

                <section className="flex flex-col">
                    <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
                        {t('favorites.group.remote_section')}
                    </h3>
                    <div className="border-border bg-card overflow-hidden rounded-xl border">
                        {remoteGroups.length ? (
                            remoteGroups.map((group) => {
                                const rowKey = `remote:${group.key}`;
                                const renaming = renamingKey === rowKey;
                                const visibility = (group.visibility ||
                                    'public') as FavoriteGroupVisibility;
                                const nextVisibility =
                                    VISIBILITY_ORDER[
                                        (VISIBILITY_ORDER.indexOf(visibility) +
                                            1) %
                                            VISIBILITY_ORDER.length
                                    ];
                                return (
                                    <GroupRowShell key={rowKey}>
                                        {renaming ? (
                                            <>
                                                <input
                                                    type="text"
                                                    value={renameDraft}
                                                    onChange={(event) =>
                                                        setRenameDraft(
                                                            event.target.value
                                                        )
                                                    }
                                                    aria-label={t(
                                                        'favorites.manage.rename'
                                                    )}
                                                    className="border-input bg-background h-11 min-w-0 flex-1 rounded-lg border px-3 text-base outline-none"
                                                />
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.save'
                                                    )}
                                                    onClick={() =>
                                                        commitRename(group)
                                                    }
                                                    className="text-primary flex size-11 shrink-0 items-center justify-center rounded-full"
                                                >
                                                    <CheckIcon className="size-5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'common.cancel'
                                                    )}
                                                    onClick={cancelRename}
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full"
                                                >
                                                    <XIcon className="size-5" />
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <span className="flex min-w-0 flex-1 flex-col">
                                                    <span className="truncate text-sm">
                                                        {group.label}
                                                    </span>
                                                    <span className="text-muted-foreground text-xs tabular-nums">
                                                        {t(
                                                            'favorites.manage.group_count_capacity',
                                                            {
                                                                count: Number(
                                                                    group.count ??
                                                                        0
                                                                ),
                                                                capacity:
                                                                    Number(
                                                                        group.capacity ??
                                                                            0
                                                                    )
                                                            }
                                                        )}
                                                        {' · '}
                                                        {t(
                                                            `favorites.manage.visibility_${visibility}`
                                                        )}
                                                    </span>
                                                </span>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.visibility'
                                                    )}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        onChangeRemoteVisibility(
                                                            group,
                                                            nextVisibility
                                                        )
                                                    }
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                                                >
                                                    <EyeIcon className="size-4" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.rename'
                                                    )}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        startRename(group)
                                                    }
                                                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                                                >
                                                    <PencilIcon className="size-4" />
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={t(
                                                        'favorites.manage.clear'
                                                    )}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        onClearRemoteGroup(
                                                            group
                                                        )
                                                    }
                                                    className="text-destructive flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                                                >
                                                    <Trash2Icon className="size-4" />
                                                </button>
                                            </>
                                        )}
                                    </GroupRowShell>
                                );
                            })
                        ) : (
                            <p className="text-muted-foreground px-3 py-4 text-sm">
                                {t('favorites.group.empty_remote')}
                            </p>
                        )}
                    </div>
                </section>

                {historyGroups.length ? (
                    <section className="flex flex-col">
                        <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
                            {t('favorites.group.history_section')}
                        </h3>
                        <div className="border-border bg-card overflow-hidden rounded-xl border">
                            <GroupRowShell>
                                <span className="flex min-w-0 flex-1 flex-col">
                                    <span className="truncate text-sm">
                                        {historyGroups[0].label}
                                    </span>
                                    <span className="text-muted-foreground text-xs tabular-nums">
                                        {t('favorites.manage.group_count', {
                                            count: Number(
                                                historyGroups[0].count ?? 0
                                            )
                                        })}
                                    </span>
                                </span>
                                <button
                                    type="button"
                                    aria-label={t('favorites.manage.clear')}
                                    disabled={busy}
                                    onClick={onClearHistory}
                                    className="text-destructive flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                                >
                                    <Trash2Icon className="size-4" />
                                </button>
                            </GroupRowShell>
                        </div>
                    </section>
                ) : null}
            </div>
        </BottomSheet>
    );
}
