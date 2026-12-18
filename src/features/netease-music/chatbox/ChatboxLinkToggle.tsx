// 顶栏右侧的「同步到 VRChat 聊天框」开关：一个图标按钮。
//
// 悬停提示说明当前状态；已打开时图标是网易云红；切换中显示小转圈；失败时在按钮下方显示一行
// 小字，3 秒后自动消失。环境不支持时按钮禁用。

import { MessageSquareTextIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { useNeteaseChatboxLink } from './useNeteaseChatboxLink';

/** 失败说明显示这么久就消失。 */
const ERROR_HINT_MS = 3000;

export function ChatboxLinkToggle() {
    const { t } = useTranslation();
    const { supported, linked, busy, error, setLinked } =
        useNeteaseChatboxLink();
    const [hint, setHint] = useState<string | null>(null);

    // 失败说明只显示几秒；下一次失败会重新计时
    useEffect(() => {
        if (!error) {
            return;
        }
        setHint(error);
        const timer = setTimeout(() => {
            setHint(null);
        }, ERROR_HINT_MS);
        return () => {
            clearTimeout(timer);
        };
    }, [error]);

    const label = !supported
        ? t('view.netease_client.chatbox_link_unsupported')
        : linked
          ? t('view.netease_client.chatbox_link_on')
          : t('view.netease_client.chatbox_link_off');

    return (
        <div className="relative flex items-center">
            <button
                type="button"
                data-testid="ne-chatbox-link-toggle"
                data-linked={linked ? 'true' : 'false'}
                aria-pressed={linked}
                aria-label={label}
                title={label}
                disabled={!supported || busy}
                className={cn(
                    'flex size-8 items-center justify-center rounded-full transition-colors disabled:pointer-events-none disabled:opacity-50',
                    linked
                        ? 'text-(--ne-accent) hover:bg-(--ne-accent-soft)'
                        : 'text-(--ne-text-2) hover:bg-(--ne-card-hover) hover:text-(--ne-text)'
                )}
                onClick={() => {
                    void setLinked(!linked);
                }}
            >
                {busy ? (
                    <Spinner className="size-4" />
                ) : (
                    <MessageSquareTextIcon className="size-4" />
                )}
            </button>
            {hint ? (
                <p
                    role="status"
                    data-testid="ne-chatbox-link-hint"
                    className="absolute top-full right-0 z-30 mt-1 w-max max-w-[220px] rounded-(--ne-radius-control) border border-(--ne-border) bg-(--ne-content) px-2 py-1 text-[11px] leading-snug text-(--ne-accent) shadow-(--ne-shadow-card)"
                >
                    {t(hint)}
                </p>
            ) : null}
        </div>
    );
}
