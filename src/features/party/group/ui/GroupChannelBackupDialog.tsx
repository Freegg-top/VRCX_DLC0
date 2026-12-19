// 「备份聊天记录」：说明要存什么 → 读取全部消息（进度）→ 选保存位置 → 写 JSON + HTML。
//
// 只有群主 / 管理员能打开（入口在顶栏菜单里）；服务器也会再核一次权限（403 → 提示）。

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { toast } from '@/services/toastService';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    GROUP_CHANNEL_EXPORT_MAX_PAGES,
    GROUP_CHANNEL_EXPORT_PAGE
} from '../groupChannelProtocol';
import type { GroupChannelInfo, GroupChannelMessage } from './core';
import { runGroupChannelActionDetailed } from './core';
import {
    buildGroupChannelBackupHtml,
    buildGroupChannelBackupJson,
    groupChannelBackupBaseName,
    sanitizeGroupChannelMessage,
    type GroupChannelBackupPayload
} from './groupChannelBackup';
import { saveGroupChannelBackupFiles } from './groupChannelBackupFiles';
import { toastGroupChannelError } from './groupChannelFeedback';
import {
    groupChannelErrorCodeOf,
    groupChannelErrorKey
} from './groupChannelUiUtils';

type BackupPhase = 'confirm' | 'exporting' | 'saving' | 'error';

/** 控制器翻页到上限还没取完时抛 `export_truncated`；带上已取回的消息就接着存。 */
function readPartialExport(error: unknown): GroupChannelMessage[] | null {
    if (!error || typeof error !== 'object') {
        return null;
    }
    const messages = (error as { messages?: unknown }).messages;
    if (!Array.isArray(messages) || !messages.length) {
        return null;
    }
    return messages as GroupChannelMessage[];
}

export function GroupChannelBackupDialog({
    open,
    onOpenChange,
    channel
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    channel: GroupChannelInfo;
}) {
    const { t, i18n } = useTranslation();
    const language = i18n?.language ?? 'en';
    const [phase, setPhase] = useState<BackupPhase>('confirm');
    const [error, setError] = useState<string | null>(null);
    const runRef = useRef(0);
    const busy = phase === 'exporting' || phase === 'saving';

    // 每次打开都回到「确认」这一步。
    useEffect(() => {
        if (open) {
            setPhase('confirm');
            setError(null);
        }
    }, [open]);

    const translate = useCallback(
        (key: string, options?: Record<string, unknown>) => t(key, options),
        [t]
    );

    const startBackup = useCallback(async () => {
        const run = runRef.current + 1;
        runRef.current = run;
        setPhase('exporting');
        setError(null);

        const outcome = await runGroupChannelActionDetailed((controller) =>
            controller.exportAll()
        );
        if (runRef.current !== run) {
            return;
        }

        let messages: GroupChannelMessage[] = [];
        let truncated = false;
        if (outcome.ok) {
            messages = Array.isArray(outcome.value) ? outcome.value : [];
        } else {
            const code = groupChannelErrorCodeOf(outcome.error);
            if (code === 'export_truncated') {
                const partial = readPartialExport(outcome.error);
                if (!partial) {
                    // 控制器翻到上限就把半份备份扔掉了：如实说明，什么都不写。
                    setPhase('error');
                    setError(
                        t('view.channel_group.backup_truncated', {
                            max:
                                GROUP_CHANNEL_EXPORT_MAX_PAGES *
                                GROUP_CHANNEL_EXPORT_PAGE
                        })
                    );
                    return;
                }
                messages = partial;
                truncated = true;
            } else if (code === 'forbidden') {
                setPhase('error');
                setError(t('view.channel_group.backup_forbidden'));
                return;
            } else {
                setPhase('error');
                setError(t(groupChannelErrorKey(code)));
                toastGroupChannelError(t, outcome.error);
                return;
            }
        }

        const exportedAt = Date.now();
        const payload: GroupChannelBackupPayload = {
            exportedAt,
            channel,
            messageCount: messages.length,
            messages: messages.map(sanitizeGroupChannelMessage)
        };
        setPhase('saving');
        try {
            const result = await saveGroupChannelBackupFiles({
                baseName: groupChannelBackupBaseName(
                    channel.groupName || channel.title,
                    new Date(exportedAt)
                ),
                json: buildGroupChannelBackupJson(payload),
                html: buildGroupChannelBackupHtml(payload, {
                    language,
                    translate,
                    truncated
                })
            });
            if (runRef.current !== run) {
                return;
            }
            if (result.status === 'cancelled') {
                // 用户在「另存为」里点了取消：回到确认页，可以再试一次。
                setPhase('confirm');
                return;
            }
            if (result.htmlPath === null) {
                toast.add({
                    type: 'warning',
                    title: t('view.channel_group.backup_html_failed', {
                        count: payload.messageCount
                    })
                });
            } else if (truncated) {
                toast.add({
                    type: 'warning',
                    title: t('view.channel_group.backup_truncated_saved')
                });
            } else {
                toast.add({
                    type: 'success',
                    title: t('view.channel_group.backup_done', {
                        count: payload.messageCount
                    })
                });
            }
            onOpenChange(false);
        } catch (saveError: unknown) {
            if (runRef.current !== run) {
                return;
            }
            console.error('[group channel] backup save failed:', saveError);
            setPhase('error');
            setError(t('view.channel_group.backup_write_failed'));
            toast.add({
                type: 'error',
                title: t('view.channel_group.backup_write_failed')
            });
        }
    }, [channel, language, onOpenChange, t, translate]);

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                // 读取 / 写盘过程中不让关掉，否则半份备份没人知道结果。
                if (!busy) {
                    onOpenChange(next);
                }
            }}
        >
            <DialogContent data-testid="group-backup-dialog">
                <DialogHeader>
                    <DialogTitle>
                        {t('view.channel_group.backup_title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('view.channel_group.backup_description')}
                    </DialogDescription>
                </DialogHeader>
                {busy ? (
                    <div
                        className="text-content-secondary flex items-center gap-2 text-[12px]"
                        data-testid="group-backup-progress"
                    >
                        <Spinner className="size-3.5" />
                        {phase === 'exporting'
                            ? t('view.channel_group.backup_progress')
                            : t('view.channel_group.backup_saving')}
                    </div>
                ) : null}
                {error ? (
                    <p
                        className="text-[12px] leading-[1.6] text-[#ec4141]"
                        data-testid="group-backup-error"
                    >
                        {error}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        variant="outline"
                        data-testid="group-backup-cancel"
                        disabled={busy}
                        onClick={() => onOpenChange(false)}
                    >
                        {t('confirm.cancel_button')}
                    </Button>
                    <Button
                        data-testid="group-backup-confirm"
                        disabled={busy}
                        onClick={() => {
                            void startBackup();
                        }}
                    >
                        {t('view.channel_group.backup_confirm')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
