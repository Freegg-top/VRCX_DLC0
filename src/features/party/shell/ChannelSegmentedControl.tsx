// 频道侧栏用的分段控件（两段 / 三段的小开关）。
//
// 观感对齐网易云页面共用的 `SegmentedControl`（胶囊底板 + 选中段填强调色 + 白字），
// 配色换成频道自己的设计变量（`channelTheme.ts`）。这里自己实现一份，频道界面不跨目录
// 引用网易云的组件。
//
// 侧栏只有 232px 宽，两段文字在部分语言里要折成两行，所以每段是「至少 28px 高、
// 内容多了自己长高」，两段始终等高。

import { cn } from '@/lib/utils';

export type ChannelSegmentedOption<T extends string> = {
    value: T;
    label: string;
};

export function ChannelSegmentedControl<T extends string>({
    value,
    options,
    onChange,
    disabled = false,
    ariaLabel,
    testIdPrefix = 'channel-segment',
    className
}: {
    value: T;
    options: readonly ChannelSegmentedOption<T>[];
    /** 点到没选中的那一段时调用；点已选中的那一段什么都不做。 */
    onChange: (value: T) => void;
    disabled?: boolean;
    ariaLabel?: string;
    /** 每段的 `data-testid` = `<前缀>-<value>`。 */
    testIdPrefix?: string;
    className?: string;
}) {
    return (
        <div
            role="tablist"
            aria-label={ariaLabel}
            className={cn(
                'flex items-stretch gap-0.5 rounded-full bg-(--ch-fill) p-0.5',
                className
            )}
        >
            {options.map((option) => {
                const selected = option.value === value;
                return (
                    <button
                        key={option.value}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        disabled={disabled}
                        data-testid={`${testIdPrefix}-${option.value}`}
                        className={cn(
                            'flex min-h-7 min-w-0 flex-1 items-center justify-center rounded-full px-1.5 py-1 text-center text-[12px] leading-[1.25] text-balance break-words transition-colors disabled:pointer-events-none disabled:opacity-50',
                            selected
                                ? 'bg-(--ch-blue) font-medium text-white'
                                : 'text-(--ch-text-3) hover:text-(--ch-text)'
                        )}
                        onClick={() => {
                            if (selected) {
                                return;
                            }
                            onChange(option.value);
                        }}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
}
