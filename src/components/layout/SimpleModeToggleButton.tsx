import { Maximize2Icon, Minimize2Icon } from 'lucide-react';
import { useCallback, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { setSimpleModePreference } from '@/services/preferencesService';
import { usePreferencesStore } from '@/state/preferencesStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';
import type { TooltipContent } from '@/ui/shadcn/tooltip';

import { STATUS_BAR_TOGGLE_ACTIVE } from './status-bar/statusBarToggle';

type TooltipSide = ComponentProps<typeof TooltipContent>['side'];

/**
 * 简洁模式开关（原顶栏按钮，2026-12-19 挪到右侧栏底部「更多」按钮的正上方）。
 *
 * 默认显示**当前**状态；鼠标放上去 / 聚焦时换成「点了会切到哪个模式」的图标与文案
 * （完整模式 → 显示简洁模式，反之亦然）。两种模式下都必须渲染，否则切不回完整模式。
 */
export function SimpleModeToggleButton({
    className,
    side = 'left'
}: {
    className?: string;
    /** 悬停提示弹出的方向：右侧栏 rail 贴右缘，必须往左弹。 */
    side?: TooltipSide;
}) {
    const { t } = useTranslation();
    const simpleMode = usePreferencesStore((state) => state.simpleMode);
    const [hovered, setHovered] = useState(false);
    const simpleModeShown = hovered ? !simpleMode : simpleMode;
    const label = simpleModeShown
        ? t('app_menu.simple_mode')
        : t('app_menu.full_mode');
    const SimpleModeIcon = simpleModeShown ? Minimize2Icon : Maximize2Icon;

    const toggleSimpleMode = useCallback(() => {
        void setSimpleModePreference(!simpleMode).catch((error: unknown) => {
            console.warn('Failed to change the simple mode state:', error);
        });
    }, [simpleMode]);

    return (
        <HintTooltip label={label} side={side}>
            <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={label}
                aria-pressed={simpleMode}
                data-simple-mode={simpleMode ? 'true' : 'false'}
                className={cn(
                    'text-muted-foreground shrink-0',
                    simpleMode && STATUS_BAR_TOGGLE_ACTIVE,
                    className
                )}
                onClick={toggleSimpleMode}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onFocus={() => setHovered(true)}
                onBlur={() => setHovered(false)}
            >
                <SimpleModeIcon data-icon="icon" strokeWidth={1.7} />
            </Button>
        </HintTooltip>
    );
}
