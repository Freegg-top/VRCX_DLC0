import { ImageIcon, PackageIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    resolveInventoryDescription,
    resolveInventoryName
} from '@/domain/entities/inventory';
import { formatDateFilter } from '@/lib/dateTime';
import { Spinner } from '@/ui/shadcn/spinner';

import type { MobileInventoryDetail } from '../../state/mobileInventoryStore';
import { BottomSheet } from '../feed/BottomSheet';
import {
    buildMobileInventoryItemView,
    buildMobilePrintView,
    type MobileInventoryRow,
    type MobilePrintRow
} from './inventoryModel';
import type { MobileInventoryRowAction } from './InventoryRowActionSheet';
import { InventoryThumb } from './InventoryThumb';

function DetailField({ label, value }: { label: string; value: string }) {
    if (!value) {
        return null;
    }
    return (
        <div className="border-border flex flex-col gap-0.5 border-b py-2 last:border-b-0">
            <span className="text-muted-foreground text-xs">{label}</span>
            <span className="text-sm leading-relaxed break-words select-text">
                {value}
            </span>
        </div>
    );
}

/**
 * 条目详情抽屉。
 *
 * 桌面点开物品 / 拍立得只有图片预览；手机端在这里补一块详情：先用列表里的那一行
 * 立即可看，再按需补拉完整记录（物品：`app__vrchat_media_user_inventory_item_get`
 * + 模板 `app__vrchat_media_inventory_template_get`；拍立得：`app__vrchat_media_print_get`）。
 * 补拉失败只给一行失败提示，详情本身照常显示。
 */
