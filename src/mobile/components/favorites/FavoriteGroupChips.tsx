import { Settings2Icon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type {
    MobileFavoriteGroupView,
    MobileFavoriteSource
} from './favoritesModel';

/**
 * 分组切换条（横向 chips）。
 *
 * 桌面是左侧可拖拽的分组栏；手机端收成一条横向滚动的胶囊：
 * VRChat 分组 / 本地分组 / 本地历史三段，最后是「管理」入口
 * （新建 / 重命名 / 删除 / 排序 / 清空都在管理面板里）。
 */
function GroupChip({
    group,
    selected,
    onSelect
}: {
    group: MobileFavoriteGroupView;
    selected: boolean;
    onSelect: () => void;
}) {
    const count = Number(group.count ?? 0);
    const capacity = Number(group.capacity ?? 0);
    const suffix = capacity > 0 ? `${count}/${capacity}` : `${count}`;

    return (
        <button
            type="button"
            aria-pressed={selected}
            onClick={onSelect}
            className={cn(
                'flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm',
                selected
                    ? 'border-primary bg-primary text-primary-foreground font-medium'
                    : 'border-border text-foreground active:bg-[var(--state-pressed-surface)]'
            )}
        >
            <span className="max-w-40 truncate">{group.label}</span>
            <span
                className={cn(
                    'shrink-0 text-xs tabular-nums',
                    selected ? 'opacity-90' : 'text-muted-foreground'
                )}
            >
                {suffix}
            </span>
        </button>
    );
}

export function FavoriteGroupChips({
    remoteGroups,
    localGroups,
    historyGroups,
    selectedSource,
    selectedGroupKey,
    onSelect,
    onOpenManage
}: {
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
    historyGroups: readonly MobileFavoriteGroupView[];
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    onSelect: (source: MobileFavoriteSource, key: string) => void;
    onOpenManage: () => void;
}) {
    const { t } = useTranslation('mobile');
    const sections: Array<{
        source: MobileFavoriteSource;
        title: string;
        groups: readonly MobileFavoriteGroupView[];
    }> = [
        {
            source: 'remote',
            title: t('favorites.group.remote_section'),
            groups: remoteGroups
        },
        {
            source: 'local',
            title: t('favorites.group.local_section'),
            groups: localGroups
        },
        {
            source: 'history',
            title: t('favorites.group.history_section'),
            groups: historyGroups
        }
    ];

    return (
        <div className="flex flex-col gap-1">
            <div className="mobile-scroll flex items-center gap-2 overflow-x-auto px-3 py-1">
                {sections.map((section) =>
                    section.groups.map((group) => (
                        <GroupChip
                            key={`${section.source}:${group.key}`}
                            group={group}
                            selected={
                                section.source === selectedSource &&
                                group.key === selectedGroupKey
                            }
                            onSelect={() => onSelect(section.source, group.key)}
                        />
                    ))
                )}
                <button
                    type="button"
                    aria-label={t('favorites.group.manage')}
                    onClick={onOpenManage}
                    className="border-border text-muted-foreground flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    <Settings2Icon className="size-4" />
                    {t('favorites.group.manage')}
                </button>
            </div>
            {!remoteGroups.length && !localGroups.length ? (
                <p className="text-muted-foreground px-4 text-xs">
                    {t('favorites.group.empty')}
                </p>
            ) : null}
        </div>
    );
}
