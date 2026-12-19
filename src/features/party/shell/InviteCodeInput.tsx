// 邀请码输入：六个单字格并排组成一个整体控件，直接在格子里输入。
//
// 外层容器沿用项目 `Input` 组件的边框 / 圆角 / 聚焦环，每一格是同一个 `Input`
// 去掉自己的边框与圆角（格子之间用细分隔线）。行为按「验证码」的习惯处理：
//   - 输入一个字符后光标跳到下一格；格子里已有字符时整格选中，输入即替换；
//   - 退格：当前格有字符就清掉当前格；当前格为空就跳回上一格并删掉上一格；
//   - 粘贴：从第一格开始填，填满后光标落在最后一格；
//   - 只收字母和数字，统一转成大写；
//   - 左右方向键在格子之间移动；点哪一格就聚焦哪一格。

import { useRef } from 'react';
import type { ChangeEvent, ClipboardEvent, KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Input } from '@/ui/shadcn/input';

/** 邀请码位数。 */
export const INVITE_CODE_LENGTH = 6;

/** 只留字母数字、转大写、截到 6 位。 */
export function normalizeInviteCode(value: string): string {
    return value
        .replace(/[^0-9A-Za-z]/g, '')
        .toUpperCase()
        .slice(0, INVITE_CODE_LENGTH);
}

/** 这次输入真正新增的字符：整格选中时输入会替换原字符，否则接在原字符前后。 */
function typedText(raw: string, previous: string): string {
    if (!previous || raw.length <= previous.length) {
        return raw;
    }
    if (raw.startsWith(previous)) {
        return raw.slice(previous.length);
    }
    if (raw.endsWith(previous)) {
        return raw.slice(0, raw.length - previous.length);
    }
    return raw;
}

export function InviteCodeInput({
    value,
    onChange,
    onSubmit,
    className
}: {
    /** 六个格子里的字符，空格是空串。 */
    value: readonly string[];
    onChange: (next: string[]) => void;
    /** 回车。 */
    onSubmit?: () => void;
    className?: string;
}) {
    const { t } = useTranslation();
    const cellsRef = useRef<(HTMLInputElement | null)[]>([]);
    // 输入法组合期间不跳格、不改值：否则拼音打到一半就被挪到下一格去了。
    const composingRef = useRef(false);

    function focusCell(index: number) {
        const cell =
            cellsRef.current[
                Math.min(Math.max(index, 0), INVITE_CODE_LENGTH - 1)
            ];
        if (!cell) {
            return;
        }
        cell.focus();
        cell.select();
    }

    /** 从第 index 格开始填入文字，光标落在最后一个填进去的字符之后。 */
    function fillFrom(index: number, text: string) {
        const chars = normalizeInviteCode(text);
        if (!chars) {
            return;
        }
        const next = [...value];
        for (
            let offset = 0;
            offset < chars.length && index + offset < next.length;
            offset += 1
        ) {
            next[index + offset] = chars[offset];
        }
        onChange(next);
        focusCell(index + chars.length);
    }

    function handleChange(index: number, raw: string) {
        const previous = value[index];
        const typed = normalizeInviteCode(typedText(raw, previous));
        if (!typed) {
            // 只剩非法字符（空格、符号）或被删空：清掉这一格。
            if (raw !== previous) {
                const next = [...value];
                next[index] = '';
                onChange(next);
            }
            return;
        }
        fillFrom(index, typed);
    }

    function handleKeyDown(
        index: number,
        event: KeyboardEvent<HTMLInputElement>
    ) {
        if (composingRef.current || event.nativeEvent.isComposing) {
            return;
        }
        switch (event.key) {
            case 'Backspace': {
                event.preventDefault();
                const next = [...value];
                if (next[index]) {
                    next[index] = '';
                    onChange(next);
                } else if (index > 0) {
                    next[index - 1] = '';
                    onChange(next);
                    focusCell(index - 1);
                }
                return;
            }
            case 'ArrowLeft':
                event.preventDefault();
                focusCell(index - 1);
                return;
            case 'ArrowRight':
                event.preventDefault();
                focusCell(index + 1);
                return;
            case 'Enter':
                event.preventDefault();
                onSubmit?.();
                return;
            default:
                return;
        }
    }

    function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
        // 邀请码是一个整体：不管光标在哪一格，粘贴都从第一格开始填。
        event.preventDefault();
        fillFrom(0, event.clipboardData.getData('text'));
    }

    return (
        <div
            role="group"
            aria-label={t('view.channel.shell.join_placeholder')}
            data-testid="channel-join-code"
            className={cn(
                'border-input dark:bg-input/30 flex h-9 w-full overflow-hidden rounded-lg border bg-transparent transition-colors',
                'focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-3',
                className
            )}
        >
            {value.map((char, index) => (
                <Input
                    key={index}
                    ref={(node) => {
                        cellsRef.current[index] = node;
                    }}
                    value={char}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-label={t('view.channel.shell.join_code_digit', {
                        index: index + 1
                    })}
                    data-testid={`channel-join-code-${index}`}
                    // 分隔线就是格子自己的左边框（第一格没有）。这里不用容器的
                    // `divide-x`：它被 Tailwind 包在 `:where()` 里，特异性为 0，
                    // 压不过 `Input` 自带的边框类。
                    className="border-input focus-visible:border-input h-full min-w-0 flex-1 rounded-none border-0 border-l bg-transparent px-0 text-center font-mono text-sm font-medium first:border-l-0 focus-visible:ring-0 md:text-sm dark:bg-transparent"
                    onChange={(event: ChangeEvent<HTMLInputElement>) => {
                        if (!composingRef.current) {
                            handleChange(index, event.target.value);
                        }
                    }}
                    onKeyDown={(event) => handleKeyDown(index, event)}
                    onPaste={handlePaste}
                    onFocus={(event) => event.currentTarget.select()}
                    onClick={(event) => event.currentTarget.select()}
                    onCompositionStart={() => {
                        composingRef.current = true;
                    }}
                    onCompositionEnd={(event) => {
                        composingRef.current = false;
                        handleChange(index, event.currentTarget.value);
                    }}
                />
            ))}
        </div>
    );
}