export function InventoryDetailSheet({
    detail,
    ownerUserId,
    endpointDomain,
    actions,
    onClose,
    onPreview
}: {
    detail: MobileInventoryDetail | null;
    ownerUserId: string;
    endpointDomain: string | null;
    actions: readonly MobileInventoryRowAction[];
    onClose: () => void;
    onPreview: (url: string, title: string) => void;
}) {
    const { t } = useTranslation('mobile');

    const itemView = useMemo(() => {
        if (!detail || detail.kind !== 'item') {
            return null;
        }
        const merged = {
            ...(detail.row as MobileInventoryRow | null),
            ...detail.remote
        } as MobileInventoryRow;
        return buildMobileInventoryItemView(merged, ownerUserId);
    }, [detail, ownerUserId]);

    const printView = useMemo(() => {
        if (!detail || detail.kind !== 'print') {
            return null;
        }
        const merged = {
            ...(detail.row as MobilePrintRow | null),
            ...detail.remote
        } as MobilePrintRow;
        return buildMobilePrintView(merged, endpointDomain);
    }, [detail, endpointDomain]);

    const template = detail?.template ?? null;
    const templateName = template ? resolveInventoryName(template) : '';
    const templateDescription = template
        ? resolveInventoryDescription(template)
        : '';

    if (!detail) {
        return null;
    }

    const itemRow = (detail.row ?? {}) as MobileInventoryRow;
    const remote = detail.remote ?? {};
    const creator = itemRow.attribution?.creator;
    const creatorLabel =
        String(creator?.customName ?? '').trim() ||
        String(creator?.userId ?? '').trim();

    return (
        <BottomSheet
            open
            title={t('inventory.detail_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-3 px-2 pb-2">
                {itemView ? (
                    <>
                        <button
                            type="button"
                            aria-label={t('inventory.action_preview')}
                            onClick={() =>
                                onPreview(itemView.previewUrl, itemView.title)
                            }
                            className="mobile-pressable flex w-full justify-center rounded-lg"
                        >
                            <InventoryThumb
                                url={itemView.previewUrl || itemView.imageUrl}
                                alt={itemView.title}
                                Icon={PackageIcon}
                                fit="contain"
                                className="aspect-square w-full max-w-64"
                            />
                        </button>
                        <div className="border-border bg-card rounded-xl border px-3">
                            <DetailField
                                label={t('inventory.detail_name')}
                                value={itemView.title}
                            />
                            <DetailField
                                label={t('inventory.detail_description')}
                                value={itemView.description}
                            />
                            <DetailField
                                label={t('inventory.detail_type')}
                                value={
                                    itemView.typeLabelKey
                                        ? t(itemView.typeLabelKey)
                                        : itemView.typeLabel
                                }
                            />
                            <DetailField
                                label={t('inventory.detail_id')}
                                value={itemView.id}
                            />
                            <DetailField
                                label={t('inventory.detail_created')}
                                value={
                                    itemView.createdAt
                                        ? formatDateFilter(
                                              itemView.createdAt,
                                              'long'
                                          )
                                        : ''
                                }
                            />
                            <DetailField
                                label={t('inventory.detail_expiry')}
                                value={
                                    itemRow.expiryDate
                                        ? formatDateFilter(
                                              itemRow.expiryDate,
                                              'long'
                                          )
                                        : ''
                                }
                            />
                            <DetailField
                                label={t('inventory.detail_holder')}
                                value={String(
                                    remote.holderId ?? itemRow.holderId ?? ''
                                )}
                            />
                            <DetailField
                                label={t('inventory.detail_equip_slot')}
                                value={String(
                                    remote.equipSlot ?? itemRow.equipSlot ?? ''
                                )}
                            />
                            <DetailField
                                label={t('inventory.detail_flags')}
                                value={(
                                    (remote.flags as string[] | undefined) ??
                                    itemRow.flags ??
                                    []
                                ).join(' · ')}
                            />
                            <DetailField
                                label={t('inventory.detail_creator')}
                                value={creatorLabel}
                            />
                            {templateName || templateDescription ? (
                                <>
                                    <DetailField
                                        label={t(
                                            'inventory.detail_template_name'
                                        )}
                                        value={templateName}
                                    />
                                    <DetailField
                                        label={t(
                                            'inventory.detail_template_description'
                                        )}
                                        value={templateDescription}
                                    />
                                </>
                            ) : null}
                        </div>
                    </>
                ) : null}

                {printView ? (
                    <>
                        <button
                            type="button"
                            aria-label={t('inventory.action_preview')}
                            onClick={() =>
                                onPreview(printView.imageUrl, printView.title)
                            }
                            className="mobile-pressable flex w-full justify-center rounded-lg"
                        >
                            <InventoryThumb
                                url={printView.imageUrl}
                                alt={printView.title}
                                Icon={ImageIcon}
                                fit="contain"
                                className="aspect-[2048/1440] w-full"
                            />
                        </button>
                        <div className="border-border bg-card rounded-xl border px-3">
                            <DetailField
                                label={t('inventory.detail_print_note')}
                                value={printView.note}
                            />
                            <DetailField
                                label={t('inventory.detail_print_world')}
                                value={printView.worldName}
                            />
                            <DetailField
                                label={t('inventory.detail_print_author')}
                                value={printView.authorName}
                            />
                            <DetailField
                                label={t('inventory.detail_print_time')}
                                value={
                                    printView.timestamp
                                        ? formatDateFilter(
                                              printView.timestamp,
                                              'long'
                                          )
                                        : ''
                                }
                            />
                            <DetailField
                                label={t('inventory.detail_print_id')}
                                value={printView.id}
                            />
                        </div>
                    </>
                ) : null}

                {detail.loading ? (
                    <p className="text-muted-foreground flex items-center gap-2 px-1 text-xs">
                        <Spinner className="size-3.5" />
                        {t('inventory.detail_loading')}
                    </p>
                ) : null}
                {detail.error ? (
                    <p className="text-destructive px-1 text-xs leading-relaxed">
                        {t('inventory.detail_error')}
                    </p>
                ) : null}

                {actions.length ? (
                    <div className="border-border bg-card flex flex-col gap-1 rounded-xl border p-1">
                        {actions.map((action) => (
                            <button
                                key={action.key}
                                type="button"
                                disabled={action.disabled}
                                onClick={action.onSelect}
                                className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                            >
                                <action.Icon
                                    className="size-4 shrink-0"
                                    aria-hidden="true"
                                />
                                <span className="min-w-0 flex-1 truncate">
                                    {action.label}
                                </span>
                            </button>
                        ))}
                    </div>
                ) : null}
            </div>
        </BottomSheet>
    );
}
