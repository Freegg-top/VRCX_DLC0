import { useId, type InputHTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

type MobileTextFieldProps = {
    label: string;
    value: string;
    onChange: (value: string) => void;
    error?: string;
    hint?: string;
    className?: string;
} & Omit<
    InputHTMLAttributes<HTMLInputElement>,
    'onChange' | 'value' | 'className' | 'id'
>;

/**
 * 触屏输入框。
 *
 * - 高度 48px（≥ 44px 触控目标）；
 * - 字号固定 16px，避免安卓 / iOS 聚焦时自动放大页面；
 * - 不使用桌面 `Input`（它挂了右键菜单，移动端长按会与系统菜单打架）。
 */
export function MobileTextField({
    label,
    value,
    onChange,
    error,
    hint,
    className,
    ...inputProps
}: MobileTextFieldProps) {
    const inputId = useId();
    const errorId = `${inputId}-error`;

    return (
        <div className={cn('flex flex-col gap-1.5', className)}>
            <label
                htmlFor={inputId}
                className="text-muted-foreground text-sm font-medium"
            >
                {label}
            </label>
            <input
                {...inputProps}
                id={inputId}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className={cn(
                    'border-input bg-background text-foreground placeholder:text-muted-foreground h-12 w-full rounded-xl border px-3.5 text-base outline-none',
                    'focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-3',
                    'disabled:cursor-not-allowed disabled:opacity-50',
                    error && 'border-destructive'
                )}
            />
            {error ? (
                <p id={errorId} className="text-destructive text-sm">
                    {error}
                </p>
            ) : hint ? (
                <p className="text-muted-foreground text-xs">{hint}</p>
            ) : null}
        </div>
    );
}
