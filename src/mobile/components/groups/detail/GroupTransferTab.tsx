import {
    CircleCheckIcon,
    CircleXIcon,
    Loader2Icon,
    SearchIcon,
    XIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    cancelMobileGroupTransfer,
    checkMobileGroupTransfer,
    requestMobileGroupTransfer,
    searchMobileGroupTransferCandidates
} from '../../../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../../../state/mobileGroupDetailStore';
import { SettingsFailure } from '../../settings/SettingsPrimitives';
import {
    GROUP_TRANSFER_MIN_SEARCH_LENGTH,
    groupTransferRequirementsMet,
    type MobileGroupDetailView,
    type MobileGroupProfile
} from './groupDetailModel';
import {
    GroupDangerButton,
    GroupPrimaryButton,
    GroupSectionTitle,
    GroupUserRow,
    useGroupConfirm
} from './GroupDetailParts';

/**
 * 转让页签：搜索成员 → `transfer/check` → 逐条展示条件 → 二次确认 → `transfer`；
 * 进行中的转让可以取消（`transfer/cancel`）。
 *
 * 口径照桌面 `GroupTransferDialog`：
 * - 搜索 ≥ 3 字符（n=100 / offset=0），结果剔除群主自己；
 * - 选中候选立刻做可行性检查；任一条不满足就不允许发起；
 * - 发起转让是不可逆写操作，必须二次确认。
 */

const SEARCH_DEBOUNCE_MS = 200;

