// 「点播视频」浮层：粘贴 B 站链接 / BV 号 / av 号，或者直接搜索；可以多选后一次加入。
//
// 加入时调用页面给的 `onAdd`（页面转给 `channelController.enqueueWatchItems`）；
// 清单是空的时候默认「加入后立即播放」。

import { Link2Icon, SearchIcon } from 'lucide-react';
import { useRef, useState, type FormEvent, type JSX } from 'react';
import { useTranslation } from 'react-i18next';

import {
    readBiliError,
    formatDuration
} from '@/features/mini-bili/miniBiliModel';
import {
    biliSearch,
    biliVideoDetail
} from '@/features/mini-bili/miniBiliRepository';
import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    detailToPick,
    detectCinemaLink,
    pickKey,
    resolveLinkPick,
    searchItemToPick,
    toWatchItem,
    type CinemaPick
} from './cinemaItems';

type PickMode = 'link' | 'search';

export type CinemaPickDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** 待播清单现在是空的：默认加入后立即播放。 */
    queueEmpty: boolean;
    /** 返回 false 表示没加进去（失败原因由页面提示），浮层保持打开。 */
    onAdd: (items: WatchItem[], playNow: boolean) => Promise<boolean>;
};

const MODE_BUTTON_CLASS =
    'flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:bg-background data-active:text-foreground data-active:shadow-sm';

function PickRow({
    pick,
    selected,
    onToggle,
    onAddOne
}: {
    pick: CinemaPick;
    selected: boolean;
    onToggle: () => void;
    onAddOne: () => void;
}) {
    const { t } = useTranslation();
    const duration = formatDuration(pick.durationMs / 1000);

    return (
        <div
            className="hover:bg-muted flex items-center gap-2 rounded-md px-1.5 py-1.5"
            data-testid={`cinema-pick-row-${pick.bvid}`}
        >
            <Checkbox
                checked={selected}
                onCheckedChange={onToggle}
                aria-label={pick.title}
                data-testid={`cinema-pick-select-${pick.bvid}`}
            />
            <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded-[4px] bg-black">
                {pick.cover ? (
                    <img
                        src={pick.cover}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="size-full object-cover"
                    />
                ) : null}
                {duration ? (
                    <span className="absolute right-1 bottom-0.5 rounded bg-black/70 px-1 text-[10px] leading-4 text-white tabular-nums">
                        {duration}
                    </span>
                ) : null}
            </div>
            <span className="min-w-0 flex-1 truncate text-sm">
                {pick.title}
            </span>
            <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid={`cinema-pick-add-${pick.bvid}`}
                onClick={onAddOne}
            >
                {t('view.channel.cinema.pick_add_one')}
            </Button>
        </div>
    );
}

