// 最近播放：播放核心保存的本地记录（最近 100 首，按歌曲 id 去重）。
//
// 「清空记录」要点两次才真的清空：第一次点击只是展开行内确认，不弹浏览器自带的对话框。

import { Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';

import { useNeteasePlayer } from '../player';
import { PAGE_CLASS, PageEmpty, type PageActions } from './shared';
import { TrackTable } from './TrackTable';

export function RecentPage({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    const recent = useNeteasePlayer((state) => state.recent);
    const clearRecent = useNeteasePlayer((state) => state.clearRecent);
    const [confirming, setConfirming] = useState(false);
    const empty = recent.length === 0;

    return (
        <div className={PAGE_CLASS}>
            <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-baseline gap-2">
                    <h1
                        className="min-w-0 truncate text-2xl font-bold text-(--ne-text)"
                        data-testid="ne-recent-title"
                    >
                        {t('view.netease_client.nav_recent')}
                    </h1>
                    <span
                        className="shrink-0 text-xs text-(--ne-text-2) tabular-nums"
                        data-testid="ne-recent-count"
                    >
                        {t('view.netease_client.recent_count', {
                            count: recent.length
                        })}
                    </span>
                </div>

                {empty ? null : confirming ? (
                    <div
                        className="flex items-center gap-2"
                        data-testid="ne-recent-confirm-box"
                    >
                        <span className="text-xs text-(--ne-text-2)">
                            {t('view.netease_client.recent_clear_confirm')}
                        </span>
                        <Button
                            type="button"
                            size="sm"
                            className="rounded-(--ne-radius-control) bg-(--ne-accent) text-white hover:bg-(--ne-accent-strong)"
                            data-testid="ne-recent-confirm"
                            onClick={() => {
                                clearRecent();
                                setConfirming(false);
                            }}
                        >
                            {t('view.netease_client.recent_clear_yes')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="rounded-(--ne-radius-control) border-(--ne-border) bg-transparent hover:bg-(--ne-card-hover)"
                            data-testid="ne-recent-cancel"
                            onClick={() => setConfirming(false)}
                        >
                            {t('view.netease_client.recent_clear_cancel')}
                        </Button>
                    </div>
                ) : (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="rounded-(--ne-radius-control) border-(--ne-border) bg-transparent hover:bg-(--ne-card-hover)"
                        data-testid="ne-recent-clear"
                        onClick={() => setConfirming(true)}
                    >
                        <Trash2Icon data-icon="inline-start" />
                        {t('view.netease_client.recent_clear')}
                    </Button>
                )}
            </header>

            {empty ? (
                <PageEmpty message={t('view.netease_client.recent_empty')} />
            ) : (
                <TrackTable
                    tracks={recent}
                    currentTrackId={actions.currentTrackId}
                    playing={actions.playing}
                    onPlay={(index) => {
                        const track = recent[index];
                        if (track) {
                            actions.onPlay([track], 0);
                        }
                    }}
                    onPlayNext={actions.onPlayNext}
                    onVrchatLink={actions.onVrchatLink}
                    onOpenArtist={actions.onOpenArtist}
                    onOpenAlbum={actions.onOpenAlbum}
                    onOpenComments={actions.onOpenComments}
                />
            )}
        </div>
    );
}
