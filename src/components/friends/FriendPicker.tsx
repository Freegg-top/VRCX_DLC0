import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { ToolbarSearch } from '@/components/layout/ToolbarControls';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';
import { ScrollArea } from '@/ui/shadcn/scroll-area';

/** 好友选择器选项：展示名 + 可选头像。 */
export type FriendPickerOption = {
    userId: string;
    label: string;
    avatarUrl?: string | null;
};

/** 按展示名或用户 ID 模糊匹配（好友的模型/好友的世界两个页面共用）。 */
export function filterFriendPickerOptions(
    options: readonly FriendPickerOption[],
    query: string
): FriendPickerOption[] {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
        return [...options];
    }
    return options.filter(
        (option) =>
            option.label.toLowerCase().includes(normalized) ||
            option.userId.toLowerCase().includes(normalized)
    );
}

/**
 * 带搜索的好友选择器（Popover + 搜索框 + 滚动列表）。
 *
 * 「好友的模型」与「好友的世界」共用：两个页面原先各有一个选择器
 * （一个无搜索的 Select、一个 Popover），这里统一成同一个带搜索的实现。
 * 打开时由 Popover 默认把焦点交给首个可聚焦元素（搜索框）。
 */
export function FriendPicker({
    options,
    value,
    onValueChange,
    placeholder,
    emptyText,
    disabled = false,
    className
}: {
    options: readonly FriendPickerOption[];
    value: string;
    onValueChange: (userId: string) => void;
    placeholder: string;
    emptyText: string;
    disabled?: boolean;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const filteredOptions = useMemo(
        () => filterFriendPickerOptions(options, query),
        [options, query]
    );
    const selectedLabel = useMemo(
        () => options.find((option) => option.userId === value)?.label ?? '',
        [options, value]
    );

    // 关闭后清空查询词，下次打开回到完整列表。
    useEffect(() => {
        if (!open) {
            setQuery('');
        }
    }, [open]);

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="outline"
                        className={cn('w-72 justify-between', className)}
                        disabled={disabled || (!options.length && !open)}
                    >
                        <span className="min-w-0 flex-1 truncate text-left">
                            {selectedLabel || placeholder}
                        </span>
                        <ChevronDownIcon
                            data-icon="inline-end"
                            className="text-muted-foreground size-4"
                        />
                    </Button>
                }
            />
            <PopoverContent align="start" className="w-96 p-2">
                <div className="flex flex-col gap-2">
                    <ToolbarSearch
                        value={query}
                        onValueChange={setQuery}
                        placeholder={placeholder}
                        className="w-full sm:w-full"
                    />
                    <ScrollArea className="h-72 rounded-md border">
                        <div className="flex flex-col gap-1 p-1 pr-2">
                            {filteredOptions.map((option) => (
                                <Button
                                    key={option.userId}
                                    type="button"
                                    variant="ghost"
                                    className="h-auto justify-start p-1.5 text-[13px]"
                                    onClick={() => {
                                        onValueChange(option.userId);
                                        setOpen(false);
                                    }}
                                >
                                    {option.avatarUrl ? (
                                        <img
                                            src={option.avatarUrl}
                                            className="mr-2.5 size-9 flex-none rounded-full object-cover"
                                            loading="lazy"
                                            alt=""
                                        />
                                    ) : (
                                        <span
                                            aria-hidden="true"
                                            className="bg-muted mr-2.5 flex size-9 flex-none items-center justify-center rounded-full text-xs"
                                        >
                                            {option.label.charAt(0)}
                                        </span>
                                    )}
                                    <span className="flex-1 truncate text-left font-medium">
                                        {option.label}
                                    </span>
                                    <CheckIcon
                                        className={
                                            value === option.userId
                                                ? 'ml-auto size-4'
                                                : 'ml-auto size-4 opacity-0'
                                        }
                                    />
                                </Button>
                            ))}
                            {!filteredOptions.length ? (
                                <div className="text-muted-foreground p-3 text-xs">
                                    {emptyText}
                                </div>
                            ) : null}
                        </div>
                    </ScrollArea>
                </div>
            </PopoverContent>
        </Popover>
    );
}
