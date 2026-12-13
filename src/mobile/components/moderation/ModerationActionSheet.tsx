import { Trash2Icon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import type { RemoteModerationRow } from '../../bindings';
import { BottomSheet } from '../feed/BottomSheet';
import {
    moderationActionLabelKey,
    moderationSourceLabel,
    moderationTargetLabel,
    moderationTypeLabelKey
} from './moderationModel';

function DetailRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-start justify-between gap-3">
            <dt className="text-muted-foreground shrink-0">{label}</dt>
            <dd className="min-w-0 text-right break-words">{value}</dd>
        </div>
    );
}

/**
 * 单行操作面板：记录详情 + 「解除 / 移除」。
 *
 * 桌面是行尾的删除图标 + 确认弹窗；手机端没有 hover / 小图标，整行点开这块
 * 面板，按钮整行高度（≥ 48px）。面板本身承担「确认」这一步 —— 误触一行不会
 * 直接发出解除请求。
 */
export function ModerationActionSheet({
    row,
    accountLabel,
    pending,
    onClose,
    onRemove
}: {
    row: RemoteModerationRow | null;
    /** 行操作以哪个账号的身份执行（聚焦账号的显示名）。 */
    accountLabel: string;
    pending: boolean;
    onClose: () => void;
    onRemove: (row: RemoteModerationRow) => void;
}) {
    const { t, i18n } = useTranslation('mobile');
    const created = row?.created?.trim() ?? '';
    let createdLabel = '-';
    if (created) {
        const date = new Date(created);
        if (Number.isNaN(date.getTime())) {
            createdLabel = created;
        } else {
            try {
                createdLabel = date.toLocaleString(
                    i18n.resolvedLanguage || i18n.language,
                    { dateStyle: 'medium', timeStyle: 'short' }
                );
            } catch {
                createdLabel = date.toISOString();
            }
        }
    }

    return (
        <BottomSheet
            open={Boolean(row)}
            title={t('moderation.actions_title')}
            closeLabel={t('moderation.actions_close')}
            onClose={onClose}
        >
            {row ? (
                <div className="flex flex-col gap-2 px-2 pt-1">
                    <dl className="border-border bg-card flex flex-col gap-1.5 rounded-xl border px-4 py-3 text-sm">
                        <DetailRow
                            label={t('moderation.row_target')}
                            value={
                                moderationTargetLabel(row) ||
                                t('moderation.row_unknown_target')
                            }
                        />
                        <DetailRow
                            label={t('moderation.row_type')}
                            value={t(moderationTypeLabelKey(row.type))}
                        />
                        <DetailRow
                            label={t('moderation.row_source')}
                            value={moderationSourceLabel(row) || '-'}
                        />
                        <DetailRow
                            label={t('moderation.row_created')}
                            value={createdLabel}
                        />
                    </dl>
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('moderation.action_account_hint', {
                            account:
                                accountLabel ||
                                t('moderation.action_account_unknown')
                        })}
                    </p>
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('moderation.action_confirm_hint')}
                    </p>
                    <Button
                        type="button"
                        variant="destructive"
                        className="h-12 w-full rounded-xl"
                        disabled={pending}
                        onClick={() => onRemove(row)}
                    >
                        {pending ? <Spinner /> : <Trash2Icon />}
                        {t(moderationActionLabelKey(row.type))}
                    </Button>
                </div>
            ) : null}
        </BottomSheet>
    );
}
