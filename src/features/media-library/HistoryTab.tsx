import {
    FilmIcon,
    PlayIcon,
    RadioIcon,
    RefreshCwIcon,
    Trash2Icon
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { EmptyState, LoadingState } from '@/components/layout/PageScaffold';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import type { MediaParseHistoryRow } from '@/platform/tauri/bindings';
import { copyTextToClipboard } from '@/services/clipboardService';
import { toast } from '@/services/toastService';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/ui/shadcn/alert-dialog';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Card, CardContent } from '@/ui/shadcn/card';

import {
    kindLabelKey,
    platformLabelKey,
    toRelativeTime
} from './mediaLibraryModel';
import {
    clearHistory,
    listHistory,
    removeHistory
} from './mediaTransferRepository';
import { setParsePrefill } from './parsePrefillStore';

function HistoryRowCard({
    row,
    onReparse,
    onDelete
}: {
    row: MediaParseHistoryRow;
    onReparse: (row: MediaParseHistoryRow) => void;
    onDelete: (id: number) => void;
}) {
    const { t } = useTranslation();
    const relative = toRelativeTime(row.createdAt);
    const platformKey = platformLabelKey(row.platform);
    const kindKey = kindLabelKey(row.kind);
    const isLive = row.kind === 'live';

    return (
        <Card size="sm" data-testid="media-library-history-row">
            <CardContent className="flex min-w-0 flex-col gap-3">
                <div className="flex min-w-0 gap-3">
                    {row.coverUrl ? (
                        <img
                            className="bg-muted h-16 w-28 shrink-0 rounded-md border object-cover"
                            src={row.coverUrl}
                            // 封面只是装饰，标题就在旁边；给了 alt 反而在图片加载失败时把长标题撑出框。
                            alt=""
                            loading="lazy"
                        />
                    ) : (
                        <div className="bg-muted flex h-16 w-28 shrink-0 items-center justify-center rounded-md border">
                            {isLive ? (
                                <RadioIcon className="text-muted-foreground size-5" />
                            ) : (
                                <FilmIcon className="text-muted-foreground size-5" />
                            )}
                        </div>
                    )}
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <p className="line-clamp-2 text-sm font-medium break-words">
                            {row.title || row.input}
                        </p>
                        <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            {row.owner ? (
                                <span className="truncate">{row.owner}</span>
                            ) : null}
                            <span>
                                {t(
                                    relative.key,
                                    relative.value === undefined
                                        ? undefined
                                        : { value: relative.value }
                                )}
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="secondary">
                                {platformKey ? t(platformKey) : row.platform}
                            </Badge>
                            {kindKey ? (
                                <Badge variant="outline">{t(kindKey)}</Badge>
                            ) : null}
                        </div>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                        type="button"
                        size="sm"
                        data-testid="media-library-history-reparse"
                        onClick={() => onReparse(row)}
                    >
                        <PlayIcon data-icon="inline-start" />
                        {t('view.media_library.reparse')}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="media-library-history-copy"
                        onClick={() => {
                            void copyTextToClipboard(row.input, {
                                successMessage: t('view.freegg_parse.copied'),
                                errorMessage: t('view.freegg_parse.copy_failed')
                            });
                        }}
                    >
                        {t('view.freegg_video.copy_link')}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        data-testid="media-library-history-delete"
                        onClick={() => onDelete(row.id)}
                    >
                        {t('common.actions.delete')}
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}

export function HistoryTab() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [rows, setRows] = useState<MediaParseHistoryRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [confirmClearOpen, setConfirmClearOpen] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setRows(await listHistory());
            setError(null);
        } catch (loadError) {
            setError(
                userFacingErrorMessage(
                    loadError,
                    t('common.error.failed_to_load_data')
                )
            );
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        void load();
    }, [load]);

    const handleReparse = useCallback(
        (row: MediaParseHistoryRow) => {
            // 输入经由模块级 store 带过去，解析页挂载时取走并直接解析一次。
            setParsePrefill(row.input);
            navigate('/video-live-parse');
        },
        [navigate]
    );

    const handleDelete = useCallback(
        async (id: number) => {
            try {
                await removeHistory(id);
                setRows((current) => current.filter((row) => row.id !== id));
            } catch (removeError) {
                toast.add({
                    type: 'error',
                    title: userFacingErrorMessage(
                        removeError,
                        t('common.error.action_failed')
                    )
                });
            }
        },
        [t]
    );

    const handleClear = useCallback(async () => {
        try {
            await clearHistory();
            setRows([]);
        } catch (clearError) {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    clearError,
                    t('common.error.action_failed')
                )
            });
        }
    }, [t]);

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <div className="ml-auto flex items-center gap-2">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="media-library-history-refresh"
                        onClick={() => {
                            void load();
                        }}
                    >
                        <RefreshCwIcon data-icon="inline-start" />
                        {t('common.actions.refresh')}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={rows.length === 0}
                        data-testid="media-library-history-clear"
                        onClick={() => setConfirmClearOpen(true)}
                    >
                        <Trash2Icon data-icon="inline-start" />
                        {t('view.media_library.clear_history')}
                    </Button>
                </div>
            </div>

            {error ? (
                <p
                    className="text-destructive text-xs"
                    role="alert"
                    data-testid="media-library-history-error"
                >
                    {error}
                </p>
            ) : null}

            {loading && rows.length === 0 ? (
                <LoadingState variant="panel" />
            ) : null}

            {!loading && rows.length === 0 && !error ? (
                <EmptyState
                    icon={FilmIcon}
                    variant="panel"
                    className="rounded-lg border border-dashed"
                    title={t('view.media_library.history_empty_title')}
                    description={t(
                        'view.media_library.history_empty_description'
                    )}
                />
            ) : null}

            {rows.length > 0 ? (
                <div className="grid [grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-3">
                    {rows.map((row) => (
                        <HistoryRowCard
                            key={row.id}
                            row={row}
                            onReparse={handleReparse}
                            onDelete={(id) => {
                                void handleDelete(id);
                            }}
                        />
                    ))}
                </div>
            ) : null}

            <AlertDialog
                open={confirmClearOpen}
                onOpenChange={setConfirmClearOpen}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('view.media_library.clear_history_title')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('view.media_library.clear_history_description')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('common.actions.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant="destructive"
                            data-testid="media-library-history-clear-confirm"
                            onClick={() => {
                                void handleClear();
                            }}
                        >
                            {t('view.media_library.clear_history')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
