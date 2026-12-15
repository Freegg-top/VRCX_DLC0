import { useTranslation } from 'react-i18next';

import {
    DropdownMenuGroup,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem
} from '@/ui/shadcn/dropdown-menu';

import {
    FEED_OWNER_COLUMN_MODES,
    type FeedOwnerColumnMode
} from '../feedTableState';

/**
 * 来源列可见性三态：auto（账号 ≥2 显示）/ always / never。
 *
 * 作为「显示选项」面板里的一个分组渲染：来源列不进通用布尔列显隐
 * （`enableHiding: false`），所以它并入列显隐面板，而不是另起一个独立下拉。
 * 选中后菜单不关（`closeOnClick={false}`），与列显隐开关的行为一致。
 */
export function FeedOwnerColumnMenuItems({
    mode,
    onModeChange
}: {
    mode: FeedOwnerColumnMode;
    onModeChange(mode: FeedOwnerColumnMode): void;
}) {
    const { t } = useTranslation();

    return (
        <DropdownMenuGroup>
            <DropdownMenuLabel>
                {t('accounts.source_column_mode.label')}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
                value={mode}
                onValueChange={(value) =>
                    onModeChange(value as FeedOwnerColumnMode)
                }
            >
                {FEED_OWNER_COLUMN_MODES.map((candidate) => (
                    <DropdownMenuRadioItem
                        key={candidate}
                        value={candidate}
                        closeOnClick={false}
                    >
                        {t(`accounts.source_column_mode.${candidate}`)}
                    </DropdownMenuRadioItem>
                ))}
            </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
    );
}
