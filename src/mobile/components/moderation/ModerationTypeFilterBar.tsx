import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { MOBILE_MODERATION_TYPES } from './moderationModel';

function FilterChip({
    label,
    active,
    onClick
}: {
    label: string;
    active: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={onClick}
            className={cn(
                'flex min-h-11 shrink-0 items-center rounded-full border px-3.5 text-sm transition-colors',
                active
                    ? 'border-primary bg-primary text-primary-foreground font-medium'
                    : 'border-border text-muted-foreground active:bg-[var(--state-pressed-surface)]'
            )}
        >
            {label}
        </button>
    );
}

/**
 * 类型筛选条（多选，横向滚动）。
 *
 * 桌面是工具栏里的下拉多选；手机端是一排可滑动的胶囊，「全部」= 清空选择，
 * 与动态页的筛选条同一套触屏形态。
 */
export function ModerationTypeFilterBar({
    selectedTypes,
    onChange
}: {
    selectedTypes: readonly string[];
    onChange: (types: string[]) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div
            role="group"
            aria-label={t('moderation.filter_label')}
            className="border-border flex shrink-0 [scrollbar-width:none] items-center gap-1.5 overflow-x-auto overscroll-x-contain border-b px-3 py-1.5 [&::-webkit-scrollbar]:hidden"
        >
            <FilterChip
                label={t('moderation.filter_all')}
                active={!selectedTypes.length}
                onClick={() => onChange([])}
            />
            {MOBILE_MODERATION_TYPES.map((type) => (
                <FilterChip
                    key={type}
                    label={t(`moderation.type.${type}`)}
                    active={selectedTypes.includes(type)}
                    onClick={() =>
                        onChange(
                            selectedTypes.includes(type)
                                ? selectedTypes.filter(
                                      (entry) => entry !== type
                                  )
                                : [...selectedTypes, type]
                        )
                    }
                />
            ))}
        </div>
    );
}
