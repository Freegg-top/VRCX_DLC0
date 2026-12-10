import {
    CheckIcon,
    CircleAlertIcon,
    CircleCheckIcon,
    SearchIcon,
    UserIcon,
    XIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import type {
    GroupMemberRow,
    GroupProfileRecord
} from '@/domain/entities/group';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { userImage } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput
} from '@/ui/shadcn/input-group';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    filterTransferCandidates,
    GROUP_TRANSFER_MIN_SEARCH_LENGTH,
    GROUP_TRANSFER_SEARCH_DEBOUNCE_MS,
    groupTransferRequirementsMet,
    parseGroupTransferRequirements,
    transferCandidateDisplayName,
    transferCandidateUserId,
    type GroupTransferRequirementRow
} from './groupTransferModel';
import {
    checkGroupTransfer,
    requestGroupTransfer,
    searchGroupTransferCandidates
} from './groupTransferService';

const I18N = 'dialog.group.transfer';

export function GroupTransferDialog({
    open,
    group,
    onOpenChange,
    onTransferred
}: {
    open: boolean;
    group: GroupProfileRecord;
    onOpenChange: (open: boolean) => void;
    /** 转让已发起（调用方负责刷新群组快照）。 */
    onTransferred: () => void;
}) {
    const { t } = useTranslation();
    // 聚合态只读：搜索 / 检查 / 发起转让都要落到某个账号的群主身份上。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const confirm = useModalStore((state) => state.confirm);

    const groupId = group.id || '';
    const groupName = group.name || groupId;
    const ownerId = group.ownerId || '';

    const [query, setQuery] = useState('');
    const [results, setResults] = useState<GroupMemberRow[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState('');
    const [checkedMember, setCheckedMember] = useState<GroupMemberRow | null>(
        null
    );
    const [selected, setSelected] = useState<GroupMemberRow | null>(null);
    const [requirements, setRequirements] = useState<
        GroupTransferRequirementRow[]
    >([]);
    const [checking, setChecking] = useState(false);
    const [checkError, setCheckError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const searchRequestRef = useRef(0);
    const checkRequestRef = useRef(0);
    const debounceRef = useRef<number | null>(null);

    function clearPendingSearch() {
        if (debounceRef.current !== null) {
            window.clearTimeout(debounceRef.current);
            debounceRef.current = null;
        }
    }

    function resetDialog() {
        clearPendingSearch();
        searchRequestRef.current += 1;
        checkRequestRef.current += 1;
        setQuery('');
        setResults([]);
        setSearching(false);
        setSearchError('');
        setCheckedMember(null);
        setSelected(null);
        setRequirements([]);
        setChecking(false);
        setCheckError('');
        setSubmitting(false);
    }

    useEffect(() => {
        if (open) {
            resetDialog();
        }
        return () => {
            clearPendingSearch();
        };
        // 打开时重置；关闭后由下一次打开重置。
    }, [open, groupId]);

    async function runSearch(text: string, requestId: number) {
        try {
            const rows = await searchGroupTransferCandidates({
                groupId,
                query: text
            });
            if (requestId !== searchRequestRef.current) {
                return;
            }
            setResults(filterTransferCandidates(rows, ownerId));
            setSearchError('');
        } catch (error) {
            if (requestId !== searchRequestRef.current) {
                return;
            }
            setResults([]);
            setSearchError(
                actionErrorTitle(
                    error,
                    t(`${I18N}.search_failed`),
                    resolveActingUserId()
                )
            );
        } finally {
            if (requestId === searchRequestRef.current) {
                setSearching(false);
            }
        }
    }

    function handleQueryChange(value: string) {
        setQuery(value);
        // 任何输入都作废在途的检查与上一次选中（旧版同款）。
        checkRequestRef.current += 1;
        setChecking(false);
        setCheckedMember(null);
        setSelected(null);
        setRequirements([]);
        setCheckError('');
        setResults([]);
        setSearchError('');
        searchRequestRef.current += 1;
        clearPendingSearch();

        const text = value.trim();
        if (text.length < GROUP_TRANSFER_MIN_SEARCH_LENGTH) {
            setSearching(false);
            return;
        }

        setSearching(true);
        const requestId = searchRequestRef.current;
        debounceRef.current = window.setTimeout(() => {
            debounceRef.current = null;
            void runSearch(text, requestId);
        }, GROUP_TRANSFER_SEARCH_DEBOUNCE_MS);
    }

    async function selectMember(member: GroupMemberRow) {
        if (checking || submitting || accountActionsLocked) {
            return;
        }
        const transferTargetId = transferCandidateUserId(member);
        if (!transferTargetId) {
            return;
        }

        const requestId = checkRequestRef.current + 1;
        checkRequestRef.current = requestId;
        setSelected(null);
        setCheckedMember(member);
        setRequirements([]);
        setCheckError('');
        setChecking(true);
        try {
            const json = await checkGroupTransfer({
                groupId,
                transferTargetId
            });
            if (requestId !== checkRequestRef.current) {
                return;
            }
            const rows = parseGroupTransferRequirements(json);
            setRequirements(rows);
            if (groupTransferRequirementsMet(rows)) {
                setSelected(member);
            }
        } catch (error) {
            if (requestId !== checkRequestRef.current) {
                return;
            }
            setCheckedMember(null);
            setCheckError(
                actionErrorTitle(
                    error,
                    t(`${I18N}.check_failed`),
                    resolveActingUserId()
                )
            );
        } finally {
            if (requestId === checkRequestRef.current) {
                setChecking(false);
            }
        }
    }

    async function submitTransfer() {
        if (!selected || submitting || accountActionsLocked) {
            return;
        }
        const transferTargetId = transferCandidateUserId(selected);
        if (!transferTargetId) {
            return;
        }
        const actingUserId = resolveActingUserId();
        const displayName = transferCandidateDisplayName(selected);

        // 不可逆写操作：必须二次确认。
        const result = await confirm({
            title: t(`${I18N}.confirm_title`),
            description: t(`${I18N}.confirm_description`, {
                displayName,
                groupName
            }),
            confirmText: t(`${I18N}.submit`),
            cancelText: t('common.actions.cancel'),
            destructive: true
        });
        if (!result.ok) {
            return;
        }

        setSubmitting(true);
        try {
            await requestGroupTransfer({ groupId, transferTargetId });
            toast.add({
                type: 'success',
                title: t('message.group.transfer_requested')
            });
            onTransferred();
            onOpenChange(false);
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t(`${I18N}.submit_failed`),
                    actingUserId
                )
            });
        } finally {
            setSubmitting(false);
        }
    }

    function closeDialog() {
        if (!submitting) {
            onOpenChange(false);
        }
    }

    const trimmedQuery = query.trim();
    const requirementsMet = groupTransferRequirementsMet(requirements);
    const checkedDisplayName = checkedMember
        ? transferCandidateDisplayName(checkedMember)
        : '';
    const canSubmit = Boolean(selected) && !submitting && !accountActionsLocked;

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                    closeDialog();
                }
            }}
        >
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t(`${I18N}.header`)}</DialogTitle>
                    <DialogDescription>
                        {t(`${I18N}.description`, { groupName })}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex min-h-0 flex-col gap-3">
                    <InputGroup>
                        <InputGroupAddon align="inline-start">
                            <SearchIcon />
                        </InputGroupAddon>
                        <InputGroupInput
                            value={query}
                            disabled={submitting || checking}
                            placeholder={t(`${I18N}.search_placeholder`)}
                            aria-label={t(`${I18N}.search_placeholder`)}
                            onChange={(event) =>
                                handleQueryChange(event.target.value)
                            }
                        />
                        <InputGroupAddon align="inline-end">
                            <InputGroupButton
                                type="button"
                                aria-label={t('common.actions.clear')}
                                disabled={!query || submitting || checking}
                                onClick={() => handleQueryChange('')}
                            >
                                <XIcon />
                            </InputGroupButton>
                        </InputGroupAddon>
                    </InputGroup>

                    {accountActionsLocked ? (
                        <p
                            data-account-bound-actions-hint=""
                            className="text-muted-foreground text-xs"
                        >
                            {lockHint}
                        </p>
                    ) : null}

                    {searching ? (
                        <div className="text-muted-foreground flex h-24 items-center justify-center gap-2 text-sm">
                            <Spinner className="size-4" />
                        </div>
                    ) : searchError ? (
                        <p
                            role="alert"
                            className="text-destructive py-6 text-center text-sm"
                        >
                            {searchError}
                        </p>
                    ) : trimmedQuery.length > 0 &&
                      trimmedQuery.length < GROUP_TRANSFER_MIN_SEARCH_LENGTH ? (
                        <p className="text-muted-foreground py-6 text-center text-sm">
                            {t(`${I18N}.search_minimum`, {
                                count: GROUP_TRANSFER_MIN_SEARCH_LENGTH
                            })}
                        </p>
                    ) : trimmedQuery.length >=
                          GROUP_TRANSFER_MIN_SEARCH_LENGTH &&
                      results.length === 0 ? (
                        <p className="text-muted-foreground py-6 text-center text-sm">
                            {t(`${I18N}.no_results`)}
                        </p>
                    ) : results.length > 0 ? (
                        <div className="max-h-64 overflow-y-auto">
                            {results.map((member) => {
                                const userId = transferCandidateUserId(member);
                                const isSelected =
                                    selected !== null &&
                                    transferCandidateUserId(selected) ===
                                        userId;
                                const imageUrl = userImage(
                                    member.user ?? member,
                                    64
                                );
                                return (
                                    <button
                                        key={userId || member.id}
                                        type="button"
                                        data-testid="transfer-member"
                                        aria-pressed={isSelected}
                                        disabled={
                                            submitting ||
                                            checking ||
                                            accountActionsLocked
                                        }
                                        className="hover:bg-accent aria-pressed:bg-accent flex w-full items-center rounded-md p-2 text-left disabled:pointer-events-none disabled:opacity-60"
                                        onClick={() => {
                                            void selectMember(member);
                                        }}
                                    >
                                        <Avatar className="mr-3 size-10">
                                            {imageUrl ? (
                                                <AvatarImage
                                                    src={imageUrl}
                                                    alt=""
                                                    className="object-cover"
                                                />
                                            ) : null}
                                            <AvatarFallback>
                                                <UserIcon className="text-muted-foreground size-4" />
                                            </AvatarFallback>
                                        </Avatar>
                                        <span className="min-w-0 flex-1 truncate font-medium">
                                            {transferCandidateDisplayName(
                                                member
                                            )}
                                        </span>
                                        {isSelected ? (
                                            <CheckIcon className="ml-2 size-4" />
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    ) : null}

                    {checking ? (
                        <div className="text-muted-foreground flex items-center gap-2 text-sm">
                            <Spinner className="size-4" />
                            <span>{t(`${I18N}.checking`)}</span>
                        </div>
                    ) : null}

                    {checkError ? (
                        <p role="alert" className="text-destructive text-sm">
                            {checkError}
                        </p>
                    ) : null}

                    {requirements.length > 0 ? (
                        <div
                            data-testid="transfer-requirements"
                            className="flex flex-col gap-2 rounded-md border p-3"
                        >
                            <p className="text-sm font-medium">
                                {t(`${I18N}.requirements_title`, {
                                    displayName: checkedDisplayName
                                })}
                            </p>
                            <ul className="flex flex-col gap-1.5">
                                {requirements.map((row) => (
                                    <li
                                        key={row.key}
                                        data-testid="transfer-requirement"
                                        data-requirement={row.key}
                                        data-met={row.met ? 'true' : 'false'}
                                        className="flex items-start gap-2 text-sm"
                                    >
                                        {row.met ? (
                                            <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                                        ) : (
                                            <CircleAlertIcon className="text-destructive mt-0.5 size-4 shrink-0" />
                                        )}
                                        <span className="min-w-0">
                                            <span className="block">
                                                {row.known
                                                    ? t(row.labelKey)
                                                    : `${t(row.labelKey)} (${row.key})`}
                                            </span>
                                            {!row.met && row.reasonKey ? (
                                                <span className="text-muted-foreground block text-xs">
                                                    {t(row.reasonKey)}
                                                </span>
                                            ) : null}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                            {requirementsMet ? null : (
                                <p className="text-destructive text-xs">
                                    {t(`${I18N}.requirements_blocked`, {
                                        displayName: checkedDisplayName
                                    })}
                                </p>
                            )}
                        </div>
                    ) : null}
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={submitting}
                        onClick={closeDialog}
                    >
                        {t('common.actions.cancel')}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        data-testid="transfer-submit"
                        title={lockHint || undefined}
                        disabled={!canSubmit}
                        onClick={() => {
                            void submitTransfer();
                        }}
                    >
                        {submitting ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {t(`${I18N}.submit`)}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
