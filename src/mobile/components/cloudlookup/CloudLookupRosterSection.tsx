import { ClipboardListIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Spinner } from '@/ui/shadcn/spinner';

import { queryMobileCloudRoster } from '../../runtime/mobileCloudLookupController';
import { useMobileCloudLookupStore } from '../../state/mobileCloudLookupStore';
import {
    formatMobileCloudTime,
    isValidMobileCloudLocation,
    mobileCloudRosterErrorKey,
    mobileCloudRosterName
} from './cloudLookupModel';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

/** 客户端分页：每次「显示更多」多渲染一屏。 */
const ROSTER_STEP = 20;

/**
 * 实例名册区块（按 location 查询观测名单）。
 *
 * 口径照桌面 `CloudLookupRosterSection`：
 * - 宽松校验 location（`wrld_` 开头 + 不含空白），非法时按钮禁用并给提示；
 * - **fail-closed**：隔离名单不可知时不渲染名册数据，只给「隔离名单暂不可用」；
 * - 隔离用户整行过滤掉；`display_name` 为空时兜底显示 user id；
 * - 失败按种类给文案并可重试。
 *
 * 与桌面唯一的有意差异：桌面把名册区块重复挂在**每张目标卡片**里（各自一份状态），
 * 手机端单列布局下改成整页一块（名册与目标无关，重复 N 份只会让人多点 N 次）。
 */
export function CloudLookupRosterSection({
    available
}: {
    available: boolean;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const roster = useMobileCloudLookupStore((state) => state.roster);
    const [expanded, setExpanded] = useState(false);
    const [locationInput, setLocationInput] = useState(
        () => useMobileCloudLookupStore.getState().roster.location
    );
    const [visibleCount, setVisibleCount] = useState(ROSTER_STEP);

    const inputInvalid =
        Boolean(locationInput.trim()) &&
        !isValidMobileCloudLocation(locationInput);

    const submitQuery = () => {
        if (!available || !locationInput.trim() || inputInvalid) {
            return;
        }
        void queryMobileCloudRoster(locationInput);
    };

    const entries = roster.entries;
    const visibleEntries = entries.slice(0, visibleCount);
    const hasMore = entries.length > visibleCount;

    return (
        <CloudLookupSectionShell
            icon={<ClipboardListIcon aria-hidden />}
            title={t('cloudlookup.roster_title')}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
            testId="cloud-lookup-roster-section"
        >
            {!available ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                    data-testid="cloud-lookup-roster-unauthorized"
                >
                    {t('cloudlookup.license_required_description')}
                </p>
            ) : null}

            <div className="relative flex items-center">
                <input
                    type="text"
                    value={locationInput}
                    onChange={(event) => setLocationInput(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            submitQuery();
                        }
                    }}
                    placeholder={t('cloudlookup.roster_input_placeholder')}
                    aria-label={t('cloudlookup.roster_input_label')}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    disabled={!available}
                    data-testid="cloud-lookup-roster-input"
                    className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-xl border pr-12 pl-3.5 font-mono text-sm outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50"
                />
                {locationInput ? (
                    <button
                        type="button"
                        aria-label={t('common.close')}
                        onClick={() => setLocationInput('')}
                        className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                    >
                        <XIcon className="size-4" />
                    </button>
                ) : null}
            </div>

            <button
                type="button"
                disabled={
                    !available ||
                    roster.loading ||
                    !locationInput.trim() ||
                    inputInvalid
                }
                onClick={submitQuery}
                data-testid="cloud-lookup-roster-query"
                className="border-border flex min-h-11 items-center justify-center gap-2 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
            >
                {roster.loading ? <Spinner className="size-4" /> : null}
                {t('cloudlookup.roster_query')}
            </button>

            {inputInvalid ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                >
                    {t('cloudlookup.roster_input_invalid')}
                </p>
            ) : null}

            {roster.loading ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                    role="status"
                    data-testid="cloud-lookup-roster-loading"
                >
                    <Spinner className="size-4" />
                    {t('cloudlookup.roster_loading')}
                </p>
            ) : roster.initialized && !roster.isolationBlocked ? (
                entries.length === 0 ? (
                    <p
                        className="text-muted-foreground text-sm"
                        data-testid="cloud-lookup-roster-empty"
                    >
                        {t('cloudlookup.roster_empty')}
                    </p>
                ) : (
                    <ol className="flex min-w-0 flex-col gap-2">
                        {visibleEntries.map((entry) => {
                            const userId = String(entry.user_id ?? '');
                            const name = mobileCloudRosterName(entry);
                            return (
                                <li
                                    key={`${userId}-${entry.at ?? ''}`}
                                    className="border-border flex min-w-0 flex-col gap-1 rounded-lg border p-2"
                                    data-testid={`cloud-lookup-roster-entry-${userId}`}
                                >
                                    <button
                                        type="button"
                                        onClick={() =>
                                            navigate(
                                                `/friend/${encodeURIComponent(userId)}`
                                            )
                                        }
                                        className="min-h-11 min-w-0 truncate text-left text-sm font-medium"
                                    >
                                        {name}
                                    </button>
                                    <span className="text-muted-foreground font-mono text-xs break-all">
                                        {userId}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {t('cloudlookup.companions_last_seen', {
                                            time:
                                                formatMobileCloudTime(
                                                    entry.at
                                                ) || '—'
                                        })}
                                    </span>
                                </li>
                            );
                        })}
                    </ol>
                )
            ) : null}

            {hasMore ? (
                <button
                    type="button"
                    onClick={() =>
                        setVisibleCount((count) => count + ROSTER_STEP)
                    }
                    data-testid="cloud-lookup-roster-show-more"
                    className="border-border min-h-11 self-center rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('cloudlookup.show_more')}
                </button>
            ) : null}

            {roster.initialized && roster.isolationBlocked ? (
                <p
                    className="text-muted-foreground text-sm leading-relaxed"
                    role="status"
                    data-testid="cloud-lookup-roster-isolation"
                >
                    {t('cloudlookup.isolation_unavailable')}
                </p>
            ) : null}

            {roster.errorKind ? (
                <CloudLookupSectionError
                    message={t(mobileCloudRosterErrorKey(roster.errorKind))}
                    retryLabel={t('common.retry')}
                    onRetry={submitQuery}
                    retryDisabled={roster.loading}
                    testId="cloud-lookup-roster-error"
                />
            ) : null}
        </CloudLookupSectionShell>
    );
}
