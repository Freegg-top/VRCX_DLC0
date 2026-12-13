import { ChevronDownIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { MyGroupsSectionKey } from './myGroupsModel';

const SECTION_LABEL_KEYS: Record<MyGroupsSectionKey, string> = {
    own: 'groups.section_own',
    joined: 'groups.section_joined',
    visible: 'groups.section_visible',
    friends: 'groups.section_friends',
    hidden: 'groups.section_hidden',
    pending: 'groups.section_pending',
    blocked: 'groups.section_blocked'
};

/** 分区标题行（整行可点，≥ 44px）：标题 + 数量 + 折叠箭头。 */
export function MyGroupsSectionHeader({
    section,
    count,
    open,
    onToggle
}: {
    section: MyGroupsSectionKey;
    count: number;
    open: boolean;
    onToggle: (section: MyGroupsSectionKey) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <button
            type="button"
            aria-expanded={open}
            onClick={() => onToggle(section)}
            className="bg-muted/40 text-muted-foreground flex h-full w-full items-center gap-2 px-4 text-left text-xs font-medium"
        >
            <ChevronDownIcon
                aria-hidden="true"
                className={cn(
                    'size-4 shrink-0 transition-transform',
                    !open && '-rotate-90'
                )}
            />
            <span className="min-w-0 flex-1 truncate">
                {t(SECTION_LABEL_KEYS[section])}
            </span>
            <span className="shrink-0 tabular-nums">{count}</span>
        </button>
    );
}
