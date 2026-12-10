// DLCX 输入解析 (移植自旧版 VRCX-src\src\services\dlcxResolve.js):
// 名称 → 用户 ID 的解析管线 —— 直接 ID / 链接不查库; 本地唯一命中直接选中;
// 否则仅在显式提交时调用一次 VRChat 官方搜索。
//
// 旧版依赖 Vue/Pinia (userStore / friendStore / database), 这里换成 v-next 的
// gameLogRepository / friendRosterStore / vrchatSearchRepository, 纯函数部分
// (classifyPlayerInput / mergePlayerCandidates) 保持原样, 便于单测。

import gameLogRepository from '@/repositories/gameLogRepository';
import vrchatSearchRepository from '@/repositories/vrchatSearchRepository';
import { userImage } from '@/services/entityMediaService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

export type PlayerCandidateSource = 'local' | 'friend' | 'vrc';

export type PlayerCandidate = {
    usrId: string;
    displayName: string;
    source: PlayerCandidateSource;
    avatar?: string;
    lastSeen?: string;
};

export type PlayerResolution = {
    status: 'selected' | 'multiple' | 'notFound' | 'empty';
    candidate?: PlayerCandidate;
    candidates: PlayerCandidate[];
    vrcUnavailable?: boolean;
    vrcReason?: 'loggedOut' | 'error';
};

// 旧版 dlcxMerge.extractUsrId: 从任意文本 (usr_id / VRChat URL / 分享文本) 提取。
const USR_ID_REGEX = /usr_[0-9a-f-]{36}/i;
// v-next 的 ID 归一形态 (dlcxSettingsStore / dlcxWatchlistStore 的 normalize):
// 整串就是 ID 时即使长度不足 36 也按 ID 处理, 与云端查询页输入框一致。
const BARE_USR_ID_REGEX = /^usr_[a-z0-9-]+$/i;

/** 从任意文本 (usr_id / VRChat URL / 分享文本) 提取 usr_id, 未命中返回空串。 */
export function extractUsrId(text: unknown): string {
    const value = String(text ?? '').trim();
    if (!value) {
        return '';
    }
    const match = value.match(USR_ID_REGEX);
    if (match) {
        return match[0];
    }
    return BARE_USR_ID_REGEX.test(value) ? value : '';
}

export class VrcSearchUnavailableError extends Error {
    readonly reason: 'loggedOut' | 'error';

    constructor(reason: 'loggedOut' | 'error', cause?: unknown) {
        super(
            reason === 'loggedOut'
                ? 'VRChat login is required'
                : 'VRChat user search failed',
            { cause }
        );
        this.name = 'VrcSearchUnavailableError';
        this.reason = reason;
    }
}

/**
 * usr_id / 含 usr_id 的 URL 或文本沿用直接提取路径, 其余按显示名解析。
 */
export function classifyPlayerInput(text: unknown): {
    type: 'usrId' | 'urlWithUsr' | 'name';
    value: string;
} {
    const value = String(text ?? '').trim();
    const usrId = extractUsrId(value);
    if (usrId) {
        return { type: value === usrId ? 'usrId' : 'urlWithUsr', value: usrId };
    }
    return { type: 'name', value };
}

/** 精确匹配优先，其次好友、本地日志、VRChat。 */
function candidateRank(candidate: PlayerCandidate, query: string): number[] {
    const exact =
        candidate.displayName.localeCompare(query, undefined, {
            sensitivity: 'accent'
        }) === 0;
    const sourceRank: Record<PlayerCandidateSource, number> = {
        friend: 0,
        local: 1,
        vrc: 2
    };
    return [exact ? 0 : 1, sourceRank[candidate.source] ?? 3];
}

function compareRank(a: number[], b: number[]): number {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const result = (a[index] ?? 0) - (b[index] ?? 0);
        if (result) {
            return result;
        }
    }
    return 0;
}

/**
 * 合并候选并按 usrId 去重。同 ID 优先保留更高优先级来源，同时补齐头像与最近出现时间。
 */
