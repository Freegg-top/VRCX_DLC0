import { CheckIcon, PlusIcon, StarIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import type { FavoriteEntityKind } from '../../bindings';
import {
    applyMobileFavoriteToggle,
    loadMobileFavoriteToggleState,
    type MobileFavoriteToggleResult,
    type MobileFavoriteToggleState
} from '../../runtime/mobileFavoritesController';
import { BottomSheet } from '../feed/BottomSheet';

/**
 * 「添加到收藏」按钮（可复用件）。
 *
 * 主会话可以把它挂到世界详情 / 模型详情等页面：传入 `kind` + `targetId`（可选带
 * `entity` 详情，收藏时会顺手写进收藏缓存，收藏页立刻能显示名字 / 缩略图）。
 *
 * 交互照桌面 `FavoriteActionMenu`：
 * - 点按钮打开分组面板：VRChat 分组（勾选 = 当前所在分组，再点一次取消远端收藏）、
 *   本地分组（勾选 = 已在这一组，再点一次移出）、新建本地分组并收藏、取消全部收藏；
 * - 远端移动 = 先删后加，加失败时**回滚**到原来的分组（控制器里做）；
 * - 聚合态（页面整页锁定）控制器不发命令，面板给一行提示。
 */
export function FavoriteToggleButton({
    kind,
    targetId,
    entity,
    className,
    showLabel = true,
    onResult
}: {
    kind: FavoriteEntityKind;
    targetId: string;
    /** 实体详情（有就写进收藏缓存）。 */
    entity?: unknown;
    className?: string;
    showLabel?: boolean;
    /** 动作结果回调（成功 / 失败文案由调用方决定怎么显示）。 */
    onResult?: (result: MobileFavoriteToggleResult) => void;
}) {
    const { t } = useTranslation('mobile');
    const [state, setState] = useState<MobileFavoriteToggleState | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [open, setOpen] = useState(false);
    const [newGroupName, setNewGroupName] = useState('');
    const [notice, setNotice] = useState<{
        tone: 'success' | 'error';
        text: string;
        detail?: string | null;
    } | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const reload = useCallback(async () => {
        setLoading(true);
        const next = await loadMobileFavoriteToggleState({ kind, targetId });
        if (!mountedRef.current) {
            return;
        }
        setState(next);
        setLoading(false);
    }, [kind, targetId]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const apply = useCallback(
        async (
            target: Parameters<typeof applyMobileFavoriteToggle>[0]['target']
        ) => {
            setBusy(true);
            const result = await applyMobileFavoriteToggle({
                kind,
                targetId,
                entity,
                target,
                state
            });
            if (!mountedRef.current) {
                return;
            }
            setBusy(false);
            setNotice({
                tone: result.ok ? 'success' : 'error',
                text: t(result.notice.messageKey, result.notice.values ?? {}),
                detail: result.notice.detail
            });
            onResult?.(result);
            if (result.ok) {
                setOpen(false);
                setNewGroupName('');
                await reload();
            }
        },
        [entity, kind, onResult, reload, state, t, targetId]
    );

    const favorited = Boolean(state?.favorited);
    const label = favorited
        ? t('favorites.toggle.favorited')
        : t('favorites.toggle.favorite');

    return (
        <>
            <button
                type="button"
                aria-pressed={favorited}
                aria-label={label}
                disabled={busy}
                onClick={() => {
                    setNotice(null);
                    setOpen(true);
                }}
                className={cn(
                    'mobile-pressable border-border flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm disabled:opacity-50',
                    favorited && 'border-primary text-primary',
                    className
                )}
            >
                {busy || loading ? (
                    <Spinner className="size-4" />
                ) : (
                    <StarIcon
                        className={cn('size-4', favorited && 'fill-current')}
                    />
                )}
                {showLabel ? <span>{label}</span> : null}
            </button>

            <BottomSheet
                open={open}
                title={t('favorites.toggle.sheet_title')}
                closeLabel={t('common.close')}
                onClose={() => setOpen(false)}
            >
                <div className="flex flex-col gap-4 px-2 pb-2">
                    {notice ? (
                        <p
                            className={cn(
                                'px-2 text-xs leading-relaxed',
                                notice.tone === 'error'
                                    ? 'text-destructive'
                                    : 'text-muted-foreground'
                            )}
                        >
                            {notice.text}
                        </p>
                    ) : null}

                    {!state ? (
                        <p className="text-muted-foreground px-2 py-4 text-sm">
                            {t('favorites.toggle.unavailable')}
                        </p>
                    ) : (
                        <>
                            <section className="flex flex-col">
                                <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
                                    {t('favorites.toggle.remote_section')}
                                </h3>
                                <div className="border-border bg-card overflow-hidden rounded-xl border">
                                    {state.remoteGroups.length ? (
                                        state.remoteGroups.map((group) => {
                                            const isCurrent =
                                                state.remoteGroup?.key ===
                                                group.key;
                                            const isFull =
                                                Number(group.capacity) > 0 &&
                                                Number(group.count) >=
                                                    Number(group.capacity);
                                            return (
                                                <button
                                                    key={`remote:${group.key}`}
                                                    type="button"
                                                    role="checkbox"
                                                    aria-checked={isCurrent}
                                                    disabled={
                                                        busy ||
                                                        (isFull && !isCurrent)
                                                    }
                                                    onClick={() =>
                                                        void apply({
                                                            location: 'remote',
                                                            group
                                                        })
                                                    }
                                                    className="border-border flex min-h-13 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 active:bg-[var(--state-pressed-surface)] disabled:opacity-40"
                                                >
                                                    <CheckIcon
                                                        className={cn(
                                                            'size-4 shrink-0',
                                                            !isCurrent &&
                                                                'opacity-0'
                                                        )}
                                                    />
                                                    <span className="min-w-0 flex-1 truncate text-sm">
                                                        {group.label}
                                                    </span>
                                                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                                        {Number(
                                                            group.capacity ?? 0
                                                        ) > 0
                                                            ? `${Number(group.count ?? 0)}/${Number(group.capacity)}`
                                                            : `${Number(group.count ?? 0)}`}
                                                    </span>
                                                </button>
                                            );
                                        })
                                    ) : (
                                        <p className="text-muted-foreground px-4 py-4 text-sm">
                                            {t('favorites.group.empty_remote')}
                                        </p>
                                    )}
                                </div>
                            </section>

                            <section className="flex flex-col">
                                <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
                                    {t('favorites.toggle.local_section')}
                                </h3>
                                <div className="border-border bg-card overflow-hidden rounded-xl border">
                                    {state.localGroups.length ? (
                                        state.localGroups.map((group) => {
                                            const inGroup =
                                                state.localGroupKeys.includes(
                                                    group.key
                                                );
                                            return (
                                                <button
                                                    key={`local:${group.key}`}
                                                    type="button"
                                                    role="checkbox"
                                                    aria-checked={inGroup}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        void apply({
                                                            location: 'local',
                                                            groupKey: group.key
                                                        })
                                                    }
                                                    className="border-border flex min-h-13 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 active:bg-[var(--state-pressed-surface)] disabled:opacity-40"
                                                >
                                                    <CheckIcon
                                                        className={cn(
                                                            'size-4 shrink-0',
                                                            !inGroup &&
                                                                'opacity-0'
                                                        )}
                                                    />
                                                    <span className="min-w-0 flex-1 truncate text-sm">
                                                        {group.label}
                                                    </span>
                                                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                                        {group.memberIds.length}
                                                    </span>
                                                </button>
                                            );
                                        })
                                    ) : (
                                        <p className="text-muted-foreground px-4 py-4 text-sm">
                                            {t('favorites.group.empty_local')}
                                        </p>
                                    )}
                                </div>
                                <div className="mt-2 flex items-center gap-2 px-2">
                                    <input
                                        type="text"
                                        value={newGroupName}
                                        onChange={(event) =>
                                            setNewGroupName(event.target.value)
                                        }
                                        placeholder={t(
                                            'favorites.manage.new_group_placeholder'
                                        )}
                                        aria-label={t(
                                            'favorites.toggle.new_local_group'
                                        )}
                                        className="border-input bg-background placeholder:text-muted-foreground h-12 min-w-0 flex-1 rounded-xl border px-3.5 text-base outline-none"
                                    />
                                    <button
                                        type="button"
                                        disabled={busy || !newGroupName.trim()}
                                        onClick={() =>
                                            void apply({
                                                location: 'local-new',
                                                name: newGroupName
                                            })
                                        }
                                        className="bg-primary text-primary-foreground flex min-h-12 shrink-0 items-center gap-1 rounded-xl px-4 text-sm disabled:opacity-50"
                                    >
                                        <PlusIcon className="size-4" />
                                        {t('favorites.toggle.new_local_group')}
                                    </button>
                                </div>
                            </section>

                            {favorited ? (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                        void apply({ location: 'none' })
                                    }
                                    className="text-destructive border-border flex min-h-12 w-full items-center justify-center gap-2 rounded-full border text-sm disabled:opacity-50"
                                >
                                    <Trash2Icon className="size-4" />
                                    {t('favorites.toggle.remove_all')}
                                </button>
                            ) : null}
                        </>
                    )}
                </div>
            </BottomSheet>
        </>
    );
}
