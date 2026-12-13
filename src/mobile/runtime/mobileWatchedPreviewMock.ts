import type { WatchedUser } from '../bindings';

/**
 * 仅供本地视觉自检的关注玩家假数据。
 *
 * **只能被 `./mobileWatchedPreviewFlag` 动态 import**：正式构建里那个 `import()`
 * 分支是死代码，这个模块不会进产物。
 *
 * 目的：在浏览器里用手机尺寸核对行版式、账号纹章、长名字截断、虚拟滚动与
 * 动作面板 / 共同好友抽屉。数据按账号分表（与后端同构），聚合态由控制器的
 * 逐账号合并逻辑处理 —— 同一玩家被两个账号关注时故意放了重叠行。
 */

const SELF = 'usr_preview_self';
const ALT = 'usr_preview_alt';
const THIRD = 'usr_preview_third';

const NAMES = [
    'Alice',
    'Bob',
    'Carol',
    'Dave',
    'Erin',
    'Frank',
    'Grace',
    'Heidi',
    'Ivan',
    'Judy',
    'Mallory',
    'Niaj'
];

function avatarDataUri(index: number): string {
    const hue = (index * 47) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88"><rect width="88" height="88" fill="hsl(${hue} 60% 55%)"/><text x="50%" y="54%" font-size="40" font-family="sans-serif" fill="#fff" text-anchor="middle" dominant-baseline="middle">${String.fromCharCode(65 + (index % 26))}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function watchedRow(
    index: number,
    ownerUserId: string,
    minutesAgo: number
): WatchedUser {
    return {
        userId: `usr_watched_${String(index).padStart(3, '0')}`,
        displayName: `${NAMES[index % NAMES.length]} ${index}${
            index === 3 ? '（名字特别长用来检查截断）' : ''
        }`,
        addedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString()
    };
}

type PreviewState = {
    rowsByOwner: Record<string, WatchedUser[]>;
    mutualByUserId: Record<
        string,
        {
            mutualFriendIds: string[];
            watchedMutualUserIds: string[];
            lastRefreshedAt: string;
        }
    >;
};

function buildState(): PreviewState {
    const selfRows: WatchedUser[] = [];
    for (let index = 0; index < 48; index += 1) {
        selfRows.push(watchedRow(index, SELF, index * 90));
    }
    const altRows: WatchedUser[] = [];
    for (let index = 40; index < 52; index += 1) {
        // 40–47 与活跃账号重叠：聚合态只出一行、挂两枚账号纹章。
        altRows.push(watchedRow(index, ALT, index * 120));
    }
    const thirdRows: WatchedUser[] = [
        watchedRow(60, THIRD, 60 * 24),
        watchedRow(61, THIRD, 60 * 48)
    ];

    const mutualByUserId: PreviewState['mutualByUserId'] = {};
    for (let index = 0; index < 64; index += 1) {
        mutualByUserId[`usr_watched_${String(index).padStart(3, '0')}`] = {
            mutualFriendIds: [
                `usr_mock_${String(index % 9).padStart(4, '0')}`,
                `usr_mock_${String((index + 3) % 9).padStart(4, '0')}`,
                `usr_mock_${String((index + 5) % 9).padStart(4, '0')}`
            ],
            watchedMutualUserIds: [],
            lastRefreshedAt: new Date(Date.now() - 15 * 60_000).toISOString()
        };
    }

    return {
        rowsByOwner: {
            [SELF]: selfRows,
            [ALT]: altRows,
            [THIRD]: thirdRows
        },
        mutualByUserId
    };
}

let state: PreviewState | null = null;

function readState(): PreviewState {
    state ??= buildState();
    return state;
}

function resolveOwner(ownerUserIds: string[] | null): string[] {
    if (!ownerUserIds?.length) {
        return [SELF];
    }
    return ownerUserIds;
}

function ownerKey(ownerUserId: string | null): string {
    return ownerUserId?.trim() || SELF;
}

export const mobileWatchedPreviewApi = {
    /** 关注列表（`null` = 当前会话账号；数组 = 这些账号合并）。 */
    list(ownerUserIds: string[] | null): WatchedUser[] {
        const preview = readState();
        const owners = resolveOwner(ownerUserIds);
        const merged = new Map<string, WatchedUser>();
        for (const ownerUserId of owners) {
            for (const row of preview.rowsByOwner[ownerUserId] ?? []) {
                const existing = merged.get(row.userId);
                if (!existing || row.addedAt < existing.addedAt) {
                    merged.set(row.userId, row);
                }
            }
        }
        return [...merged.values()];
    },

    add(
        userId: string,
        displayName: string,
        ownerUserId: string | null
    ): WatchedUser {
        const preview = readState();
        const owner = ownerKey(ownerUserId);
        const rows = (preview.rowsByOwner[owner] ??= []);
        const existing = rows.find((row) => row.userId === userId);
        if (existing) {
            existing.displayName = displayName;
            return { ...existing };
        }
        const row: WatchedUser = {
            userId,
            displayName,
            addedAt: new Date().toISOString()
        };
        rows.unshift(row);
        return { ...row };
    },

    remove(userId: string, ownerUserId: string | null): boolean {
        const preview = readState();
        const owner = ownerKey(ownerUserId);
        const rows = preview.rowsByOwner[owner] ?? [];
        const index = rows.findIndex((row) => row.userId === userId);
        if (index < 0) {
            return false;
        }
        rows.splice(index, 1);
        return true;
    },

    toggle(
        userId: string,
        displayName: string,
        ownerUserId: string | null
    ): boolean {
        const preview = readState();
        const owner = ownerKey(ownerUserId);
        const rows = (preview.rowsByOwner[owner] ??= []);
        const index = rows.findIndex((row) => row.userId === userId);
        if (index >= 0) {
            rows.splice(index, 1);
            return false;
        }
        rows.unshift({
            userId,
            displayName,
            addedAt: new Date().toISOString()
        });
        return true;
    },

    mutualFriends(userId: string) {
        const preview = readState();
        return (
            preview.mutualByUserId[userId] ?? {
                mutualFriendIds: [],
                watchedMutualUserIds: [],
                lastRefreshedAt: ''
            }
        );
    },

    /** 行档案（头像 / 实时展示名）。 */
    profile(userId: string): { displayName: string; iconUrl: string } {
        const index = Number.parseInt(userId.replace(/\D+/g, ''), 10) || 0;
        return {
            displayName: `${NAMES[index % NAMES.length]} ${index}`,
            iconUrl: index % 6 === 5 ? '' : avatarDataUri(index)
        };
    }
};
