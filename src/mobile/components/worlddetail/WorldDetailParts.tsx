import {
    ChevronRightIcon,
    GlobeIcon,
    Loader2Icon,
    ServerOffIcon
} from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { SettingsFailure } from '../settings/SettingsPrimitives';

/**
 * 世界详情 / 房间详情页的共用触屏原语。
 *
 * 口径：
 * - 颜色只用主题 token（`bg-card` / `text-muted-foreground` / `border-border` …）；
 * - 触控目标 ≥ 44px（按钮 `min-h-11`）；图标用 lucide 细线条；
 * - 列表 / 卡片单列，底部抽屉做二次确认与「长按复制」兜底；
 * - 失败提示复用 `SettingsFailure`（本地化主文案 + 可展开原始详情）。
 */

/* ------------------------------------------------------------------ */
/* 状态                                                                 */
/* ------------------------------------------------------------------ */

export function WorldLoading({ labelKey }: { labelKey: string }) {
    const { t } = useTranslation('mobile');
    return (
        <div className="text-muted-foreground flex flex-1 items-center justify-center gap-2 px-6 py-10">
            <Spinner className="size-5" />
            <p className="text-sm">{t(labelKey)}</p>
        </div>
    );
}

export function WorldHostUnavailable() {
    const { t } = useTranslation('mobile');
    return (
        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <ServerOffIcon className="size-6" />
            <p className="text-foreground text-sm font-medium">
                {t('worlddetail.host_unavailable')}
            </p>
            <p className="max-w-sm text-xs leading-relaxed">
                {t('worlddetail.host_unavailable_hint')}
            </p>
        </div>
    );
}

/** 整页失败态：本地化主文案 + 可展开原始详情 + 重试。 */
export function WorldErrorState({
    messageKey,
    error,
    onRetry
}: {
    messageKey: string;
    error: string | null;
    onRetry: () => void;
}) {
    const { t } = useTranslation('mobile');
    return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
            <GlobeIcon className="text-muted-foreground size-7" />
            <SettingsFailure message={t(messageKey)} detail={error} />
            <button
                type="button"
                onClick={onRetry}
                className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
            >
                {t('common.retry')}
            </button>
        </div>
    );
}