export function mergePlayerCandidates(
    candidates: readonly Partial<PlayerCandidate>[] | null | undefined,
    query: string,
    limit = 10
): PlayerCandidate[] {
    const normalizedQuery = String(query ?? '').trim();
    const byId = new Map<
        string,
        { candidate: PlayerCandidate; rank: number[] }
    >();
    for (const raw of candidates || []) {
        const usrId = extractUsrId(raw?.usrId);
        if (!usrId || usrId !== raw?.usrId) {
            continue;
        }
        const candidate: PlayerCandidate = {
            usrId,
            displayName: String(raw.displayName || usrId),
            source: (raw.source || 'local') as PlayerCandidateSource,
            avatar: raw.avatar || '',
            lastSeen: raw.lastSeen || ''
        };
        const rank = candidateRank(candidate, normalizedQuery);
        const existing = byId.get(usrId);
        if (!existing) {
            byId.set(usrId, { candidate, rank });
            continue;
        }
        const preferred =
            compareRank(rank, existing.rank) < 0
                ? candidate
                : existing.candidate;
        const other = preferred === candidate ? existing.candidate : candidate;
        const merged: PlayerCandidate = {
            ...preferred,
            avatar: preferred.avatar || other.avatar,
            lastSeen: preferred.lastSeen || other.lastSeen
        };
        if (other.lastSeen && other.lastSeen > (merged.lastSeen || '')) {
            merged.lastSeen = other.lastSeen;
        }
        byId.set(usrId, {
            candidate: merged,
            rank: candidateRank(merged, normalizedQuery)
        });
    }
    return [...byId.values()]
        .sort((a, b) => {
            const rankResult = compareRank(a.rank, b.rank);
            if (rankResult) {
                return rankResult;
            }
            const lastSeenResult = String(b.candidate.lastSeen).localeCompare(
                String(a.candidate.lastSeen)
            );
            if (lastSeenResult) {
                return lastSeenResult;
            }
            return a.candidate.displayName.localeCompare(
                b.candidate.displayName,
                undefined,
                { sensitivity: 'base' }
            );
        })
        .slice(0, limit)
        .map(({ candidate }) => candidate);
}

function candidateAvatar(user: unknown): string {
    const record = (user ?? {}) as Record<string, unknown>;
    const iconUrl =
        record.userIcon ||
        record.userIconUrl ||
        record.iconUrl ||
        record.profilePicOverride ||
        record.currentAvatarThumbnailImageUrl ||
        record.currentAvatarImageUrl ||
        '';
    return userImage({ iconUrl: String(iconUrl || '') }, 96);
}

/**
 * 本地日志精确 + 模糊查询与好友列表过滤。日志查询失败时仍返回可用的好友候选。
 */
export async function resolveLocalCandidates(
    name: string
): Promise<PlayerCandidate[]> {
    const query = String(name ?? '').trim();
    if (!query) {
        return [];
    }
    const [exactResult, fuzzyResult] = await Promise.allSettled([
        gameLogRepository.getUserIdFromDisplayName(query),
        gameLogRepository.searchGameLogDatabase(
            query,
            ['OnPlayerJoined', 'OnPlayerLeft'],
            [],
            5
        )
    ]);
    const candidates: PlayerCandidate[] = [];
    if (
        exactResult.status === 'fulfilled' &&
        extractUsrId(exactResult.value) === exactResult.value
    ) {
        candidates.push({
            usrId: String(exactResult.value),
            displayName: query,
            source: 'local'
        });
    }
    if (fuzzyResult.status === 'fulfilled') {
        for (const row of fuzzyResult.value || []) {
            if (!extractUsrId(row?.userId)) {
                continue;
            }
            candidates.push({
                usrId: String(row.userId),
                displayName: row.displayName || String(row.userId),
                source: 'local',
                lastSeen: row.created_at || ''
            });
        }
    }
    const foldedQuery = query.toLocaleLowerCase();
    const { friendsById } = useFriendRosterStore.getState();
    for (const friend of Object.values(friendsById || {})) {
        const friendId = String(friend?.id || '');
        if (!friendId || !extractUsrId(friendId)) {
            continue;
        }
        const displayName = String(friend?.displayName || '');
        if (!displayName.toLocaleLowerCase().includes(foldedQuery)) {
            continue;
        }
        candidates.push({
            usrId: friendId,
            displayName: displayName || friendId,
            source: 'friend',
            avatar: candidateAvatar(friend)
        });
    }
    return mergePlayerCandidates(candidates, query);
}

