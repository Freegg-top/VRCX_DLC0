import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';
import { SettingsChipGroup } from '../settings/SettingsPrimitives';
import {
    isMyGroupsGroupBy,
    isMyGroupsSort,
    type MyGroupsGroupBy,
    type MyGroupsSort
} from './myGroupsModel';

const SORT_LABEL_KEYS: Record<MyGroupsSort, string> = {
    alphabetical: 'groups.sort_alphabetical',
    members: 'groups.sort_members'
};

const GROUP_BY_LABEL_KEYS: Record<MyGroupsGroupBy, string> = {
    ownership: 'groups.group_by_ownership',
    visibility: 'groups.group_by_visibility'
};

const SORT_OPTIONS = (Object.keys(SORT_LABEL_KEYS) as MyGroupsSort[]).map(
    (value) => ({ value, labelKey: SORT_LABEL_KEYS[value] })
);

const GROUP_BY_OPTIONS = (
    Object.keys(GROUP_BY_LABEL_KEYS) as MyGroupsGroupBy[]
).map((value) => ({ value, labelKey: GROUP_BY_LABEL_KEYS[value] }));

/**
 * 排序与分组面板。
 *
 * 桌面把这两个下拉框放在工具栏里；手机工具栏只放搜索与两个图标按钮，
 * 这两个互斥选项收进底部面板（选项本身仍是 ≥ 44px 的胶囊）。
 */
export function MyGroupsFilterSheet({
    open,
    sort,
    groupBy,
    onClose,
    onSortChange,
    onGroupByChange
}: {
    open: boolean;
    sort: MyGroupsSort;
    groupBy: MyGroupsGroupBy;
    onClose: () => void;
    onSortChange: (sort: MyGroupsSort) => void;
    onGroupByChange: (groupBy: MyGroupsGroupBy) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <BottomSheet
            open={open}
            title={t('groups.filter_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                <div className="flex flex-col gap-2">
                    <p className="text-muted-foreground px-1 text-xs font-medium">
                        {t('groups.sort_label')}
                    </p>
                    <SettingsChipGroup
                        value={sort}
                        options={SORT_OPTIONS.map((option) => ({
                            value: option.value,
                            label: t(option.labelKey)
                        }))}
                        onChange={(value) => {
                            if (isMyGroupsSort(value)) {
                                onSortChange(value);
                            }
                        }}
                    />
                </div>
                <div className="flex flex-col gap-2">
                    <p className="text-muted-foreground px-1 text-xs font-medium">
                        {t('groups.group_by_label')}
                    </p>
                    <SettingsChipGroup
                        value={groupBy}
                        options={GROUP_BY_OPTIONS.map((option) => ({
                            value: option.value,
                            label: t(option.labelKey)
                        }))}
                        onChange={(value) => {
                            if (isMyGroupsGroupBy(value)) {
                                onGroupByChange(value);
                            }
                        }}
                    />
                </div>
            </div>
        </BottomSheet>
    );
}