/** 空态 / 提示态（没有世界 id、位置不是具体房间等）。 */
export function WorldNoticeState({
    titleKey,
    hintKey
}: {
    titleKey: string;
    hintKey?: string;
}) {
    const { t } = useTranslation('mobile');
    return (
        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <GlobeIcon className="size-7" />
            <h2 className="text-foreground text-base font-semibold">
                {t(titleKey)}
            </h2>
            {hintKey ? (
                <p className="max-w-sm text-sm leading-relaxed">{t(hintKey)}</p>
            ) : null}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* 卡片 / 行                                                            */
/* ------------------------------------------------------------------ */

export function WorldSectionCard({
    title,
    children,
    action
}: {
    title?: string;
    children: ReactNode;
    action?: ReactNode;
}) {
    return (
        <section className="flex flex-col gap-2">
            {title ? (
                <div className="flex items-center justify-between gap-2 px-1">
                    <h2 className="text-muted-foreground text-xs font-medium">
                        {title}
                    </h2>
                    {action}
                </div>
            ) : null}
            <div className="border-border bg-card overflow-hidden rounded-xl border">
                {children}
            </div>
        </section>
    );
}

export function WorldFactRow({
    label,
    value,
    children
}: {
    label: string;
    value?: string;
    children?: ReactNode;
}) {
    if (!value && !children) {
        return null;
    }
    return (
        <div className="border-border flex min-h-12 items-start justify-between gap-3 border-b px-4 py-2.5 last:border-b-0">
            <span className="text-muted-foreground shrink-0 text-sm">
                {label}
            </span>
            {children ?? (
                <span className="min-w-0 text-right text-sm break-words">
                    {value}
                </span>
            )}
        </div>
    );
}

export function WorldChip({
    children,
    tone = 'muted'
}: {
    children: ReactNode;
    tone?: 'muted' | 'primary' | 'danger';
}) {
    return (
        <span
            className={cn(
                'inline-flex items-center rounded-full border px-2 py-0.5 text-xs',
                tone === 'primary'
                    ? 'border-primary/40 text-primary'
                    : tone === 'danger'
                      ? 'border-destructive/40 text-destructive'
                      : 'border-border text-muted-foreground'
            )}
        >
            {children}
        </span>
    );
}

/** 热度 / 知名度（桌面 `WorldRailMeter`）：0–10 的进度条。 */
export function WorldMeter({
    label,
    value
}: {
    label: string;
    value: number | undefined;
}) {
    if (!value) {
        return null;
    }
    const score = Math.min(10, Math.max(0, value));
    return (
        <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="text-muted-foreground w-16 shrink-0 truncate">
                {label}
            </span>
            <span className="bg-muted relative h-1.5 min-w-8 flex-1 overflow-hidden rounded-full">
                <span
                    className="bg-primary absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${score * 10}%` }}
                />
            </span>
            <span className="text-muted-foreground shrink-0 tabular-nums">
                {score}/10
            </span>
        </div>
    );
}

export function WorldStat({
    label,
    value,
    detail
}: {
    label: string;
    value: string;
    detail?: string;
}) {
    if (!value) {
        return null;
    }
    return (
        <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-base font-medium tabular-nums">
                {value}
            </span>
            <span className="text-muted-foreground truncate text-xs">
                {label}
            </span>
            {detail ? (
                <span className="text-muted-foreground truncate text-[11px]">
                    {detail}
                </span>
            ) : null}
        </div>
    );
}

/** 可点击的事实行（复制 / 打开链接），整行 ≥ 44px。 */
export function WorldActionRow({
    label,
    value,
    actionLabel,
    onAction
}: {
    label: string;
    value: string;
    actionLabel: string;
    onAction: () => void;
}) {
    return (
        <button
            type="button"
            aria-label={actionLabel}
            onClick={onAction}
            className="mobile-pressable border-border flex min-h-12 w-full items-center justify-between gap-3 border-b px-4 py-2.5 text-left last:border-b-0"
        >
            <span className="text-muted-foreground shrink-0 text-sm">
                {label}
            </span>
            <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-sm">{value}</span>
                <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
            </span>
        </button>
    );
}

/* ------------------------------------------------------------------ */
/* 动作反馈                                                             */
/* ------------------------------------------------------------------ */

/** 进行中 / 成功 / 失败（失败带可展开的原始详情）。 */
export function WorldActionStatus({
    running,
    runningKey,
    successKey,
    successText,
    errorKey,
    error
}: {
    running: string | null;
    runningKey?: string;
    successKey: string | null;
    successText?: string | null;
    errorKey: string | null;
    error: string | null;
}) {
    const { t } = useTranslation('mobile');

    if (running) {
        return (
            <p
                role="status"
                className="text-muted-foreground border-border flex items-center gap-2 border-b px-4 py-2 text-xs"
            >
                <Loader2Icon className="size-3.5 animate-spin" />
                {t(runningKey ?? 'worlddetail.action_running')}
            </p>
        );
    }
    if (errorKey) {
        return (
            <div className="border-border border-b px-4 py-2">
                <SettingsFailure message={t(errorKey)} detail={error} />
            </div>
        );
    }
    if (successText || successKey) {
        return (
            <p
                role="status"
                className="border-border border-b px-4 py-2 text-xs text-emerald-600 dark:text-emerald-400"
            >
                {successText ?? t(successKey ?? '')}
            </p>
        );
    }
    return null;
}

/* ------------------------------------------------------------------ */
/* 底部抽屉                                                             */
/* ------------------------------------------------------------------ */

function SheetShell({
    title,
    description,
    children,
    onClose,
    closeLabel
}: {
    title: string;
    description?: string;
    children: ReactNode;
    onClose: () => void;
    closeLabel: string;
}) {
    const titleId = useId();
    const descriptionId = useId();

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            className="fixed inset-0 z-50 flex flex-col justify-end"
        >
            <button
                type="button"
                aria-label={closeLabel}
                onClick={onClose}
                className="absolute inset-0 bg-black/40"
            />
            <div
                className="bg-background border-border relative z-10 flex flex-col gap-3 rounded-t-2xl border-t px-4 pt-4 shadow-lg"
                style={{
                    paddingBottom: 'calc(var(--mobile-safe-bottom) + 1rem)'
                }}
            >
                <h2 id={titleId} className="text-base font-semibold">
                    {title}
                </h2>
                {description ? (
                    <p
                        id={descriptionId}
                        className="text-muted-foreground text-sm leading-relaxed"
                    >
                        {description}
                    </p>
                ) : null}
                {children}
            </div>
        </div>
    );
}

/** 二次确认（自我邀请这类会真的给账号发通知的动作必须先过这一关）。 */
export function WorldConfirmSheet({
    open,
    title,
    description,
    confirmLabel,
    busy = false,
    onConfirm,
    onClose
}: {
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    busy?: boolean;
    onConfirm: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    if (!open) {
        return null;
    }
    return (
        <SheetShell
            title={title}
            description={description}
            onClose={onClose}
            closeLabel={t('common.close')}
        >
            <div className="flex flex-col gap-2">
                <button
                    type="button"
                    disabled={busy}
                    onClick={onConfirm}
                    className="mobile-pressable bg-primary text-primary-foreground min-h-11 rounded-full px-4 text-sm font-medium disabled:opacity-50"
                >
                    {busy ? (
                        <span className="flex items-center justify-center gap-2">
                            <Loader2Icon className="size-4 animate-spin" />
                            {confirmLabel}
                        </span>
                    ) : (
                        confirmLabel
                    )}
                </button>
                <button
                    type="button"
                    onClick={onClose}
                    className="border-border min-h-11 rounded-full border px-4 text-sm"
                >
                    {t('common.cancel')}
                </button>
            </div>
        </SheetShell>
    );
}

/**
 * 剪贴板兜底：环境不允许直接写入剪贴板时，把文本显示出来供长按复制。
 *
 * 文本区显式 `select-text`（页面默认 `user-select: none`），长按即可选中。
 */
export function CopyTextSheet({
    text,
    label,
    open,
    onClose
}: {
    text: string;
    label: string;
    open: boolean;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    if (!open || !text) {
        return null;
    }
    return (
        <SheetShell
            title={t('worlddetail.copy_sheet_title')}
            description={t('worlddetail.copy_sheet_hint')}
            onClose={onClose}
            closeLabel={t('common.close')}
        >
            <p className="text-muted-foreground text-xs">{label}</p>
            <p className="bg-muted/50 max-h-40 overflow-auto rounded-lg px-3 py-2 text-sm leading-relaxed break-all select-text">
                {text}
            </p>
            <button
                type="button"
                onClick={onClose}
                className="border-border min-h-11 rounded-full border px-4 text-sm"
            >
                {t('common.close')}
            </button>
        </SheetShell>
    );
}

/* ------------------------------------------------------------------ */
/* 本地备注                                                             */
/* ------------------------------------------------------------------ */

export function WorldMemoCard({
    memo,
    loading,
    saving,
    onSave
}: {
    memo: string;
    loading: boolean;
    saving: boolean;
    onSave: (memo: string) => void;
}) {
    const { t } = useTranslation('mobile');
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(memo);
    const textareaId = useId();

    // 备注被外部刷新 / 保存后同步草稿（编辑中不动用户输入）。
    useEffect(() => {
        if (!editing) {
            setDraft(memo);
        }
    }, [editing, memo]);

    return (
        <WorldSectionCard title={t('worlddetail.memo')}>
            {editing ? (
                <div className="flex flex-col gap-2 px-4 py-3">
                    <label className="sr-only" htmlFor={textareaId}>
                        {t('worlddetail.memo')}
                    </label>
                    <textarea
                        id={textareaId}
                        value={draft}
                        rows={4}
                        placeholder={t('worlddetail.memo_placeholder')}
                        onChange={(event) => setDraft(event.target.value)}
                        className="border-border bg-background min-h-24 w-full rounded-lg border px-3 py-2 text-sm leading-relaxed"
                    />
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                                onSave(draft);
                                setEditing(false);
                            }}
                            className="mobile-pressable bg-primary text-primary-foreground min-h-11 rounded-full px-4 text-sm font-medium disabled:opacity-50"
                        >
                            {t('worlddetail.memo_save')}
                        </button>
                        <button
                            type="button"
                            disabled={saving || !draft}
                            onClick={() => {
                                setDraft('');
                                onSave('');
                                setEditing(false);
                            }}
                            className="border-border min-h-11 rounded-full border px-4 text-sm disabled:opacity-50"
                        >
                            {t('worlddetail.memo_clear')}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setDraft(memo);
                                setEditing(false);
                            }}
                            className="border-border min-h-11 rounded-full border px-4 text-sm"
                        >
                            {t('common.cancel')}
                        </button>
                    </div>
                </div>
            ) : (
                <button
                    type="button"
                    aria-label={t('worlddetail.memo_edit')}
                    onClick={() => setEditing(true)}
                    className="mobile-pressable flex min-h-13 w-full flex-col gap-1 px-4 py-3 text-left"
                >
                    {loading ? (
                        <span className="text-muted-foreground flex items-center gap-2 text-sm">
                            <Loader2Icon className="size-3.5 animate-spin" />
                            {t('worlddetail.memo_loading')}
                        </span>
                    ) : memo ? (
                        <span className="text-sm leading-relaxed whitespace-pre-wrap">
                            {memo}
                        </span>
                    ) : (
                        <span className="text-muted-foreground text-sm">
                            {t('worlddetail.memo_placeholder')}
                        </span>
                    )}
                </button>
            )}
        </WorldSectionCard>
    );
}
