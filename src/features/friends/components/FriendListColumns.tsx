import { EyeOffIcon, UserIcon, UserMinusIcon } from 'lucide-react';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { AccountSigilGroup } from '@/components/accounts/AccountSigilGroup';
import { useFriendAccountIdentities } from '@/components/accounts/useFriendAccountIdentities';
import type { AppColumnDef } from '@/components/data-table/appTable';
import { DataTableHeaderLabel } from '@/components/data-table/DataTableSortButton';
import {
    DATA_TABLE_CONTROL_CELL_CLASS_NAME,
    DATA_TABLE_EMPTY_VALUE,
    DATA_TABLE_METADATA_CELL_CLASS_NAME,
    DATA_TABLE_NUMERIC_CELL_CLASS_NAME,
    DATA_TABLE_NUMERIC_HEADER_CLASS_NAME,
    DATA_TABLE_PRIMARY_CELL_CLASS_NAME
} from '@/components/data-table/DataTableView';
import { TimestampText } from '@/components/data-table/TimestampText';
import { LanguageCodeBadge } from '@/components/language/LanguageCodeBadge';
import { BioLinkFavicon } from '@/components/media/BioLinkFavicon';
import { FadeInImage } from '@/components/media/FadeInImage';
import { UserStatusDot } from '@/components/UserStatusDot';
import { getRemappedFriendNumber } from '@/domain/friends/friendNumberRemap';
import { timeToText } from '@/lib/dateTime';
import { cn } from '@/lib/utils';
import {
    getNameColour,
    openExternalLink,
    userImage
} from '@/services/entityMediaService';
import type { UserNameColourStyle } from '@/shared/utils/entityMedia';
import { getTrustColor, type TrustColorMap } from '@/shared/utils/trustColors';
import {
    computeTrustLevel,
    translateTrustLevel
} from '@/shared/utils/userTransforms';
import { usePreferencesStore } from '@/state/preferencesStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import {
    resolveFriendLanguageRows,
    resolveFriendStatusMeta as resolveStatusMeta
} from '../friendListDisplay';
import {
    type FriendListRow,
    friendNumberForSort,
    normalizeFriendListId as normalizeId
} from '../friendListRows';
import { useFriendListSelectedIds } from '../friendListSelectionContext';
import { SortButton } from './FriendListViewParts';

type FriendListColumnsOptions = {
    bulkUnfriendMode: boolean;
    currentUserId: string | null;
    deletingFriendIds: Set<string>;
    onConfirmDeleteFriend(friend: FriendListRow): void;
    onToggleSelectedFriend(friendId: string): void;
    randomUserColours: boolean;
    randomUserColourStyle: UserNameColourStyle;
    /**
     * 好友序号「重编序号」映射（用户 ID → 1..N）；
     * 为 null 表示开关关闭，继续显示官方好友号。
     */
    remappedFriendNumbers: ReadonlyMap<string, number> | null;
};

function parseListNumber(value: unknown): number {
    const parsed = Number.parseInt(String(value ?? 0), 10);
    return Number.isFinite(parsed) ? parsed : 0;
}

function textValue(value: unknown): string {
    return typeof value === 'string' ? value : String(value ?? '');
}

