import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';

/**
 * 一条简介变更的抬头：等宽小字的时间 + 这一条自己的「展开」/「收起」。
 *
 * 按钮放在时间行右侧：收起时留在条目顶部，展开后不用滚到长简介末尾才能收起。
 */
export function UserDialogBioHistoryEntryHeader({
    changedAtText,
    changedAtTitle,
    createdAt,
    expanded,
    onToggle,
    showToggle
}: {
    changedAtText: string;
    changedAtTitle: string;
    createdAt: string;
    expanded: boolean;
    onToggle: () => void;
    showToggle: boolean;
}) {
    const { t } = useTranslation();
    const Icon = expanded ? ChevronUpIcon : ChevronDownIcon;

    return (
        <div className="flex min-w-0 items-center justify-between gap-2">
            <span
                className="text-muted-foreground min-w-0 truncate text-[11px] leading-none tabular-nums"
                title={changedAtTitle}
            >
                <time dateTime={createdAt}>{changedAtText}</time>
            </span>
            {showToggle ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-muted-foreground shrink-0 gap-1"
                    aria-expanded={expanded}
                    data-bio-history-toggle=""
                    onClick={onToggle}
                >
                    <Icon
                        aria-hidden="true"
                        className="size-3.5"
                        data-icon="inline-start"
                        strokeWidth={1.75}
                    />
                    {expanded
                        ? t('dialog.user.info.bio_history_collapse')
                        : t('dialog.user.info.bio_history_expand')}
                </Button>
            ) : null}
        </div>
    );
}
