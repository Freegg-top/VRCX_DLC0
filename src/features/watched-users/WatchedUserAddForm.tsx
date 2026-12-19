// 关注名单添加区 (移植自旧版 WatchedUsersPage.vue 的添加卡片):
// 支持 usr_ ID / 资料链接直接添加, 或输入玩家名称 —— 本地候选防抖联想,
// 提交时按 dlcxResolve 解析 (本地唯一命中直接选中, 否则调用一次 VRChat 搜索)。

import { PlusIcon, UserIcon } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import {
    classifyPlayerInput,
    mergePlayerCandidates,
    resolveLocalCandidates,
    resolvePlayerInput,
    type PlayerCandidate
} from '@/services/dlcxResolve';
import { toast } from '@/services/toastService';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Label } from '@/ui/shadcn/label';
import { Spinner } from '@/ui/shadcn/spinner';

const CANDIDATE_DEBOUNCE_MS = 300;
const LOCAL_CANDIDATE_LIMIT = 6;
const RESOLVED_CANDIDATE_LIMIT = 8;

export function WatchedUserAddForm({
    onAdd,
    disabled = false,
    disabledHint = '',
    toolbar
}: {
    /** 返回 true 表示添加成功 (输入框会被清空)。 */
    onAdd: (userId: string, displayName: string) => Promise<boolean>;
    /** 聚合态等场景下禁止写入本地关注表。 */
    disabled?: boolean;
    disabledHint?: string;
    /** 排在「添加」按钮右侧空位的工具控件 (搜索框 / 刷新)，放不下时整块换行。 */
    toolbar?: ReactNode;
}) {
    const { t } = useTranslation();
    const [value, setValue] = useState('');
    const [resolving, setResolving] = useState(false);
    const [candidates, setCandidates] = useState<PlayerCandidate[]>([]);
    const [highlightIndex, setHighlightIndex] = useState(0);
    const requestIdRef = useRef(0);
    const debounceTimerRef = useRef<number | null>(null);
    const valueRef = useRef(value);

    useEffect(() => {
        valueRef.current = value;
    }, [value]);

    useEffect(
        () => () => {
            requestIdRef.current += 1;
            if (debounceTimerRef.current !== null) {
                window.clearTimeout(debounceTimerRef.current);
            }
        },
        []
    );

    const handleValueChange = useCallback((next: string) => {
        setValue(next);
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;
        setCandidates([]);
        setHighlightIndex(0);
        if (debounceTimerRef.current !== null) {
            window.clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = null;
        }
        const input = classifyPlayerInput(next);
        if (input.type !== 'name' || !input.value) {
            return;
        }
        // 输入名称时防抖联想本地候选（好友/本地日志）; 官方搜索仍只在提交时调用一次。
        debounceTimerRef.current = window.setTimeout(() => {
            debounceTimerRef.current = null;
            void (async () => {
                const isCurrentRequest = () =>
                    requestIdRef.current === requestId &&
                    valueRef.current.trim() === input.value;
                try {
                    const locals = await resolveLocalCandidates(input.value);
                    if (!isCurrentRequest()) {
                        return;
                    }
                    setCandidates(
                        mergePlayerCandidates(
                            locals,
                            input.value,
                            LOCAL_CANDIDATE_LIMIT
                        )
                    );
                } catch (error) {
                    console.error(
                        'Failed to resolve local watched candidates:',
                        error
                    );
                    if (isCurrentRequest()) {
                        setCandidates([]);
                    }
                } finally {
                    if (isCurrentRequest()) {
                        setHighlightIndex(0);
                    }
                }
            })();
        }, CANDIDATE_DEBOUNCE_MS);
    }, []);

    const addResolved = useCallback(
        async (userId: string, displayName: string) => {
            const added = await onAdd(userId, displayName);
            if (added) {
                setValue('');
                setCandidates([]);
                setHighlightIndex(0);
            }
            return added;
        },
        [onAdd]
    );

    const submit = useCallback(async () => {
        const raw = value.trim();
        if (!raw || resolving) {
            return;
        }
        const input = classifyPlayerInput(raw);
        let userId = '';
        let name = '';
        if (input.type === 'name') {
            setResolving(true);
            try {
                const resolution = await resolvePlayerInput(raw);
                if (resolution.status === 'selected' && resolution.candidate) {
                    userId = resolution.candidate.usrId;
                    name = resolution.candidate.displayName || '';
                } else if (resolution.status === 'multiple') {
                    // 多个匹配: 展开候选列表供点选, 不再弹错误提示。
                    setCandidates(
                        mergePlayerCandidates(
                            resolution.candidates,
                            raw,
                            RESOLVED_CANDIDATE_LIMIT
                        )
                    );
                    setHighlightIndex(0);
                    return;
                } else {
                    toast.add({
                        type: 'error',
                        title: t('watchedUsers.add.not_found', { name: raw })
                    });
                    return;
                }
            } catch (error) {
                console.error('Failed to resolve watched player:', error);
                toast.add({
                    type: 'error',
                    title: t('watchedUsers.add.resolve_failed')
                });
                return;
            } finally {
                setResolving(false);
            }
        } else {
            userId = input.value;
        }
        await addResolved(userId, name);
    }, [addResolved, resolving, t, value]);

    const closeCandidates = useCallback(() => {
        setCandidates([]);
    }, []);

    const highlightCandidate = useCallback(
        (delta: number) => {
            setHighlightIndex((current) =>
                candidates.length
                    ? (current + delta + candidates.length) % candidates.length
                    : 0
            );
        },
        [candidates.length]
    );

    return (
        <section
            className="flex shrink-0 flex-col gap-2 rounded-lg border p-3"
            aria-label={t('watchedUsers.add.label')}
        >
            <Label htmlFor="watched-users-add" className="text-sm">
                {t('watchedUsers.add.label')}
            </Label>
            <div
                className="flex min-w-0 flex-wrap items-start gap-2"
                data-testid="watched-users-add-row"
            >
                <div className="relative min-w-0 shrink grow basis-44 sm:max-w-md">
                    <Input
                        id="watched-users-add"
                        value={value}
                        className="w-full"
                        placeholder={t('watchedUsers.add.placeholder')}
                        autoComplete="off"
                        spellCheck={false}
                        data-testid="watched-users-add-input"
                        onChange={(event) =>
                            handleValueChange(event.target.value)
                        }
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                if (candidates.length) {
                                    const candidate =
                                        candidates[
                                            Math.min(
                                                highlightIndex,
                                                candidates.length - 1
                                            )
                                        ];
                                    if (candidate) {
                                        void addResolved(
                                            candidate.usrId,
                                            candidate.displayName
                                        );
                                    }
                                    return;
                                }
                                void submit();
                            } else if (event.key === 'ArrowDown') {
                                event.preventDefault();
                                highlightCandidate(1);
                            } else if (event.key === 'ArrowUp') {
                                event.preventDefault();
                                highlightCandidate(-1);
                            } else if (event.key === 'Escape') {
                                event.preventDefault();
                                closeCandidates();
                            }
                        }}
                    />
                    {candidates.length ? (
                        <div
                            role="listbox"
                            aria-label={t('watchedUsers.add.candidates')}
                            className="bg-popover absolute inset-x-0 top-full z-20 mt-1 flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-md border p-1 shadow-lg"
                        >
                            {candidates.map((candidate, index) => (
                                <button
                                    key={candidate.usrId}
                                    type="button"
                                    role="option"
                                    aria-selected={index === highlightIndex}
                                    data-testid={`watched-candidate-${candidate.usrId}`}
                                    className={cn(
                                        'hover:bg-muted flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left',
                                        index === highlightIndex && 'bg-muted'
                                    )}
                                    onMouseEnter={() =>
                                        setHighlightIndex(index)
                                    }
                                    onClick={() =>
                                        void addResolved(
                                            candidate.usrId,
                                            candidate.displayName
                                        )
                                    }
                                >
                                    <Avatar className="size-6">
                                        {candidate.avatar ? (
                                            <AvatarImage
                                                src={candidate.avatar}
                                                loading="lazy"
                                            />
                                        ) : null}
                                        <AvatarFallback>
                                            <UserIcon className="size-3" />
                                        </AvatarFallback>
                                    </Avatar>
                                    <span className="min-w-0 flex-1 truncate text-sm">
                                        {candidate.displayName}
                                    </span>
                                    <Badge
                                        variant="outline"
                                        className="h-4 shrink-0 px-1.5 py-0 text-[10px] font-normal"
                                    >
                                        {t(
                                            `watchedUsers.add.source_${candidate.source}`
                                        )}
                                    </Badge>
                                    <span className="text-muted-foreground hidden truncate font-mono text-xs sm:inline">
                                        {candidate.usrId}
                                    </span>
                                </button>
                            ))}
                        </div>
                    ) : null}
                </div>
                <Button
                    type="button"
                    disabled={!value.trim() || resolving || disabled}
                    title={disabled ? disabledHint : undefined}
                    data-testid="watched-users-add-submit"
                    onClick={() => void submit()}
                >
                    {resolving ? (
                        <Spinner className="size-4" />
                    ) : (
                        <PlusIcon className="size-4" />
                    )}
                    {resolving
                        ? t('watchedUsers.add.resolving')
                        : t('watchedUsers.add.submit')}
                </Button>
                {toolbar ? (
                    <div className="flex min-w-[min(11rem,100%)] shrink grow basis-48 items-center gap-2">
                        {toolbar}
                    </div>
                ) : null}
            </div>
            <p className="text-muted-foreground text-xs">
                {disabled && disabledHint
                    ? disabledHint
                    : t('watchedUsers.add.hint')}
            </p>
        </section>
    );
}
