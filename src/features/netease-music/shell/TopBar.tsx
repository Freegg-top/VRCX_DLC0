// 网易云客户端的顶栏：搜索框（带搜索建议）、音质选择与频道状态胶囊。
//
// 搜索词与音质都不在顶栏里保存：回车 / 点建议后交给 `onSearch`，音质由属性 `level` /
// `onLevelChange` 传进来（主会话放在播放设置里）。
// 频道胶囊（`NeteaseListenStatus`）自己读频道状态：不在频道里 / 参加一起听 / 退出一起听。

import {
    ChevronDownIcon,
    HeadphonesIcon,
    Link2Icon,
    SearchIcon,
    XIcon
} from 'lucide-react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useLinkParseStore } from '@/features/link-parse/linkParseStore';
import { NeteaseListenStatus } from '@/features/party/shell/NeteaseListenStatus';
import { cn } from '@/lib/utils';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Spinner } from '@/ui/shadcn/spinner';

import { fetchSearchSuggest } from '../client/neteaseClient';
import { SONG_LEVELS, type SongLevel } from '../client/types';

export type TopBarProps = {
    level: SongLevel;
    onLevelChange: (level: SongLevel) => void;
    /** 回车或点搜索建议。 */
    onSearch: (keyword: string) => void;
    /** 当前路由是搜索页时把关键词回填到输入框。 */
    keyword?: string;
    /** 音质下拉后面的额外内容。 */
    extra?: ReactNode;
};

/** 搜索建议最多显示 8 条。 */
const MAX_SUGGESTIONS = 8;
/** 输入停顿这么久才去取建议，免得每敲一个字都发一次请求。 */
const SUGGEST_DEBOUNCE_MS = 200;

const LEVEL_LABEL_KEYS: Record<SongLevel, string> = {
    standard: 'view.netease_client.level_standard',
    higher: 'view.netease_client.level_higher',
    exhigh: 'view.netease_client.level_exhigh',
    lossless: 'view.netease_client.level_lossless',
    hires: 'view.netease_client.level_hires'
};