export function CinemaPickDialog({
    open,
    onOpenChange,
    queueEmpty,
    onAdd
}: CinemaPickDialogProps): JSX.Element {
    const { t } = useTranslation();
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const [mode, setMode] = useState<PickMode>('link');
    const [input, setInput] = useState('');
    const [results, setResults] = useState<CinemaPick[]>([]);
    const [selected, setSelected] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // 「加入后立即播放」：用户没动过就跟着「清单是空的」走，动过就按用户的选择。
    const [playNow, setPlayNow] = useState(queueEmpty);
    const [playNowTouched, setPlayNowTouched] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    // 换了输入或模式之后，在途的那次查询作废，迟到的结果不再写进列表。
    const sequenceRef = useRef(0);
    const playNowChecked = playNowTouched ? playNow : queueEmpty;

    const resetResults = () => {
        sequenceRef.current += 1;
        setResults([]);
        setSelected([]);
        setError(null);
        setLoading(false);
    };

    const handleOpenChange = (next: boolean) => {
        if (!next) {
            // 关掉时清空：下次打开是一个干净的浮层。
            resetResults();
            setInput('');
            setPlayNowTouched(false);
        }
        onOpenChange(next);
    };

    const switchMode = (next: PickMode) => {
        if (next === mode) {
            return;
        }
        setMode(next);
        resetResults();
    };

    const runLink = async () => {
        const detected = detectCinemaLink(input);
        if (!detected) {
            setError(t('view.channel.cinema.pick_unsupported'));
            return;
        }
        const sequence = ++sequenceRef.current;
        setLoading(true);
        setError(null);
        setSelected([]);
        try {
            const pick = detected.bvid
                ? detailToPick(
                      await biliVideoDetail({ bvid: detected.bvid }),
                      detected.page
                  )
                : await resolveLinkPick(detected.requestInput, detected.page);
            if (sequence !== sequenceRef.current) {
                return;
            }
            setResults(pick ? [pick] : []);
            if (!pick) {
                setError(t('view.channel.cinema.pick_link_failed'));
            }
        } catch (linkError) {
            if (sequence !== sequenceRef.current) {
                return;
            }
            setResults([]);
            setError(
                readBiliError(linkError).message ??
                    t('view.channel.cinema.pick_link_failed')
            );
        } finally {
            if (sequence === sequenceRef.current) {
                setLoading(false);
            }
        }
    };

    const runSearch = async () => {
        const keyword = input.trim();
        if (!keyword) {
            return;
        }
        const sequence = ++sequenceRef.current;
        setLoading(true);
        setError(null);
        setSelected([]);
        try {
            const page = await biliSearch({ keyword, page: 1 });
            if (sequence !== sequenceRef.current) {
                return;
            }
            setResults(page.result.map(searchItemToPick));
        } catch (searchError) {
            if (sequence !== sequenceRef.current) {
                return;
            }
            setResults([]);
            setError(
                readBiliError(searchError).message ??
                    t('view.channel.cinema.pick_search_failed')
            );
        } finally {
            if (sequence === sequenceRef.current) {
                setLoading(false);
            }
        }
    };

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        if (mode === 'link') {
            void runLink();
        } else {
            void runSearch();
        }
    };

    const commit = async (picks: CinemaPick[]) => {
        if (picks.length === 0 || submitting) {
            return;
        }
        setSubmitting(true);
        try {
            const added = await onAdd(
                picks.map((pick) => toWatchItem(pick, myUserId ?? '')),
                playNowChecked
            );
            if (added) {
                handleOpenChange(false);
            }
        } finally {
            setSubmitting(false);
        }
    };

    const toggle = (key: string) => {
        setSelected((current) =>
            current.includes(key)
                ? current.filter((entry) => entry !== key)
                : [...current, key]
        );
    };

    const selectedPicks = results.filter((pick) =>
        selected.includes(pickKey(pick))
    );

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent
                className="w-full gap-3 sm:max-w-lg"
                data-testid="cinema-pick-dialog"
            >
                <DialogHeader>
                    <DialogTitle>
                        {t('view.channel.cinema.pick_title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('view.channel.cinema.pick_description')}
                    </DialogDescription>
                </DialogHeader>

                <div
                    className="bg-muted flex items-center gap-1 rounded-lg p-1"
                    role="tablist"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'link'}
                        className={MODE_BUTTON_CLASS}
                        data-active={mode === 'link' ? 'true' : undefined}
                        data-testid="cinema-pick-mode-link"
                        onClick={() => switchMode('link')}
                    >
                        <Link2Icon className="size-3.5" />
                        {t('view.channel.cinema.pick_link_tab')}
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'search'}
                        className={MODE_BUTTON_CLASS}
                        data-active={mode === 'search' ? 'true' : undefined}
                        data-testid="cinema-pick-mode-search"
                        onClick={() => switchMode('search')}
                    >
                        <SearchIcon className="size-3.5" />
                        {t('view.channel.cinema.pick_search_tab')}
                    </button>
                </div>

                <form
                    className="flex items-center gap-2"
                    onSubmit={handleSubmit}
                >
                    <Input
                        value={input}
                        placeholder={
                            mode === 'link'
                                ? t('view.channel.cinema.pick_link_placeholder')
                                : t(
                                      'view.channel.cinema.pick_search_placeholder'
                                  )
                        }
                        data-testid="cinema-pick-input"
                        onChange={(event) => {
                            setInput(event.target.value);
                            resetResults();
                        }}
                    />
                    <Button
                        type="submit"
                        size="default"
                        disabled={!input.trim() || loading}
                        data-testid="cinema-pick-submit"
                    >
                        {loading ? (
                            <Spinner data-icon="inline-start" />
                        ) : mode === 'link' ? (
                            <Link2Icon data-icon="inline-start" />
                        ) : (
                            <SearchIcon data-icon="inline-start" />
                        )}
                        {mode === 'link'
                            ? t('view.channel.cinema.pick_link_action')
                            : t('view.channel.cinema.pick_search_action')}
                    </Button>
                </form>

                {error ? (
                    <p
                        className="text-destructive text-xs break-words"
                        role="alert"
                        data-testid="cinema-pick-error"
                    >
                        {error}
                    </p>
                ) : null}

                <div
                    className="no-scrollbar max-h-72 min-h-0 overflow-y-auto"
                    data-testid="cinema-pick-results"
                >
                    {results.map((pick) => (
                        <PickRow
                            key={pickKey(pick)}
                            pick={pick}
                            selected={selected.includes(pickKey(pick))}
                            onToggle={() => toggle(pickKey(pick))}
                            onAddOne={() => {
                                void commit([pick]);
                            }}
                        />
                    ))}
                    {!loading && results.length === 0 ? (
                        <p
                            className="text-muted-foreground py-6 text-center text-xs"
                            data-testid="cinema-pick-empty"
                        >
                            {t('view.channel.cinema.pick_no_results')}
                        </p>
                    ) : null}
                </div>

                <DialogFooter className="flex-row items-center justify-between sm:justify-between">
                    <label className="flex items-center gap-2 text-xs">
                        <Checkbox
                            checked={playNowChecked}
                            disabled={queueEmpty}
                            onCheckedChange={(checked) => {
                                setPlayNowTouched(true);
                                setPlayNow(checked === true);
                            }}
                            data-testid="cinema-pick-play-now"
                        />
                        {t('view.channel.cinema.pick_play_now')}
                    </label>
                    <Button
                        type="button"
                        disabled={selectedPicks.length === 0 || submitting}
                        data-testid="cinema-pick-add-selected"
                        onClick={() => {
                            void commit(selectedPicks);
                        }}
                    >
                        {submitting ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {t('view.channel.cinema.pick_add_selected', {
                            count: selectedPicks.length
                        })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