function hasTextValue(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 名字列的信任等级颜色（用法与侧栏 `friendsSidebarModel.resolveTrustNameColour` 对齐）。
 *
 * 顺序：行上自带的 `$userColour` → 等级字段（`$trustClass` 优先，其次
 * `$trustLevel` / `trustLevel` 等级字符串）→ 两者都没有但带 `tags` 时按 tags 现算
 * （保留管理员 / 捣乱者标记）→ 兜底 untrusted。
 *
 * 合成简行（副账号名册）没有 `$trustClass`，只有等级字符串：必须让它走到等级
 * 兜底，而不是被空 tags 现算成 Visitor。
 */
function resolveFriendNameColour(
    row: FriendListRow | null | undefined,
    trustColor: TrustColorMap
): string {
    const userColour = row?.$userColour;
    if (typeof userColour === 'string' && userColour) {
        return userColour;
    }
    const hasTrustClass = Boolean(
        String(row?.$trustClass || row?.trustClass || '').trim()
    );
    const hasTrustLevel =
        hasTextValue(row?.$trustLevel) || hasTextValue(row?.trustLevel);
    if (!hasTrustClass && !hasTrustLevel && Array.isArray(row?.tags)) {
        const trust = computeTrustLevel(
            row.tags,
            typeof row.developerType === 'string' ? row.developerType : ''
        );
        return getTrustColor(
            {
                ...row,
                $trustClass: trust.trustClass,
                $isModerator: trust.isModerator,
                $isTroll: trust.isTroll,
                $isProbableTroll: trust.isProbableTroll
            },
            trustColor
        );
    }
    return getTrustColor(row, trustColor);
}

function FriendListSelectCell({
    friendId,
    friendLabel,
    disabled,
    onToggleSelectedFriend
}: {
    friendId: string;
    friendLabel: string;
    disabled: boolean;
    onToggleSelectedFriend(friendId: string): void;
}) {
    const { t } = useTranslation();
    const selectedFriendIds = useFriendListSelectedIds();

    return (
        <div
            role="presentation"
            className="flex items-center justify-center"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
        >
            <Checkbox
                checked={selectedFriendIds.has(friendId)}
                disabled={disabled}
                aria-label={`${t('common.actions.select')} ${friendLabel}`}
                onCheckedChange={() => onToggleSelectedFriend(friendId)}
            />
        </div>
    );
}

function bioLinks(row: FriendListRow): string[] {
    return Array.isArray(row.bioLinks)
        ? row.bioLinks.map(textValue).filter(Boolean)
        : [];
}

/** 「账号」列单元格：哪些账号与该好友共友（真实名册归属）。 */
function FriendListAccountsCell({ friendId }: { friendId: string }) {
    const identities = useFriendAccountIdentities(friendId);
    return <AccountSigilGroup identities={identities} />;
}

/**
 * 「删好友」单元格：聚合态禁用 + 提示「聚焦账号后可用」。
 *
 * 页面本身已被 AccountBoundPageGate 挡住（聚合态整页不可用），这里是入口层的
 * 第二道闸：任何把页面主体挂进聚合态的路径都不会出现「点了就删」的按钮。
 */
function FriendListUnfriendCell({
    friend,
    disabled,
    onConfirmDeleteFriend
}: {
    friend: FriendListRow;
    disabled: boolean;
    onConfirmDeleteFriend(friend: FriendListRow): void;
}) {
    const { t } = useTranslation();
    const { locked } = useAccountBoundActionLock();

    return (
        <AccountBoundActionTooltip locked={locked}>
            <HintTooltip label={t('table.friendList.unfriend')}>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-destructive size-7"
                    disabled={disabled || locked}
                    onClick={(event) => {
                        event.stopPropagation();
                        onConfirmDeleteFriend(friend);
                    }}
                >
                    <UserMinusIcon data-icon="inline-start" />
                </Button>
            </HintTooltip>
        </AccountBoundActionTooltip>
    );
}

export function useFriendListColumns({
    bulkUnfriendMode,
    currentUserId,
    deletingFriendIds,
    onConfirmDeleteFriend,
    onToggleSelectedFriend,
    randomUserColours,
    randomUserColourStyle,
    remappedFriendNumbers
}: FriendListColumnsOptions) {
    const { t } = useTranslation();
    const trustColor = usePreferencesStore((state) => state.trustColor);
    const isDarkMode =
        typeof document !== 'undefined' &&
        document.documentElement.classList.contains('dark');

    return useMemo<AppColumnDef<FriendListRow>[]>(
        () => [
            {
                id: 'leftSpacer',
                size: 20,
                enableSorting: false,
                enableResizing: false,
                header: (): ReactNode => null,
                cell: (): ReactNode => null
            },
            {
                id: 'bulkSelect',
                size: 55,
                minSize: 55,
                maxSize: 55,
                enableResizing: false,
                enableSorting: false,
                header: (): ReactNode => null,
                cell: ({ row }) => {
                    const friendId = normalizeId(row.original?.id);
                    const friendLabel = row.original?.displayName || friendId;

                    return (
                        <FriendListSelectCell
                            friendId={friendId}
                            friendLabel={friendLabel}
                            disabled={
                                !bulkUnfriendMode ||
                                deletingFriendIds.has(friendId)
                            }
                            onToggleSelectedFriend={onToggleSelectedFriend}
                        />
                    );
                }
            },
            {
                id: 'friendNumber',
                size: 100,
                meta: {
                    label: t('table.friendList.no'),
                    tableHeadClassName: DATA_TABLE_NUMERIC_HEADER_CLASS_NAME,
                    tableCellClassName: DATA_TABLE_NUMERIC_CELL_CLASS_NAME
                },
                // 取值 / 排序一律按官方好友号：重编序号不改顺序，按官方号排出来的
                // 就是重编后的顺序（同号 / 无效号按用户 ID 兜底，与映射的平局规则一致）。
                // 显示值不用 row.getValue：TanStack v9 按行缓存 accessor 结果，只换列
                // 定义不会让行重算，开关切换后 #N 会停在旧值上，所以 cell 直接按映射现算。
                accessorFn: (row) =>
                    parseListNumber(row?.$friendNumber ?? row?.friendNumber),
                sortFn: (rowA, rowB) => {
                    const left = parseListNumber(
                        rowA.original?.$friendNumber ??
                            rowA.original?.friendNumber
                    );
                    const right = parseListNumber(
                        rowB.original?.$friendNumber ??
                            rowB.original?.friendNumber
                    );
                    if (left !== right) {
                        return left - right;
                    }
                    return normalizeId(rowA.original?.id).localeCompare(
                        normalizeId(rowB.original?.id)
                    );
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.no')}
                        descFirst
                        className="ml-auto"
                    />
                ),
                cell: ({ row }) => {
                    const official = parseListNumber(
                        row.original?.$friendNumber ??
                            row.original?.friendNumber
                    );
                    // 开启重编序号时显示 1..N 的连续序号，关闭时显示库里存的原号（带空号）。
                    const displayed =
                        getRemappedFriendNumber(
                            remappedFriendNumbers,
                            normalizeId(row.original?.id)
                        ) || official;
                    return (
                        <span className="tabular-nums">{displayed || ''}</span>
                    );
                }
            },
            {
                id: 'avatar',
                size: 90,
                minSize: 90,
                maxSize: 90,
                enableResizing: false,
                meta: { label: t('table.friendList.avatar') },
                accessorFn: (row) => userImage(row),
                enableSorting: false,
                header: () => (
                    <DataTableHeaderLabel>
                        {t('table.friendList.avatar')}
                    </DataTableHeaderLabel>
                ),
                cell: ({ row }) => {
                    const imageUrl = userImage(row.original);
                    return imageUrl ? (
                        <FadeInImage
                            src={imageUrl}
                            alt={
                                row.original?.displayName ||
                                normalizeId(row.original?.id) ||
                                t('table.friendList.avatar')
                            }
                            loading="lazy"
                            className="size-6 rounded-full object-cover"
                            fallback={
                                <div className="bg-muted text-muted-foreground flex size-6 items-center justify-center rounded-full">
                                    <UserIcon className="size-3" />
                                </div>
                            }
                        />
                    ) : (
                        <div className="bg-muted text-muted-foreground flex size-6 items-center justify-center rounded-full">
                            <UserIcon className="size-3" />
                        </div>
                    );
                }
            },
            {
                id: 'displayName',
                size: 200,
                enableHiding: false,
                meta: {
                    label: t('table.friendList.displayName'),
                    stretch: true,
                    tableCellClassName: DATA_TABLE_PRIMARY_CELL_CLASS_NAME
                },
                accessorFn: (row) => row?.displayName || '',
                enableSorting: false,
                header: () => (
                    <DataTableHeaderLabel>
                        {t('table.friendList.displayName')}
                    </DataTableHeaderLabel>
                ),
                cell: ({ row }) => {
                    const friend = row.original;
                    const friendId = normalizeId(friend?.id);
                    // 随机配色关闭时按信任等级着色（否则名字一律是默认前景色）。
                    const nameStyle =
                        randomUserColours && friendId
                            ? {
                                  color: getNameColour(
                                      friendId,
                                      isDarkMode,
                                      randomUserColourStyle
                                  )
                              }
                            : {
                                  color: resolveFriendNameColour(
                                      friend,
                                      trustColor
                                  )
                              };
                    return (
                        <span className="name truncate" style={nameStyle}>
                            {friend?.displayName || ''}
                        </span>
                    );
                }
            },
            {
                id: 'rank',
                size: 140,
                meta: { label: t('table.friendList.rank') },
                accessorFn: (row) => parseListNumber(row?.$trustSortNum),
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.rank')}
                    />
                ),
                cell: ({ row }) => (
                    <span
                        className={cn(
                            'text-sm',
                            textValue(row.original?.$trustClass)
                        )}
                    >
                        {translateTrustLevel(
                            textValue(row.original?.$trustLevel),
                            t
                        )}
                    </span>
                )
            },
            {
                id: 'status',
                size: 220,
                meta: { label: t('table.friendList.status') },
                accessorFn: (row) => resolveStatusMeta(row).sortRank,
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.status')}
                    />
                ),
                sortFn: (rowA, rowB) => {
                    const left = resolveStatusMeta(rowA.original);
                    const right = resolveStatusMeta(rowB.original);
                    if (left.sortRank !== right.sortRank) {
                        return left.sortRank - right.sortRank;
                    }
                    return (
                        friendNumberForSort(rowA.original) -
                        friendNumberForSort(rowB.original)
                    );
                },
                cell: ({ row }) => {
                    const status = resolveStatusMeta(row.original);
                    return (
                        <span className="flex min-w-0 items-center gap-2">
                            <UserStatusDot
                                statusDotClassName={status.statusDotClassName}
                                className="size-2.5 shrink-0"
                                variant="inline"
                            />
                            {status.label ? (
                                <span className="truncate">{status.label}</span>
                            ) : null}
                        </span>
                    );
                }
            },
            {
                // 「账号」列：72px 固定、不可排序；数据为真实名册归属。
                id: 'accounts',
                size: 72,
                minSize: 72,
                maxSize: 72,
                enableResizing: false,
                enableSorting: false,
                meta: {
                    label: t('accounts.accounts_column'),
                    tableCellClassName: DATA_TABLE_CONTROL_CELL_CLASS_NAME
                },
                header: () => (
                    <DataTableHeaderLabel>
                        {t('accounts.accounts_column')}
                    </DataTableHeaderLabel>
                ),
                cell: ({ row }) => (
                    <FriendListAccountsCell
                        friendId={normalizeId(row.original?.id)}
                    />
                )
            },
            {
                id: 'language',
                accessorFn: (row) =>
                    resolveFriendLanguageRows(row)
                        .map((entry) => entry?.value || '')
                        .join('\u0000'),
                size: 160,
                meta: { label: t('table.friendList.language') },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.language')}
                    />
                ),
                cell: ({ row }) => {
                    const languages = resolveFriendLanguageRows(row.original);
                    return languages.length ? (
                        <div className="flex flex-wrap items-center gap-1">
                            {languages.map((entry) => (
                                <LanguageCodeBadge
                                    key={entry.key}
                                    languageKey={entry.key}
                                    nativeName={entry.value}
                                />
                            ))}
                        </div>
                    ) : null;
                }
            },
            {
                id: 'bioLink',
                accessorFn: (row) => bioLinks(row).join('\u0000'),
                size: 140,
                enableSorting: false,
                meta: {
                    label: t('table.friendList.bioLink'),
                    tableCellClassName: DATA_TABLE_CONTROL_CELL_CLASS_NAME
                },
                header: () => (
                    <DataTableHeaderLabel>
                        {t('table.friendList.bioLink')}
                    </DataTableHeaderLabel>
                ),
                cell: ({ row }) => {
                    const links = bioLinks(row.original);
                    return links.length ? (
                        <div className="flex items-center gap-1.5">
                            {links.map((link) => (
                                <Tooltip key={link}>
                                    <TooltipTrigger
                                        render={
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon-sm"
                                                className="size-6 hover:bg-transparent hover:opacity-70"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    openExternalLink(link);
                                                }}
                                            >
                                                <BioLinkFavicon link={link} />
                                            </Button>
                                        }
                                    />
                                    <TooltipContent>{link}</TooltipContent>
                                </Tooltip>
                            ))}
                        </div>
                    ) : null;
                }
            },
            {
                id: 'joinCount',
                accessorFn: (row) => parseListNumber(row?.$joinCount),
                size: 120,
                meta: {
                    label: t('table.friendList.joinCount'),
                    tableHeadClassName: DATA_TABLE_NUMERIC_HEADER_CLASS_NAME,
                    tableCellClassName: DATA_TABLE_NUMERIC_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.joinCount')}
                        className="ml-auto"
                    />
                ),
                cell: ({ row }) => (
                    <span className="block">
                        {row.original?.$joinCount || DATA_TABLE_EMPTY_VALUE}
                    </span>
                )
            },
            {
                id: 'timeTogether',
                accessorFn: (row) => parseListNumber(row?.$timeSpent),
                size: 150,
                meta: {
                    label: t('table.friendList.timeTogether'),
                    tableHeadClassName: DATA_TABLE_NUMERIC_HEADER_CLASS_NAME,
                    tableCellClassName: DATA_TABLE_NUMERIC_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.timeTogether')}
                        className="ml-auto"
                    />
                ),
                cell: ({ row }) => {
                    const timeSpent = parseListNumber(row.original?.$timeSpent);
                    return (
                        <span className="block">
                            {timeSpent
                                ? timeToText(timeSpent)
                                : DATA_TABLE_EMPTY_VALUE}
                        </span>
                    );
                }
            },
            {
                id: 'lastSeen',
                accessorFn: (row) => row?.$lastSeen || '',
                size: 180,
                meta: {
                    label: t('table.friendList.lastSeen'),
                    tableCellClassName: DATA_TABLE_METADATA_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.lastSeen')}
                    />
                ),
                cell: ({ row }) => (
                    <TimestampText
                        value={row.original?.$lastSeen}
                        format="long"
                        tooltip={false}
                        emptyText={DATA_TABLE_EMPTY_VALUE}
                    />
                )
            },
            {
                id: 'mutualFriends',
                accessorFn: (row) => parseListNumber(row?.$mutualCount),
                size: 140,
                meta: {
                    label: t('table.friendList.mutualFriends'),
                    tableHeadClassName: DATA_TABLE_NUMERIC_HEADER_CLASS_NAME,
                    tableCellClassName: DATA_TABLE_NUMERIC_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.mutualFriends')}
                        className="ml-auto"
                    />
                ),
                cell: ({ row }) => {
                    const count = parseListNumber(row.original?.$mutualCount);
                    const optedOut = Boolean(row.original?.$mutualOptedOut);
                    return count || optedOut ? (
                        <span className="flex items-center justify-end gap-1">
                            {count || ''}
                            {optedOut ? (
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <span className="inline-flex">
                                                <EyeOffIcon className="text-muted-foreground size-3.5" />
                                            </span>
                                        }
                                    />
                                    <TooltipContent side="top">
                                        {t('table.friendList.mutualOptedOut')}
                                    </TooltipContent>
                                </Tooltip>
                            ) : null}
                        </span>
                    ) : null;
                }
            },
            {
                id: 'lastActivity',
                accessorFn: (row) => textValue(row?.last_activity),
                size: 200,
                meta: {
                    label: t('table.friendList.lastActivity'),
                    tableCellClassName: DATA_TABLE_METADATA_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.lastActivity')}
                    />
                ),
                cell: ({ row }) => (
                    <TimestampText
                        value={row.original?.last_activity}
                        format="long"
                        tooltip={false}
                        emptyText={DATA_TABLE_EMPTY_VALUE}
                    />
                )
            },
            {
                id: 'lastLogin',
                accessorFn: (row) => textValue(row?.last_login),
                size: 200,
                meta: {
                    label: t('table.friendList.lastLogin'),
                    tableCellClassName: DATA_TABLE_METADATA_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.lastLogin')}
                    />
                ),
                cell: ({ row }) => (
                    <TimestampText
                        value={row.original?.last_login}
                        format="long"
                        tooltip={false}
                        emptyText={DATA_TABLE_EMPTY_VALUE}
                    />
                )
            },
            {
                id: 'dateJoined',
                accessorFn: (row) => textValue(row?.date_joined),
                size: 140,
                meta: {
                    label: t('table.friendList.dateJoined'),
                    tableCellClassName: DATA_TABLE_METADATA_CELL_CLASS_NAME
                },
                header: ({ column }) => (
                    <SortButton
                        column={column}
                        label={t('table.friendList.dateJoined')}
                    />
                ),
                cell: ({ row }) => (
                    <span>{textValue(row.original?.date_joined)}</span>
                )
            },
            {
                id: 'unfriend',
                size: 100,
                minSize: 100,
                maxSize: 100,
                enableResizing: false,
                enableSorting: false,
                meta: {
                    label: t('table.friendList.unfriend'),
                    tableCellClassName: DATA_TABLE_CONTROL_CELL_CLASS_NAME
                },
                header: () => (
                    <DataTableHeaderLabel>
                        {t('table.friendList.unfriend')}
                    </DataTableHeaderLabel>
                ),
                cell: ({ row }) => {
                    const friendId = normalizeId(row.original?.id);
                    return (
                        <FriendListUnfriendCell
                            friend={row.original}
                            disabled={
                                !currentUserId ||
                                deletingFriendIds.has(friendId)
                            }
                            onConfirmDeleteFriend={onConfirmDeleteFriend}
                        />
                    );
                }
            }
        ],
        [
            bulkUnfriendMode,
            currentUserId,
            deletingFriendIds,
            isDarkMode,
            onConfirmDeleteFriend,
            onToggleSelectedFriend,
            randomUserColours,
            randomUserColourStyle,
            remappedFriendNumbers,
            t,
            trustColor
        ]
    );
}
