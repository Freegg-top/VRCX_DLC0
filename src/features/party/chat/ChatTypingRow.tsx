// 列表底部的「正在输入」：最多显示两个人的名字，三个人以上只报人数。

import { useTranslation } from 'react-i18next';

type ChatTypingRowProps = {
    names: readonly string[];
};

export function ChatTypingRow({ names }: ChatTypingRowProps) {
    const { t } = useTranslation();
    if (!names.length) {
        return null;
    }
    const label =
        names.length === 1
            ? t('view.channel.chat.typing_one', { name: names[0] })
            : names.length === 2
              ? t('view.channel.chat.typing_two', {
                    name1: names[0],
                    name2: names[1]
                })
              : t('view.channel.chat.typing_many', { count: names.length });
    return (
        <div
            data-testid="chat-typing"
            className="text-content-tertiary flex items-center gap-1.5 py-2 text-[11px]"
        >
            <span>{label}</span>
            <span className="inline-flex items-center gap-[3px]">
                <i className="size-[3px] rounded-full bg-current" />
                <i className="size-[3px] rounded-full bg-current opacity-65" />
                <i className="size-[3px] rounded-full bg-current opacity-35" />
            </span>
        </div>
    );
}
