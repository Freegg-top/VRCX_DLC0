// 还没进频道时的那张状态卡：正在核实 / 正在加入 / 还没有频道 / 出错了。
//
// 纯展示组件：标题、说明、进度、错误、主按钮都由频道页算好传进来。

import { HashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FadeInImage } from '@/components/media/FadeInImage';
import { Spinner } from '@/ui/shadcn/spinner';

export function GroupChannelStateCard({
    title,
    iconUrl,
    message,
    busyLabel,
    error,
    primaryLabel,
    primaryDisabled = false,
    onPrimary,
    onBack
}: {
    title: string;
    iconUrl: string | null;
    message: string | null;
    busyLabel: string | null;
    error: string | null;
    primaryLabel: string | null;
    primaryDisabled?: boolean;
    onPrimary: (() => void) | null;
    onBack: () => void;
}) {
    const { t } = useTranslation();
    return (
        <div
            className="flex min-h-0 flex-1 items-center justify-center p-6"
            data-testid="group-channel-state"
        >
            <div className="border-stroke-default bg-surface-raised w-[420px] max-w-full rounded-[12px] border px-6 py-5 text-center">
                <div className="bg-foreground/[.06] mx-auto mb-3 flex size-12 items-center justify-center overflow-hidden rounded-[12px]">
                    {iconUrl ? (
                        <FadeInImage
                            src={iconUrl}
                            alt=""
                            className="size-full object-cover"
                            fallback={
                                <HashIcon className="text-content-tertiary size-6" />
                            }
                        />
                    ) : (
                        <HashIcon className="text-content-tertiary size-6" />
                    )}
                </div>
                <h2 className="text-foreground truncate text-[16px] font-semibold">
                    {title}
                </h2>
                {message ? (
                    <p className="text-content-secondary mt-1 text-[12px] leading-[1.6]">
                        {message}
                    </p>
                ) : null}
                {busyLabel ? (
                    <div
                        className="text-content-secondary mt-3 flex items-center justify-center gap-2 text-[12px]"
                        data-testid="group-channel-progress"
                    >
                        <Spinner className="size-3.5" />
                        {busyLabel}
                    </div>
                ) : null}
                {error ? (
                    <p
                        className="mt-3 text-[12px] leading-[1.6] text-[#ec4141]"
                        data-testid="group-channel-error"
                    >
                        {error}
                    </p>
                ) : null}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {primaryLabel && onPrimary ? (
                        <button
                            type="button"
                            data-testid="group-channel-primary"
                            disabled={primaryDisabled || Boolean(busyLabel)}
                            onClick={onPrimary}
                            className="h-8 rounded-[8px] bg-[#4f8cff] px-4 text-[13px] font-medium text-white transition-opacity hover:bg-[#4f8cff]/90 disabled:opacity-50"
                        >
                            {primaryLabel}
                        </button>
                    ) : null}
                    <button
                        type="button"
                        data-testid="group-channel-back"
                        onClick={onBack}
                        className="border-stroke-default text-content-secondary hover:bg-foreground/[.06] hover:text-foreground h-8 rounded-[8px] border px-4 text-[13px] transition-colors"
                    >
                        {t('view.channel_group.state.back')}
                    </button>
                </div>
            </div>
        </div>
    );
}
