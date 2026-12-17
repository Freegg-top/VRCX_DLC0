// 网易云程序侧命令的类型化封装。
// 命令返回的是 `JsonValue`（unknown），这里收窄成界面直接可用的形状，
// 缺字段时给空值，免得界面到处判空。

import { commands } from '@/platform/tauri/bindings';

import {
    NETEASE_PREVIEW_LEVEL,
    normalizeQrStatus,
    normalizeSession,
    type NeteaseDailyRecommend,
    type NeteaseLyric,
    type NeteaseMyPlaylists,
    type NeteasePlaylistDetail,
    type NeteaseQrPoll,
    type NeteaseSearchResult,
    type NeteaseSession,
    type NeteaseSongUrl
} from './neteaseMusicModel';

export type NeteaseQrNew = {
    unikey: string;
    qrImageDataUrl: string;
};

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object'
        ? (value as Record<string, unknown>)
        : {};
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function asText(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function asCount(value: unknown): number {
    const count = Number(value);
    return Number.isFinite(count) ? count : 0;
}

/** 本地会话（不发网络请求），界面启动时先读它。 */
export async function neteaseSessionGet(): Promise<NeteaseSession> {
    return normalizeSession(await commands.neteaseSessionGet());
}

export async function neteaseLogout(): Promise<void> {
    await commands.neteaseLogout();
}

export async function neteaseQrNew(): Promise<NeteaseQrNew> {
    const raw = asRecord(await commands.neteaseQrNew());
    return {
        unikey: asText(raw.unikey),
        qrImageDataUrl: asText(raw.qrImageDataUrl)
    };
}

export async function neteaseQrPoll(unikey: string): Promise<NeteaseQrPoll> {
    const raw = asRecord(await commands.neteaseQrPoll(unikey));
    return {
        status: normalizeQrStatus(raw.status),
        code: asCount(raw.code),
        session: raw.session ? normalizeSession(raw.session) : null
    };
}

export async function neteaseSearch(input: {
    keyword: string;
    limit?: number;
    offset?: number;
}): Promise<NeteaseSearchResult> {
    const raw = asRecord(
        await commands.neteaseSearch(
            input.keyword,
            input.limit ?? null,
            input.offset ?? null
        )
    );
    const songs = asArray(raw.songs) as NeteaseSearchResult['songs'];
    return {
        songs,
        songCount: asCount(raw.songCount ?? songs.length)
    };
}

export async function neteaseMyPlaylists(): Promise<NeteaseMyPlaylists> {
    const raw = asRecord(await commands.neteaseMyPlaylists());
    return {
        created: asArray(raw.created) as NeteaseMyPlaylists['created'],
        collected: asArray(raw.collected) as NeteaseMyPlaylists['collected']
    };
}

export async function neteasePlaylistDetail(
    id: number
): Promise<NeteasePlaylistDetail> {
    const raw = asRecord(await commands.neteasePlaylistDetail(id));
    const tracks = asArray(raw.tracks) as NeteasePlaylistDetail['tracks'];
    return {
        id: asCount(raw.id ?? id),
        name: asText(raw.name),
        coverImgUrl: asText(raw.coverImgUrl),
        trackCount: asCount(raw.trackCount ?? tracks.length),
        tracks
    };
}

export async function neteaseDailyRecommend(): Promise<NeteaseDailyRecommend> {
    const raw = asRecord(await commands.neteaseDailyRecommend());
    return {
        date: asText(raw.date),
        songs: asArray(raw.songs) as NeteaseDailyRecommend['songs']
    };
}

/** 试听：默认极高音质。返回项里 `code === 200 && url` 才可播。 */
export async function neteaseSongUrls(
    ids: number[],
    level: string = NETEASE_PREVIEW_LEVEL
): Promise<NeteaseSongUrl[]> {
    const raw = await commands.neteaseSongUrls(ids, level);
    return asArray(raw) as NeteaseSongUrl[];
}

export async function neteaseLyric(id: number): Promise<NeteaseLyric> {
    const raw = asRecord(await commands.neteaseLyric(id));
    return {
        original: asText(raw.original),
        translation: asText(raw.translation)
    };
}

/** 本机登录的 `MUSIC_U=…`，只用于导入网站绑定。 */
export async function neteaseExportCookie(): Promise<string> {
    return commands.neteaseExportCookie();
}
