// 我的歌单页：登录账号后最常用的入口——创建的歌单（含「喜欢的音乐」）与收藏的歌单。
// 只读列表 + 点击进歌单详情，新歌单的增删改仍由网易云客户端负责。

import { useTranslation } from 'react-i18next';

import { commands } from '@/platform/tauri/bindings';
import { isRecord } from '@/shared/utils/record';

import type { PlaylistCard } from '../client/types';
import { PlaylistCardGrid } from './CardGrid';
import { usePageResource } from './hooks/usePageResource';
import {
    CardGridSkeleton,
    LoginRequired,
    PAGE_CLASS,
    SectionBody,
    SectionHeader,
    type PageActions
} from './shared';

type MyPlaylistsData = {
    created: PlaylistCard[];
    collected: PlaylistCard[];
};

function parsePlaylists(value: unknown): PlaylistCard[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const playlists: PlaylistCard[] = [];
    for (const entry of value) {
        if (!isRecord(entry)) {
            continue;
        }
        const id = Number(entry.id);
        if (!Number.isFinite(id) || id <= 0) {
            continue;
        }
        const trackCount = Number(entry.trackCount);
        const playCount = Number(entry.playCount);
        playlists.push({
            id,
            name: typeof entry.name === 'string' ? entry.name.trim() : '',
            cover:
                typeof entry.coverImgUrl === 'string' ? entry.coverImgUrl : '',
            trackCount: Number.isFinite(trackCount) ? trackCount : 0,
            playCount: Number.isFinite(playCount) ? playCount : 0,
            creatorName: ''
        });
    }
    return playlists;
}

/** 「xxx喜欢的音乐」排最前，和侧栏的创建歌单顺序一致。 */
function sortCreated(playlists: PlaylistCard[]): PlaylistCard[] {
    return [...playlists].sort(
        (a, b) =>
            Number(b.name.endsWith('喜欢的音乐')) -
            Number(a.name.endsWith('喜欢的音乐'))
    );
}

export function MyPlaylistsPage({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    const resource = usePageResource<MyPlaylistsData>(
        `my-playlists:${actions.loggedIn ? 'in' : 'out'}`,
        async () => {
            if (!actions.loggedIn) {
                return { created: [], collected: [] };
            }
            const value: unknown = await commands.neteaseMyPlaylists();
            const record = isRecord(value) ? value : {};
            return {
                created: sortCreated(parsePlaylists(record.created)),
                collected: parsePlaylists(record.collected)
            };
        }
    );
    const created = resource.data?.created ?? [];
    const collected = resource.data?.collected ?? [];

    return (
        <div className={PAGE_CLASS} data-testid="ne-page-my-playlists">
            <h1 className="text-2xl font-bold text-(--ne-text)">
                {t('view.netease_client.nav_my_playlists')}
            </h1>
            {!actions.loggedIn || resource.status === 'login' ? (
                <LoginRequired onLogin={actions.onLogin} />
            ) : (
                <>
                    <section
                        className="flex min-w-0 flex-col gap-3"
                        data-testid="ne-my-playlists-created"
                    >
                        <SectionHeader
                            title={t('view.netease_client.group_created')}
                        />
                        <SectionBody
                            status={resource.status}
                            error={resource.error}
                            isEmpty={created.length === 0}
                            emptyMessage={t(
                                'view.netease_client.playlists_empty'
                            )}
                            skeleton={<CardGridSkeleton count={4} />}
                            onRetry={resource.reload}
                            onLogin={actions.onLogin}
                        >
                            <PlaylistCardGrid
                                playlists={created}
                                onOpen={actions.onOpenPlaylist}
                            />
                        </SectionBody>
                    </section>
                    <section
                        className="flex min-w-0 flex-col gap-3"
                        data-testid="ne-my-playlists-collected"
                    >
                        <SectionHeader
                            title={t('view.netease_client.group_collected')}
                        />
                        <SectionBody
                            status={resource.status}
                            error={resource.error}
                            isEmpty={collected.length === 0}
                            emptyMessage={t(
                                'view.netease_client.playlists_empty'
                            )}
                            skeleton={<CardGridSkeleton count={4} />}
                            onRetry={resource.reload}
                            onLogin={actions.onLogin}
                        >
                            <PlaylistCardGrid
                                playlists={collected}
                                onOpen={actions.onOpenPlaylist}
                            />
                        </SectionBody>
                    </section>
                </>
            )}
        </div>
    );
}
