// 弹幕设置面板（仿 B 站网页播放器的「弹幕设置」）：开关、显示区域、字号、速度、
// 密度、透明度、屏蔽类型、屏蔽关键词。每一项改动都立刻生效并由父组件持久化。

import { XIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import { Input } from '@/ui/shadcn/input';
import { Slider } from '@/ui/shadcn/slider';
import { Switch } from '@/ui/shadcn/switch';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import {
    DANMAKU_AREA_OPTIONS,
    DANMAKU_DENSITY_OPTIONS,
    DANMAKU_FONT_SIZE_OPTIONS,
    DANMAKU_SPEED_OPTIONS,
    type DanmakuArea,
    type DanmakuDensity,
    type DanmakuFontSize,
    type DanmakuSettings as DanmakuSettingsValue,
    type DanmakuSpeed
} from './danmakuEngine';
import { normalizeDanmakuKeywords } from './playerSettings';

export type DanmakuSettingsProps = {
    settings: DanmakuSettingsValue;
    onChange: (patch: Partial<DanmakuSettingsValue>) => void;
    loading?: boolean;
    failed?: boolean;
    onReload?: () => void;
};

function SettingRow({
    label,
    children
}: {
    label: string;
    children: ReactNode;
}) {
    return (
        <div className="flex min-h-7 items-center gap-2">
            <span className="text-muted-foreground w-16 shrink-0 text-xs">
                {label}
            </span>
            <div className="flex min-w-0 flex-1 items-center">{children}</div>
        </div>
    );
}

function Segmented<T extends string>({
    label,
    value,
    options,
    onChange,
    testId
}: {
    label: string;
    value: T;
    options: ReadonlyArray<{ value: T; label: string }>;
    onChange: (value: T) => void;
    testId: string;
}) {
    return (
        <ToggleGroup
            aria-label={label}
            value={[value]}
            onValueChange={(next) => {
                // 再点一次已选中的项会把选中清空；分段控件不允许「不选」。
                const picked = next[0];
                if (picked !== undefined) {
                    onChange(picked as T);
                }
            }}
            className="flex-wrap"
            data-testid={testId}
        >
            {options.map((option) => (
                <ToggleGroupItem
                    key={option.value}
                    value={option.value}
                    className="data-pressed:bg-accent data-pressed:text-accent-foreground text-muted-foreground h-7 min-w-0 rounded-md px-2 text-xs"
                >
                    {option.label}
                </ToggleGroupItem>
            ))}
        </ToggleGroup>
    );
}

function BlockChip({
    id,
    checked,
    label,
    onChange
}: {
    id: string;
    checked: boolean;
    label: string;
    onChange: (checked: boolean) => void;
}) {
    return (
        <label
            htmlFor={id}
            className={cn(
                'hover:bg-accent inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-xs transition-colors',
                checked ? 'text-foreground' : 'text-muted-foreground'
            )}
        >
            <Checkbox
                id={id}
                checked={checked}
                onCheckedChange={(next) => onChange(next)}
            />
            {label}
        </label>
    );
}

export function DanmakuSettings({
    settings,
    onChange,
    loading = false,
    failed = false,
    onReload
}: DanmakuSettingsProps) {
    const { t } = useTranslation();
    const [keyword, setKeyword] = useState('');

    const addKeyword = () => {
        const trimmed = keyword.trim();
        if (trimmed === '') {
            return;
        }
        onChange({
            keywords: normalizeDanmakuKeywords([...settings.keywords, trimmed])
        });
        setKeyword('');
    };

    const removeKeyword = (target: string) => {
        onChange({
            keywords: settings.keywords.filter((word) => word !== target)
        });
    };

    const areaOptions = DANMAKU_AREA_OPTIONS.map((value: DanmakuArea) => ({
        value,
        label: t(`view.mini_bili.player_danmaku_area_${value}`)
    }));
    const fontOptions = DANMAKU_FONT_SIZE_OPTIONS.map(
        (value: DanmakuFontSize) => ({
            value,
            label: t(`view.mini_bili.player_danmaku_font_${value}`)
        })
    );
    const speedOptions = DANMAKU_SPEED_OPTIONS.map((value: DanmakuSpeed) => ({
        value,
        label: t(`view.mini_bili.player_danmaku_speed_${value}`)
    }));
    const densityOptions = DANMAKU_DENSITY_OPTIONS.map(
        (value: DanmakuDensity) => ({
            value,
            label: t(`view.mini_bili.player_danmaku_density_${value}`)
        })
    );

    return (
        <div
            className="flex flex-col gap-2 p-3"
            data-testid="bili-danmaku-settings"
        >
            <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                    {t('view.mini_bili.player_danmaku_settings')}
                </p>
                {failed ? (
                    <button
                        type="button"
                        className="text-destructive hover:text-destructive/80 text-xs"
                        onClick={onReload}
                        data-testid="bili-danmaku-reload"
                    >
                        {t('view.mini_bili.player_danmaku_load_failed')}
                        {' · '}
                        {t('view.mini_bili.player_danmaku_reload')}
                    </button>
                ) : loading ? (
                    <span className="text-muted-foreground text-xs">
                        {t('view.mini_bili.player_danmaku_loading')}
                    </span>
                ) : null}
            </div>

            <SettingRow label={t('view.mini_bili.player_danmaku_switch')}>
                <Switch
                    checked={settings.enabled}
                    onCheckedChange={(checked) =>
                        onChange({ enabled: checked })
                    }
                    aria-label={t('view.mini_bili.player_danmaku_switch')}
                    data-testid="bili-danmaku-switch"
                />
            </SettingRow>

            <SettingRow label={t('view.mini_bili.player_danmaku_area')}>
                <Segmented
                    label={t('view.mini_bili.player_danmaku_area')}
                    value={settings.area}
                    options={areaOptions}
                    onChange={(area) => onChange({ area })}
                    testId="bili-danmaku-area"
                />
            </SettingRow>

            <SettingRow label={t('view.mini_bili.player_danmaku_font_size')}>
                <Segmented
                    label={t('view.mini_bili.player_danmaku_font_size')}
                    value={settings.fontSize}
                    options={fontOptions}
                    onChange={(fontSize) => onChange({ fontSize })}
                    testId="bili-danmaku-font"
                />
            </SettingRow>

            <SettingRow label={t('view.mini_bili.player_danmaku_speed')}>
                <Segmented
                    label={t('view.mini_bili.player_danmaku_speed')}
                    value={settings.speed}
                    options={speedOptions}
                    onChange={(speed) => onChange({ speed })}
                    testId="bili-danmaku-speed"
                />
            </SettingRow>

            <SettingRow label={t('view.mini_bili.player_danmaku_density')}>
                <Segmented
                    label={t('view.mini_bili.player_danmaku_density')}
                    value={settings.density}
                    options={densityOptions}
                    onChange={(density) => onChange({ density })}
                    testId="bili-danmaku-density"
                />
            </SettingRow>

            <SettingRow label={t('view.mini_bili.player_danmaku_opacity')}>
                <Slider
                    className="flex-1"
                    value={[settings.opacity]}
                    min={0}
                    max={100}
                    step={1}
                    onValueChange={(next) =>
                        onChange({
                            opacity: Array.isArray(next) ? next[0] : next
                        })
                    }
                    aria-label={t('view.mini_bili.player_danmaku_opacity')}
                    data-testid="bili-danmaku-opacity"
                />
                <span className="text-muted-foreground w-8 shrink-0 text-right text-xs tabular-nums">
                    {settings.opacity}
                </span>
            </SettingRow>

            <SettingRow label={t('view.mini_bili.player_danmaku_block_types')}>
                <div className="flex flex-wrap">
                    <BlockChip
                        id="bili-danmaku-block-scroll"
                        checked={settings.blockScroll}
                        label={t('view.mini_bili.player_danmaku_block_scroll')}
                        onChange={(blockScroll) => onChange({ blockScroll })}
                    />
                    <BlockChip
                        id="bili-danmaku-block-top"
                        checked={settings.blockTop}
                        label={t('view.mini_bili.player_danmaku_block_top')}
                        onChange={(blockTop) => onChange({ blockTop })}
                    />
                    <BlockChip
                        id="bili-danmaku-block-bottom"
                        checked={settings.blockBottom}
                        label={t('view.mini_bili.player_danmaku_block_bottom')}
                        onChange={(blockBottom) => onChange({ blockBottom })}
                    />
                    <BlockChip
                        id="bili-danmaku-block-color"
                        checked={settings.blockColor}
                        label={t('view.mini_bili.player_danmaku_block_color')}
                        onChange={(blockColor) => onChange({ blockColor })}
                    />
                </div>
            </SettingRow>

            <div className="flex flex-col gap-1.5">
                <span className="text-muted-foreground text-xs">
                    {t('view.mini_bili.player_danmaku_keywords')}
                </span>
                {settings.keywords.length > 0 ? (
                    <ul
                        className="flex flex-wrap gap-1"
                        data-testid="bili-danmaku-keywords"
                    >
                        {settings.keywords.map((word) => (
                            <li
                                key={word}
                                className="bg-muted flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs"
                            >
                                <span className="max-w-32 truncate">
                                    {word}
                                </span>
                                <button
                                    type="button"
                                    className="text-muted-foreground hover:text-foreground rounded-sm p-0.5"
                                    aria-label={t(
                                        'view.mini_bili.player_danmaku_keyword_remove',
                                        { keyword: word }
                                    )}
                                    onClick={() => removeKeyword(word)}
                                >
                                    <XIcon className="size-3" />
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
                <div className="flex items-center gap-1.5">
                    <Input
                        className="h-7 flex-1"
                        value={keyword}
                        placeholder={t(
                            'view.mini_bili.player_danmaku_keyword_placeholder'
                        )}
                        aria-label={t('view.mini_bili.player_danmaku_keywords')}
                        onChange={(event) => setKeyword(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                addKeyword();
                            }
                        }}
                        data-testid="bili-danmaku-keyword-input"
                    />
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={keyword.trim() === ''}
                        onClick={addKeyword}
                        data-testid="bili-danmaku-keyword-add"
                    >
                        {t('view.mini_bili.player_danmaku_keyword_add')}
                    </Button>
                </div>
            </div>
        </div>
    );
}
