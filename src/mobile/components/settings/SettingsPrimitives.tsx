import { ChevronDownIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

/**
 * 设置页的触屏行原语。
 *
 * - 分组卡：标题 + 圆角卡片 + 可选脚注；
 * - 开关行：整行可点（≥ 52px），开关轨道按触屏尺寸重画（48×28），
 *   不复用桌面 `Switch`（它的点击热区只有 32×18 + 伪元素外扩）；
 * - 值行 / 表单行：标签 + 内容。
 */

export function SettingsSection({
    title,
    children,
    footer
}: {
    title: string;
    children: ReactNode;
    footer?: ReactNode;
}) {
    return (
        <section className="flex flex-col gap-2">
            <h2 className="text-muted-foreground px-1 text-xs font-medium">
                {title}
            </h2>
            <div className="border-border bg-card overflow-hidden rounded-xl border">
                {children}
            </div>
            {footer ? (
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {footer}
                </p>
            ) : null}
        </section>
    );
}

export function SettingsRow({
    label,
    description,
    children,
    className
}: {
    label: string;
    description?: string;
    children?: ReactNode;
    className?: string;
}) {
    return (
        <div
            className={cn(
                'border-border flex min-h-13 flex-col gap-2 border-b px-4 py-3 last:border-b-0',
                className
            )}
        >
            <div className="flex flex-col gap-0.5">
                <span className="text-base">{label}</span>
                {description ? (
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        {description}
                    </span>
                ) : null}
            </div>
            {children}
        </div>
    );
}

export function SettingsValueRow({
    label,
    value
}: {
    label: string;
    value: string;
}) {
    return (
        <div className="border-border flex min-h-13 items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0">
            <span className="text-muted-foreground shrink-0 text-sm">
                {label}
            </span>
            <span className="min-w-0 truncate text-right text-base">
                {value}
            </span>
        </div>
    );
}

export function SettingsSwitchRow({
    label,
    description,
    checked,
    disabled = false,
    onCheckedChange
}: {
    label: string;
    description?: string;
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={() => onCheckedChange(!checked)}
            className="mobile-pressable border-border flex min-h-13 w-full items-center justify-between gap-4 border-b px-4 py-3 text-left last:border-b-0 disabled:opacity-50"
        >
            <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-base">{label}</span>
                {description ? (
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        {description}
                    </span>
                ) : null}
            </span>
            <span
                aria-hidden="true"
                className={cn(
                    'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                    checked ? 'bg-primary' : 'bg-input dark:bg-input/80'
                )}
            >
                <span
                    className={cn(
                        'absolute top-0.5 size-6 rounded-full transition-transform',
                        checked
                            ? 'bg-primary-foreground translate-x-5'
                            : 'bg-background dark:bg-foreground translate-x-0.5'
                    )}
                />
            </span>
        </button>
    );
}

/** 行内状态提示（保存成功 / 加载中 / 不带原始详情的失败）。 */
export function SettingsStatus({
    tone = 'muted',
    busy = false,
    children
}: {
    tone?: 'muted' | 'success' | 'error';
    busy?: boolean;
    children: ReactNode;
}) {
    return (
        <p
            className={cn(
                'flex items-center gap-2 px-1 text-xs leading-relaxed',
                tone === 'error'
                    ? 'text-destructive'
                    : tone === 'success'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-muted-foreground'
            )}
        >
            {busy ? <Spinner className="size-3.5" /> : null}
            {children}
        </p>
    );
}

/**
 * 失败提示：本地化主文案 + 可展开的原始详情。
 *
 * 后端原始错误串（`Tauri command failed: …`）不直接出现在界面里：
 * 整行是一个 ≥ 44px 的折叠按钮，点「查看详情」才显示原文，方便排查。
 * 没有详情时退化成一行普通错误文案。
 */
export function SettingsFailure({
    message,
    detail,
    tone = 'error'
}: {
    message?: string;
    detail?: string | null;
    tone?: 'error' | 'muted';
}) {
    const { t } = useTranslation('mobile');
    const [open, setOpen] = useState(false);
    const detailId = useId();
    const raw = String(detail ?? '').trim();

    if (!message && !raw) {
        return null;
    }

    const toneClassName =
        tone === 'error' ? 'text-destructive' : 'text-muted-foreground';

    if (!raw) {
        return (
            <p className={cn('px-1 text-xs leading-relaxed', toneClassName)}>
                {message}
            </p>
        );
    }

    return (
        <div className="flex flex-col gap-1">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={detailId}
                onClick={() => setOpen((value) => !value)}
                className={cn(
                    'flex min-h-11 w-full items-center justify-between gap-2 text-left text-xs leading-relaxed',
                    toneClassName
                )}
            >
                <span className="min-w-0">
                    {message ? <span>{message}</span> : null}
                    <span className={cn(message && 'ml-2 opacity-80')}>
                        {t(
                            open
                                ? 'settings.error_detail_hide'
                                : 'settings.error_detail_show'
                        )}
                    </span>
                </span>
                <ChevronDownIcon
                    className={cn(
                        'size-4 shrink-0 transition-transform',
                        open && 'rotate-180'
                    )}
                />
            </button>
            {open ? (
                <p
                    id={detailId}
                    className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words select-text"
                >
                    {raw}
                </p>
            ) : null}
        </div>
    );
}

/** 一组互斥的胶囊选项（语言 / 勿扰时长）。 */
export function SettingsChipGroup({
    options,
    value,
    disabled = false,
    onChange
}: {
    options: ReadonlyArray<{ value: string; label: string }>;
    value: string;
    disabled?: boolean;
    onChange: (value: string) => void;
}) {
    return (
        <div className="flex flex-wrap gap-2">
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    disabled={disabled}
                    onClick={() => onChange(option.value)}
                    className={cn(
                        'min-h-11 rounded-full border px-4 text-sm disabled:opacity-50',
                        value === option.value
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border text-foreground'
                    )}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