/**
 * 仅在显式提交时由解析管线调用，避免对官方搜索接口进行逐键轮询。
 * @throws {VrcSearchUnavailableError} 未登录或官方搜索失败
 */
export async function searchVrcCandidates(
    name: string
): Promise<PlayerCandidate[]> {
    const query = String(name ?? '').trim();
    const currentUserId =
        useRuntimeStore.getState().auth.currentUserId?.trim() || '';
    if (!currentUserId) {
        throw new VrcSearchUnavailableError('loggedOut');
    }
    try {
        const response = await vrchatSearchRepository.getUsers({
            search: query,
            n: 10,
            offset: 0
        });
        const rows = Array.isArray(response?.json) ? response.json : [];
        const candidates: PlayerCandidate[] = [];
        for (const user of rows) {
            const userId = String((user as { id?: string })?.id || '');
            if (!extractUsrId(userId)) {
                continue;
            }
            candidates.push({
                usrId: userId,
                displayName:
                    String(
                        (user as { displayName?: string })?.displayName || ''
                    ) || userId,
                source: 'vrc',
                avatar: candidateAvatar(user)
            });
        }
        return mergePlayerCandidates(candidates, query);
    } catch (error) {
        throw new VrcSearchUnavailableError('error', error);
    }
}

function directCandidate(usrId: string): PlayerCandidate {
    return {
        usrId,
        displayName: usrId,
        source: 'local',
        avatar: '',
        lastSeen: ''
    };
}

export type ResolvePlayerInputDependencies = {
    resolveLocal?: (name: string) => Promise<PlayerCandidate[]>;
    searchVrc?: (name: string) => Promise<PlayerCandidate[]>;
};

/**
 * 显式提交解析管线：直接 ID 不查库；本地唯一命中直接选中；否则仅调用一次 VRChat 搜索。
 */
export async function resolvePlayerInput(
    text: string,
    dependencies: ResolvePlayerInputDependencies = {}
): Promise<PlayerResolution> {
    const input = classifyPlayerInput(text);
    if (!input.value) {
        return { status: 'empty', candidates: [] };
    }
    if (input.type !== 'name') {
        return {
            status: 'selected',
            candidate: directCandidate(input.value),
            candidates: []
        };
    }
    const resolveLocal = dependencies.resolveLocal || resolveLocalCandidates;
    const searchVrc = dependencies.searchVrc || searchVrcCandidates;
    const localCandidates = await resolveLocal(input.value);
    if (localCandidates.length === 1) {
        return {
            status: 'selected',
            candidate: localCandidates[0],
            candidates: localCandidates
        };
    }
    let vrcCandidates: PlayerCandidate[] = [];
    let vrcUnavailable = false;
    let vrcReason: 'loggedOut' | 'error' | undefined;
    try {
        vrcCandidates = await searchVrc(input.value);
    } catch (error) {
        vrcUnavailable = true;
        vrcReason =
            error instanceof VrcSearchUnavailableError ? error.reason : 'error';
    }
    const candidates = mergePlayerCandidates(
        [...localCandidates, ...vrcCandidates],
        input.value
    );
    if (candidates.length === 1) {
        return {
            status: 'selected',
            candidate: candidates[0],
            candidates,
            vrcUnavailable,
            vrcReason
        };
    }
    if (candidates.length > 1) {
        return { status: 'multiple', candidates, vrcUnavailable, vrcReason };
    }
    return { status: 'notFound', candidates: [], vrcUnavailable, vrcReason };
}