export function GroupTransferTab({
    group,
    view,
    busy
}: {
    group: MobileGroupProfile;
    view: MobileGroupDetailView;
    busy: boolean;
}) {
    const { t } = useTranslation('mobile');
    const { request: requestConfirm } = useGroupConfirm();
    const transfer = useMobileGroupDetailStore((state) => state.transfer);

    const [input, setInput] = useState('');
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(
        () => () => {
            if (debounceRef.current) {
                clearTimeout(debounceRef.current);
            }
        },
        []
    );

    const handleInput = (value: string) => {
        setInput(value);
        if (debounceRef.current) {
            clearTimeout(debounceRef.current);
        }
        debounceRef.current = setTimeout(() => {
            debounceRef.current = null;
            void searchMobileGroupTransferCandidates(value);
        }, SEARCH_DEBOUNCE_MS);
    };

    const requirementsMet = groupTransferRequirementsMet(transfer.requirements);
    const trimmed = input.trim();
    const groupName = group.displayName || group.name || group.id;

    return (
        <div className="flex flex-col gap-3 pb-4">
            {view.hasPendingTransfer ? (
                <section className="flex flex-col gap-2">
                    <GroupSectionTitle>
                        {t('groupdetail.transfer_pending')}
                    </GroupSectionTitle>
                    <div className="border-border bg-card mx-4 flex flex-col gap-2 rounded-xl border px-4 py-3">
                        <p className="text-sm">
                            {t('groupdetail.transfer_pending_target')}:{' '}
                            <span className="font-medium">
                                {group.transferTargetId}
                            </span>
                        </p>
                        <GroupDangerButton
                            disabled={busy}
                            className="self-start"
                            onClick={() =>
                                requestConfirm({
                                    title: t('groupdetail.confirm_title'),
                                    description: t(
                                        'groupdetail.confirm_transfer_cancel'
                                    ),
                                    confirmLabel: t(
                                        'groupdetail.transfer_cancel'
                                    ),
                                    destructive: true,
                                    run: () => {
                                        void cancelMobileGroupTransfer();
                                    }
                                })
                            }
                        >
                            {t('groupdetail.transfer_cancel')}
                        </GroupDangerButton>
                    </div>
                </section>
            ) : null}

            {view.isOwner ? (
                <section className="flex flex-col gap-2">
                    <GroupSectionTitle>
                        {t('groupdetail.tab_transfer')}
                    </GroupSectionTitle>
                    <p className="text-muted-foreground px-4 text-xs leading-relaxed">
                        {t('groupdetail.transfer_hint')}
                    </p>
                    <div className="relative mx-4 flex items-center">
                        <SearchIcon
                            aria-hidden="true"
                            className="text-muted-foreground pointer-events-none absolute left-3 size-4"
                        />
                        <input
                            type="search"
                            value={input}
                            aria-label={t('groupdetail.transfer_search_label')}
                            placeholder={t(
                                'groupdetail.transfer_search_placeholder'
                            )}
                            onChange={(event) =>
                                handleInput(event.target.value)
                            }
                            className="border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:border-ring h-12 w-full rounded-xl border pr-12 pl-9 text-base outline-none [&::-webkit-search-cancel-button]:hidden"
                        />
                        {input ? (
                            <button
                                type="button"
                                aria-label={t('common.close')}
                                onClick={() => handleInput('')}
                                className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                            >
                                <XIcon className="size-4" />
                            </button>
                        ) : null}
                    </div>

                    {trimmed.length > 0 &&
                    trimmed.length < GROUP_TRANSFER_MIN_SEARCH_LENGTH ? (
                        <p className="text-muted-foreground px-4 text-xs leading-relaxed">
                            {t('groupdetail.transfer_search_hint')}
                        </p>
                    ) : null}

                    {transfer.searchStatus === 'loading' ? (
                        <p className="text-muted-foreground flex items-center gap-2 px-4 text-sm">
                            <Loader2Icon className="size-4 animate-spin" />
                            {t('common.loading')}
                        </p>
                    ) : null}

                    {transfer.searchStatus === 'error' ? (
                        <div className="px-4">
                            <SettingsFailure
                                message={t(
                                    'groupdetail.transfer_search_failed'
                                )}
                                detail={transfer.searchError}
                            />
                        </div>
                    ) : null}

                    {transfer.searchStatus === 'ready' &&
                    transfer.candidates.length === 0 ? (
                        <p className="text-muted-foreground px-4 text-sm">
                            {t('groupdetail.transfer_search_empty')}
                        </p>
                    ) : null}

                    {transfer.candidates.length > 0 ? (
                        <div className="border-border bg-card mx-4 overflow-hidden rounded-xl border">
                            {transfer.candidates.map((candidate) => (
                                <GroupUserRow
                                    key={candidate.userId}
                                    displayName={candidate.displayName}
                                    iconUrl={candidate.iconUrl}
                                    actionLabel={t(
                                        'groupdetail.transfer_requirements'
                                    )}
                                    onClick={() => {
                                        void checkMobileGroupTransfer(
                                            candidate.userId,
                                            candidate.displayName
                                        );
                                    }}
                                />
                            ))}
                        </div>
                    ) : null}

                    {transfer.checkStatus === 'loading' ? (
                        <p className="text-muted-foreground flex items-center gap-2 px-4 text-sm">
                            <Loader2Icon className="size-4 animate-spin" />
                            {t('groupdetail.transfer_checking')}
                        </p>
                    ) : null}

                    {transfer.checkStatus === 'error' ? (
                        <div className="px-4">
                            <SettingsFailure
                                message={t('groupdetail.transfer_check_failed')}
                                detail={transfer.checkError}
                            />
                        </div>
                    ) : null}

                    {transfer.checkStatus === 'ready' &&
                    transfer.checkedUserId ? (
                        <div className="border-border bg-card mx-4 flex flex-col gap-2 rounded-xl border px-4 py-3">
                            <p className="text-sm font-medium">
                                {t('groupdetail.transfer_requirements')} —{' '}
                                {transfer.checkedLabel}
                            </p>
                            <ul className="flex flex-col gap-2">
                                {transfer.requirements.map((requirement) => (
                                    <li
                                        key={requirement.key}
                                        className="flex items-start gap-2 text-sm"
                                    >
                                        {requirement.met ? (
                                            <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                        ) : (
                                            <CircleXIcon className="text-destructive mt-0.5 size-4 shrink-0" />
                                        )}
                                        <span className="flex min-w-0 flex-col">
                                            <span>
                                                {t(requirement.labelKey)}
                                                <span className="text-muted-foreground ml-2 text-xs">
                                                    {requirement.met
                                                        ? t(
                                                              'groupdetail.transfer_req_met'
                                                          )
                                                        : t(
                                                              'groupdetail.transfer_req_unmet'
                                                          )}
                                                </span>
                                            </span>
                                            {!requirement.met &&
                                            requirement.reasonKey ? (
                                                <span className="text-muted-foreground text-xs leading-relaxed">
                                                    {t(requirement.reasonKey)}
                                                </span>
                                            ) : null}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                            <p className="text-muted-foreground text-xs leading-relaxed">
                                {requirementsMet
                                    ? t('groupdetail.transfer_requirements_met')
                                    : t(
                                          'groupdetail.transfer_requirements_unmet'
                                      )}
                            </p>
                            <GroupPrimaryButton
                                disabled={busy || !requirementsMet}
                                className="self-start"
                                onClick={() =>
                                    requestConfirm({
                                        title: t('groupdetail.confirm_title'),
                                        description: t(
                                            'groupdetail.confirm_transfer',
                                            {
                                                group: groupName,
                                                name: transfer.checkedLabel
                                            }
                                        ),
                                        confirmLabel: t(
                                            'groupdetail.transfer_submit'
                                        ),
                                        destructive: true,
                                        run: () => {
                                            void requestMobileGroupTransfer(
                                                transfer.checkedUserId
                                            );
                                        }
                                    })
                                }
                            >
                                {t('groupdetail.transfer_submit')}
                            </GroupPrimaryButton>
                        </div>
                    ) : null}
                </section>
            ) : null}

            {!view.isOwner && !view.hasPendingTransfer ? (
                <p className="text-muted-foreground px-4 py-10 text-center text-sm">
                    {t('groupdetail.transfer_owner_only')}
                </p>
            ) : null}
        </div>
    );
}