export function TopBar({
    level,
    onLevelChange,
    onSearch,
    keyword,
    extra
}: TopBarProps) {
    const { t } = useTranslation();
    const listId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const [value, setValue] = useState(keyword ?? '');
    const [suggestions, setSuggestions] = useState<string[]>([]);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [highlight, setHighlight] = useState(-1);

    // 路由切到搜索页时把关键词回填进来
    useEffect(() => {
        if (keyword !== undefined) {
            setValue(keyword);
        }
    }, [keyword]);

    // 输入时取搜索建议；输入框收起或清空时不再请求
    useEffect(() => {
        const trimmed = value.trim();
        if (!open || trimmed === '') {
            setSuggestions([]);
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        const timer = setTimeout(() => {
            fetchSearchSuggest(trimmed)
                .then((items) => {
                    if (!cancelled) {
                        setSuggestions(items.slice(0, MAX_SUGGESTIONS));
                    }
                })
                .catch(() => {
                    if (!cancelled) {
                        setSuggestions([]);
                    }
                })
                .finally(() => {
                    if (!cancelled) {
                        setLoading(false);
                    }
                });
        }, SUGGEST_DEBOUNCE_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [value, open]);

    // 点到搜索框外面：收起建议
    useEffect(() => {
        if (!open) {
            return;
        }
        const handlePointerDown = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
        };
    }, [open]);

    const submit = (text: string) => {
        const trimmed = text.trim();
        if (trimmed === '') {
            return;
        }
        setOpen(false);
        onSearch(trimmed);
    };

    /** 回车：优先用键盘选中的那条建议，否则用输入框里的词。 */
    const submitCurrent = () => {
        const picked = highlight >= 0 ? suggestions[highlight] : undefined;
        submit(picked ?? value);
    };

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        submitCurrent();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (suggestions.length === 0) {
                return;
            }
            event.preventDefault();
            setOpen(true);
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setHighlight((current) => {
                const next = current + step;
                if (next < 0) {
                    return suggestions.length - 1;
                }
                return next >= suggestions.length ? -1 : next;
            });
            return;
        }
        if (event.key === 'Escape') {
            setOpen(false);
            return;
        }
        if (event.key === 'Enter') {
            // 自己处理回车，免得再触发一次表单提交
            event.preventDefault();
            submitCurrent();
        }
    };

    const showSuggestions = open && suggestions.length > 0;

    return (
        <header
            className="flex h-(--ne-topbar-height) shrink-0 items-center gap-3 px-4"
            data-testid="ne-shell-topbar"
        >
            <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
                <div
                    ref={rootRef}
                    className="relative w-full max-w-[480px] min-w-0"
                >
                    <form
                        role="search"
                        className="w-full"
                        onSubmit={handleSubmit}
                    >
                        <div className="flex h-9 items-center gap-2 rounded-(--ne-radius-pill) bg-(--ne-card) px-3 transition-shadow focus-within:ring-1 focus-within:ring-(--ne-accent)">
                            <SearchIcon className="size-4 shrink-0 text-(--ne-text-2)" />
                            <input
                                type="text"
                                role="combobox"
                                aria-expanded={showSuggestions}
                                aria-controls={
                                    showSuggestions ? listId : undefined
                                }
                                aria-autocomplete="list"
                                aria-activedescendant={
                                    highlight >= 0
                                        ? `${listId}-${highlight}`
                                        : undefined
                                }
                                data-testid="ne-shell-search"
                                value={value}
                                placeholder={t(
                                    'view.netease_client.search_placeholder'
                                )}
                                onChange={(event) => {
                                    setValue(event.target.value);
                                    setHighlight(-1);
                                    setOpen(true);
                                }}
                                onFocus={() => setOpen(true)}
                                onKeyDown={handleKeyDown}
                                className="min-w-0 flex-1 bg-transparent text-sm text-(--ne-text) outline-none placeholder:text-(--ne-text-3)"
                            />
                            {loading ? (
                                <Spinner className="size-3.5 shrink-0 text-(--ne-text-3)" />
                            ) : null}
                            {value ? (
                                <button
                                    type="button"
                                    data-testid="ne-shell-search-clear"
                                    aria-label={t(
                                        'view.netease_client.search_clear'
                                    )}
                                    title={t(
                                        'view.netease_client.search_clear'
                                    )}
                                    onClick={() => {
                                        setValue('');
                                        setHighlight(-1);
                                    }}
                                    className="flex size-4 shrink-0 items-center justify-center rounded-full text-(--ne-text-3) transition-colors hover:text-(--ne-text)"
                                >
                                    <XIcon className="size-3.5" />
                                </button>
                            ) : null}
                        </div>
                    </form>

                    {showSuggestions ? (
                        <div
                            id={listId}
                            role="listbox"
                            data-testid="ne-shell-suggest"
                            className="absolute top-full right-0 left-0 z-30 mt-1 max-h-80 overflow-y-auto rounded-(--ne-radius-card) border border-(--ne-border) bg-(--ne-content) py-1 shadow-(--ne-shadow-card)"
                        >
                            {suggestions.map((item, index) => (
                                <div
                                    key={`${item}-${index}`}
                                    id={`${listId}-${index}`}
                                    role="option"
                                    aria-selected={index === highlight}
                                >
                                    <button
                                        type="button"
                                        data-testid={`ne-shell-suggest-${index}`}
                                        onMouseEnter={() => setHighlight(index)}
                                        onClick={() => submit(item)}
                                        className={cn(
                                            'flex h-9 w-full items-center gap-2 px-3 text-left text-sm text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)',
                                            index === highlight &&
                                                'bg-(--ne-card-hover) text-(--ne-text)'
                                        )}
                                    >
                                        <SearchIcon className="size-3.5 shrink-0 text-(--ne-text-3)" />
                                        <span className="min-w-0 truncate">
                                            {item}
                                        </span>
                                    </button>
                                </div>
                            ))}
                        </div>
                    ) : null}
                </div>
                {/* 「解析链接」：粘贴 B站 / 抖音直播 / 网易云链接，解析后复制或在软件里打开。 */}
                <button
                    type="button"
                    data-testid="ne-shell-parse-link"
                    aria-label={t('view.link_parse.open_button')}
                    title={t('view.link_parse.open_button')}
                    onClick={() => {
                        useLinkParseStore.getState().openDialog();
                    }}
                    className="flex size-8 shrink-0 items-center justify-center rounded-(--ne-radius-pill) border border-(--ne-border) text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
                >
                    <Link2Icon className="size-4" />
                </button>
            </div>

            <div className="flex shrink-0 items-center gap-2">
                <DropdownMenu>
                    <DropdownMenuTrigger
                        data-testid="ne-shell-level"
                        className="flex h-8 items-center gap-1.5 rounded-(--ne-radius-pill) border border-(--ne-border) px-3 text-xs text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
                    >
                        <HeadphonesIcon className="size-3.5 shrink-0" />
                        <span>{t(LEVEL_LABEL_KEYS[level])}</span>
                        <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                        <DropdownMenuRadioGroup
                            value={level}
                            onValueChange={(next: string) =>
                                onLevelChange(next as SongLevel)
                            }
                        >
                            {SONG_LEVELS.map((item) => (
                                <DropdownMenuRadioItem
                                    key={item}
                                    value={item}
                                    data-testid={`ne-shell-level-${item}`}
                                >
                                    {t(LEVEL_LABEL_KEYS[item])}
                                </DropdownMenuRadioItem>
                            ))}
                        </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                </DropdownMenu>
                {/* 频道状态胶囊：一起听 / N 人已同步；旁边是「邀请好友」。 */}
                <NeteaseListenStatus />
                {extra}
            </div>
        </header>
    );
}
