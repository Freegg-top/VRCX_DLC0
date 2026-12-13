import { PlusIcon, SaveIcon, XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { TAG_COLORS, getTagColor } from '@/shared/constants/tags';

import { BottomSheet } from '../feed/BottomSheet';
import {
    MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
    resolveMobileAvatarTagBadgeStyle,
    type MobileAvatarRecord,
    type MobileAvatarTag
} from './avatarRecord';

type TagColor = (typeof TAG_COLORS)[number];

function normalizeTagName(value: unknown) {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function normalizeTagEntries(entries: readonly MobileAvatarTag[]) {
    const seen = new Set<string>();
    const normalized: MobileAvatarTag[] = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
        const tag = normalizeTagName(entry?.tag);
        if (!tag || seen.has(tag)) {
            continue;
        }
        seen.add(tag);
        normalized.push({
            tag,
            color: entry?.color ? String(entry.color).trim() || null : null
        });
    }
    return normalized;
}

/**
 * 本地标签管理面板（桌面 `ManageAvatarTagsDialog` 的手机版）。
 *
 * 口径照桌面：新增（去空白 / 去重）、删除、选色（选回默认色 = 不指定颜色），
 * 保存时整体提交（控制器只在前后不一致时才发命令）。
 */
export function ManageAvatarTagsSheet({
    row,
    saving = false,
    onClose,
    onSave
}: {
    row: MobileAvatarRecord | null;
    saving?: boolean;
    onClose: () => void;
    onSave: (payload: { avatarId: string; tags: MobileAvatarTag[] }) => void;
}) {
    const { t } = useTranslation('mobile');
    const avatarId = normalizeTagName(row?.id);
    const avatarName = row?.name || avatarId || t('avatars.untitled');
    const [tagEntries, setTagEntries] = useState<MobileAvatarTag[]>([]);
    const [newTagName, setNewTagName] = useState('');

    useEffect(() => {
        if (row) {
            setTagEntries(normalizeTagEntries(row.tags || []));
            setNewTagName('');
        }
    }, [row]);

    const tagNames = new Set(tagEntries.map((entry) => entry.tag));

    function addTag() {
        const tag = normalizeTagName(newTagName);
        if (!tag || tagNames.has(tag)) {
            setNewTagName('');
            return;
        }
        setTagEntries((current) => [...current, { tag, color: null }]);
        setNewTagName('');
    }

    function removeTag(tag: string) {
        setTagEntries((current) =>
            current.filter((entry) => entry.tag !== tag)
        );
    }

    function setTagColor(tag: string, color: TagColor) {
        setTagEntries((current) =>
            current.map((entry) => {
                if (entry.tag !== tag) {
                    return entry;
                }
                const defaultColor = getTagColor(entry.tag);
                return {
                    ...entry,
                    color: defaultColor.name === color.name ? null : color.bg
                };
            })
        );
    }

    return (
        <BottomSheet
            open={Boolean(row)}
            title={t('avatars.tags_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {avatarName}
                </p>

                <div className="flex items-center gap-2">
                    <input
                        type="text"
                        value={newTagName}
                        onChange={(event) => setNewTagName(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                addTag();
                            }
                        }}
                        placeholder={t('avatars.tags_name_placeholder')}
                        aria-label={t('avatars.tags_add')}
                        disabled={saving}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 min-w-0 flex-1 rounded-full border px-4 text-base outline-none focus-visible:ring-3 disabled:opacity-50"
                    />
                    <button
                        type="button"
                        onClick={addTag}
                        disabled={saving}
                        aria-label={t('avatars.tags_add')}
                        className="border-border flex size-11 shrink-0 items-center justify-center rounded-full border active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        <PlusIcon className="size-5" />
                    </button>
                </div>

                <div className="flex flex-col gap-2">
                    {tagEntries.length > 0 ? (
                        tagEntries.map((entry) => {
                            const tagColor =
                                resolveMobileAvatarTagBadgeStyle(entry);
                            return (
                                <div
                                    key={entry.tag}
                                    className="border-border flex flex-col gap-3 rounded-xl border p-3"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span
                                            className={cn(
                                                MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
                                                'max-w-full truncate'
                                            )}
                                            style={tagColor}
                                        >
                                            {entry.tag}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => removeTag(entry.tag)}
                                            disabled={saving}
                                            aria-label={t(
                                                'avatars.tags_remove',
                                                { tag: entry.tag }
                                            )}
                                            className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                                        >
                                            <XIcon className="size-4" />
                                        </button>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {TAG_COLORS.map((color) => {
                                            const selected = Boolean(
                                                (entry.color &&
                                                    entry.color === color.bg) ||
                                                (!entry.color &&
                                                    getTagColor(entry.tag)
                                                        .name === color.name)
                                            );
                                            return (
                                                <button
                                                    key={color.name}
                                                    type="button"
                                                    aria-label={color.label}
                                                    aria-pressed={selected}
                                                    disabled={saving}
                                                    onClick={() =>
                                                        setTagColor(
                                                            entry.tag,
                                                            color
                                                        )
                                                    }
                                                    style={{
                                                        backgroundColor:
                                                            color.bg.replace(
                                                                '/ 0.2)',
                                                                '/ 1)'
                                                            )
                                                    }}
                                                    className={cn(
                                                        'size-11 rounded-full border',
                                                        selected
                                                            ? 'border-ring ring-ring ring-2'
                                                            : 'border-border'
                                                    )}
                                                />
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })
                    ) : (
                        <p className="text-muted-foreground border-border rounded-xl border border-dashed p-4 text-sm">
                            {t('avatars.tags_empty')}
                        </p>
                    )}
                </div>

                <div className="flex gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="border-border min-h-11 flex-1 rounded-full border text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        disabled={saving || !avatarId}
                        onClick={() => onSave({ avatarId, tags: tagEntries })}
                        className="bg-primary text-primary-foreground flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full text-sm disabled:opacity-50"
                    >
                        <SaveIcon className="size-4" />
                        {t('avatars.action_save')}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
