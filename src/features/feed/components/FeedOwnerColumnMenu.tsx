import { ChevronDownIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';

import {
    FEED_OWNER_COLUMN_MODES,
    type FeedOwnerColumnMode
} from '../feedTableState';

/** 来源列可见性三态：auto（账号 ≥2 显示）/ always / never。 */
export function FeedOwnerColumnMenu({
    mode,
    onModeChange
}: {
    mode: FeedOwnerColumnMode;
    onModeChange(mode: FeedOwnerColumnMode): void;
}) {
    const { t } = useTranslation();

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button
                        variant={mode === 'auto' ? 'outline' : 'secondary'}
                        aria-label={t('accounts.source_column')}
                    />
                }
            >
                {t('accounts.source_column')}
                <ChevronDownIcon data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56">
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
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
