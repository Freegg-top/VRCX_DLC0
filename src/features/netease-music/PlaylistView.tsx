// 歌单列表（我的 / 收藏）与歌单详情：详情带返回、封面、曲目数、整单生成入口、本地烧录与整单下载。

import {
    DownloadIcon,
    FlameIcon,
    ListMusicIcon,
    LinkIcon,
    MusicIcon,
    UploadIcon
} from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { PageBackButton } from '@/components/layout/PageScaffold';
import {
    DEFAULT_MUSIC_QUALITY,
    MUSIC_MODE_OPTIONS,
    MUSIC_QUALITY_OPTIONS,
    type MusicOption,
    type MusicOutputMode,
    type MusicQuality
} from '@/features/freegg-parse/music-parse/MusicParseModel';
import { startDownload } from '@/features/media-library/mediaTransferRepository';
import {
    mediaErrorText,
    startMusicHls,
    startUploadPlaylist,
    type MusicHlsMode
} from '@/features/media-tools/mediaJobActions';
import { MediaJobsIndicator } from '@/features/media-tools/MediaJobsIndicator';
import type { MediaSong } from '@/features/media-tools/mediaToolsRepository';
import { useJobStarter } from '@/features/media-tools/useJobStarter';
import { useMediaJobs } from '@/features/media-tools/useMediaJobs';
import { copyTextToClipboard } from '@/services/clipboardService';
import { toast } from '@/services/toastService';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import {
    buildDownloadFileName,
    chunkSongIds,
    NETEASE_DOWNLOAD_LEVEL,
    type NeteasePlaylist,
    type NeteasePlaylistDetail,
    type NeteaseSong
} from './neteaseMusicModel';
import { neteaseLyric, neteaseSongUrls } from './neteaseRepository';
import { SongRow } from './SongRow';
import type { NeteaseMusicController } from './useNeteaseMusic';

type PreviewController = NeteaseMusicController['preview'];

/** 同时取歌词的歌曲数。 */
const LYRIC_CONCURRENCY = 5;

/** 网站的三种输出模式对应后端的三种烧录模式。 */
function toHlsMode(mode: MusicOutputMode): MusicHlsMode {
    if (mode === 'videolite') {
        return 'cover';
    }
    return mode === 'lyric' ? 'lyric' : 'audio';
}

/** 并发受限的 map：保住原顺序，同时不至于把请求全打出去。 */
async function mapWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T) => Promise<R>
): Promise<R[]> {
    const results = Array.from<R>({ length: items.length });
    let next = 0;
    const runners = Array.from(
        { length: Math.min(limit, items.length) },
        async () => {
            while (next < items.length) {
                const index = next;
                next += 1;
                results[index] = await worker(items[index]);
            }
        }
    );
    await Promise.all(runners);
    return results;
}

/** 收集整张歌单的播放地址（与歌词）；拿不到地址的歌曲跳过并计数。 */
async function collectSongs(
    tracks: readonly NeteaseSong[],
    mode: MusicOutputMode,
    quality: MusicQuality
): Promise<{ songs: MediaSong[]; skipped: number }> {
    const urlsById = new Map<number, string>();
    for (const batch of chunkSongIds(tracks.map((track) => track.id))) {
        const items = await neteaseSongUrls(batch, quality);
        for (const item of items) {
            // 网易云的状态码：200 且有地址才可播。
            if (item && item.code === 200 && item.url) {
                urlsById.set(item.id, item.url);
            }
        }
    }

    const playable = tracks.filter((track) => urlsById.has(track.id));
    const withLyric = mode === 'lyric';
    const songs = await mapWithConcurrency(
        playable,
        LYRIC_CONCURRENCY,
        async (track) => {
            let lyric: string | null = null;
            if (withLyric) {
                try {
                    lyric = (await neteaseLyric(track.id)).original || null;
                } catch {
                    // 单首歌词拿不到不影响整单烧录。
                }
            }
            return {
                audioUrl: urlsById.get(track.id) ?? '',
                title: track.name,
                coverUrl: track.picUrl || null,
                lyric
            };
        }
    );
    return { songs, skipped: tracks.length - playable.length };
}

/**
 * 整张歌单逐首起下载（标准音质）。
 *
 * 地址分批向网易云要；拿不到地址或起不来下载的歌曲跳过并计数，序号按歌单里的位置给。
 */
async function downloadPlaylistTracks(
    tracks: readonly NeteaseSong[]
): Promise<{ started: number; skipped: number }> {
    const urlsById = new Map<number, string>();
    for (const batch of chunkSongIds(tracks.map((track) => track.id))) {
        const items = await neteaseSongUrls(batch, NETEASE_DOWNLOAD_LEVEL);
        for (const item of items) {
            // 网易云的状态码：200 且有地址才可播。
            const url = item?.url?.trim() ?? '';
            if (item && item.code === 200 && url) {
                urlsById.set(item.id, url);
            }
        }
    }

    let started = 0;
    let skipped = 0;
    for (const [index, track] of tracks.entries()) {
        const url = urlsById.get(track.id);
        if (!url) {
            skipped += 1;
            continue;
        }
        try {
            await startDownload({
                url,
                fileName: buildDownloadFileName(index, track, url)
            });
            started += 1;
        } catch {
            // 单首起不来不影响其余歌曲，按跳过计数。
            skipped += 1;
        }
    }
    return { started, skipped };
}

/** 取回放组里选中的值；取消选中（空数组）时返回 null。 */
function optionValue<T extends string>(
    options: readonly MusicOption<T>[],
    next: string[]
): T | null {
    const value = next[0];
    return options.find((option) => option.value === value)?.value ?? null;
}

function OptionRow({
    label,
    children
}: {
    label: string;
    children: ReactNode;
}) {
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-muted-foreground w-20 shrink-0 text-xs">
                {label}
            </span>
            {children}
        </div>
    );
}

/** 本地烧录对话框：选模式与音质 → 收集地址 → 起任务 → 完成后给本机 `.m3u8` 链接，并可上传成公开链接。 */
function LocalBurnDialog({
    detail,
    open,
    onOpenChange
}: {
    detail: NeteasePlaylistDetail;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const { t } = useTranslation();
    const { start, dialog } = useJobStarter();
    const { byId, upsertJob } = useMediaJobs();
    const [mode, setMode] = useState<MusicOutputMode>('lite');
    const [quality, setQuality] = useState<MusicQuality>(DEFAULT_MUSIC_QUALITY);
    const [collecting, setCollecting] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const [error, setError] = useState('');
    const [jobId, setJobId] = useState<string | null>(null);

    const tracked = jobId ? (byId.get(jobId) ?? null) : null;

    const handlePublish = useCallback(async () => {
        const inputPath = tracked?.outputPath?.trim() ?? '';
        if (!tracked || !inputPath || publishing) {
            return;
        }
        setPublishing(true);
        try {
            // 歌单上传不碰 ffmpeg：跳过组件守卫，起好之后直接去任务页签看公开链接。
            const started = await start(
                () =>
                    startUploadPlaylist({
                        inputPath,
                        outputName: tracked.label
                    }),
                { requiresTool: false, openJobs: true }
            );
            if (started) {
                upsertJob(started);
            }
        } finally {
            setPublishing(false);
        }
    }, [publishing, start, tracked, upsertJob]);

    const handleStart = useCallback(async () => {
        if (collecting) {
            return;
        }
        setCollecting(true);
        setError('');
        try {
            const { songs, skipped } = await collectSongs(
                detail.tracks,
                mode,
                quality
            );
            if (songs.length === 0) {
                setError(t('view.media_tools.error_no_playable_tracks'));
                return;
            }
            if (skipped > 0) {
                toast.add({
                    type: 'info',
                    title: t('view.media_tools.tracks_skipped', {
                        count: skipped
                    })
                });
            }
            const started = await start(() =>
                startMusicHls({
                    outputName: detail.name,
                    mode: toHlsMode(mode),
                    quality,
                    songs
                })
            );
            if (started) {
                // 不等事件：起任务的返回值就是第一条快照，先盖进本地表。
                upsertJob(started);
                setJobId(started.id);
            }
        } catch (collectError) {
            setError(
                mediaErrorText(collectError) ||
                    t('view.freegg_music.error_generic')
            );
        } finally {
            setCollecting(false);
        }
    }, [collecting, detail, mode, quality, start, t, upsertJob]);

    return (
        <>
            <Dialog open={open} onOpenChange={onOpenChange}>
                <DialogContent
                    className="sm:max-w-md"
                    data-testid="netease-local-burn-dialog"
                >
                    <DialogHeader>
                        <DialogTitle>
                            {t('view.media_tools.local_burn')}
                        </DialogTitle>
                        <DialogDescription>
                            {detail.name}
                            {' · '}
                            {t('view.freegg_music.track_total', {
                                count: detail.trackCount
                            })}
                        </DialogDescription>
                    </DialogHeader>

                    <div className="flex min-w-0 flex-col gap-3">
                        <OptionRow label={t('view.freegg_music.output_mode')}>
                            <ToggleGroup
                                variant="outline"
                                size="sm"
                                value={[mode]}
                                onValueChange={(next) => {
                                    const value = optionValue(
                                        MUSIC_MODE_OPTIONS,
                                        next
                                    );
                                    if (value) {
                                        setMode(value);
                                    }
                                }}
                            >
                                {MUSIC_MODE_OPTIONS.map((option) => (
                                    <ToggleGroupItem
                                        key={option.value}
                                        value={option.value}
                                        data-testid={`netease-local-burn-mode-${option.value}`}
                                    >
                                        {t(option.labelKey)}
                                    </ToggleGroupItem>
                                ))}
                            </ToggleGroup>
                        </OptionRow>

                        <OptionRow label={t('view.freegg_music.quality_label')}>
                            <ToggleGroup
                                variant="outline"
                                size="sm"
                                value={[quality]}
                                onValueChange={(next) => {
                                    const value = optionValue(
                                        MUSIC_QUALITY_OPTIONS,
                                        next
                                    );
                                    if (value) {
                                        setQuality(value);
                                    }
                                }}
                            >
                                {MUSIC_QUALITY_OPTIONS.map((option) => (
                                    <ToggleGroupItem
                                        key={option.value}
                                        value={option.value}
                                        data-testid={`netease-local-burn-quality-${option.value}`}
                                    >
                                        {t(option.labelKey)}
                                    </ToggleGroupItem>
                                ))}
                            </ToggleGroup>
                        </OptionRow>

                        <Button
                            type="button"
                            className="self-start"
                            disabled={collecting || detail.tracks.length === 0}
                            data-testid="netease-local-burn-confirm"
                            onClick={() => {
                                void handleStart();
                            }}
                        >
                            {collecting ? (
                                <Spinner data-icon="inline-start" />
                            ) : null}
                            {collecting
                                ? t('view.media_tools.collecting_tracks')
                                : t('view.media_tools.local_burn_start')}
                        </Button>

                        {error ? (
                            <p
                                className="text-destructive text-xs break-words"
                                role="alert"
                                data-testid="netease-local-burn-error"
                            >
                                {error}
                            </p>
                        ) : null}

                        {tracked ? (
                            <MediaJobsIndicator
                                job={tracked}
                                onUpdated={upsertJob}
                            />
                        ) : null}

                        {tracked?.status === 'completed' &&
                        tracked.outputUrl ? (
                            <div
                                className="flex min-w-0 flex-col gap-1.5"
                                data-testid="netease-local-burn-result"
                            >
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    <Input
                                        readOnly
                                        value={tracked.outputUrl}
                                        className="min-w-0 flex-1"
                                        data-testid="netease-local-burn-link"
                                        onFocus={(event) =>
                                            event.currentTarget.select()
                                        }
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        data-testid="netease-local-burn-copy"
                                        onClick={() => {
                                            void copyTextToClipboard(
                                                tracked.outputUrl ?? '',
                                                {
                                                    successMessage: t(
                                                        'view.freegg_parse.copied'
                                                    ),
                                                    errorMessage: t(
                                                        'view.freegg_parse.copy_failed'
                                                    )
                                                }
                                            );
                                        }}
                                    >
                                        {t('view.freegg_parse.copy')}
                                    </Button>
                                    {tracked.outputPath ? (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            disabled={publishing}
                                            data-testid="netease-local-burn-publish"
                                            onClick={() => {
                                                void handlePublish();
                                            }}
                                        >
                                            {publishing ? (
                                                <Spinner data-icon="inline-start" />
                                            ) : (
                                                <UploadIcon data-icon="inline-start" />
                                            )}
                                            {t(
                                                'view.media_tools.upload_playlist_link'
                                            )}
                                        </Button>
                                    ) : null}
                                </div>
                                <p
                                    className="text-muted-foreground text-xs"
                                    data-testid="netease-local-burn-note"
                                >
                                    {t('view.media_tools.local_link_note')}
                                </p>
                            </div>
                        ) : null}
                    </div>
                </DialogContent>
            </Dialog>
            {/* 安装对话框放在外面：它自己也是弹窗，不要套在这个弹窗里。 */}
            {dialog}
        </>
    );
}

function PlaylistCover({ url, size }: { url: string; size: 'sm' | 'lg' }) {
    const { t } = useTranslation();
    const className = size === 'lg' ? 'size-16' : 'size-10';
    if (!url) {
        return (
            <span
                className={`bg-muted flex shrink-0 items-center justify-center rounded-md ${className}`}
            >
                <MusicIcon className="text-muted-foreground size-4" />
            </span>
        );
    }
    return (
        <img
            src={url}
            alt={t('view.freegg_music.kind_playlist')}
            className={`shrink-0 rounded-md object-cover ${className}`}
            loading="lazy"
        />
    );
}

export function PlaylistList({
    playlists,
    onOpen
}: {
    playlists: NeteasePlaylist[];
    onOpen: (playlist: NeteasePlaylist) => void;
}) {
    const { t } = useTranslation();

    if (playlists.length === 0) {
        return (
            <p
                className="text-muted-foreground p-4 text-center text-xs"
                data-testid="netease-playlists-empty"
            >
                {t('view.netease_music.playlists_empty')}
            </p>
        );
    }

    return (
        <ul
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3"
            data-testid="netease-playlist-list"
        >
            {playlists.map((playlist) => (
                <li key={playlist.id} className="min-w-0">
                    <button
                        type="button"
                        className="hover:bg-muted flex w-full min-w-0 items-center gap-3 rounded-lg border p-2 text-left"
                        data-testid={`netease-playlist-${playlist.id}`}
                        onClick={() => onOpen(playlist)}
                    >
                        <PlaylistCover url={playlist.coverImgUrl} size="sm" />
                        <span className="flex min-w-0 flex-col">
                            <span className="truncate text-sm">
                                {playlist.name}
                            </span>
                            <span className="text-muted-foreground truncate text-xs">
                                {t('view.freegg_music.track_total', {
                                    count: playlist.trackCount
                                })}
                                {playlist.creatorNickname
                                    ? ` · ${playlist.creatorNickname}`
                                    : ''}
                            </span>
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

export function PlaylistView({
    detail,
    preview,
    onBack,
    onGenerateSong,
    onGeneratePlaylist
}: {
    detail: NeteasePlaylistDetail;
    preview: PreviewController;
    onBack: () => void;
    onGenerateSong: (song: NeteaseSong) => void;
    onGeneratePlaylist: () => void;
}) {
    const { t } = useTranslation();
    const [burnOpen, setBurnOpen] = useState(false);
    const [downloading, setDownloading] = useState(false);

    const handleDownload = useCallback(async () => {
        if (downloading) {
            return;
        }
        setDownloading(true);
        try {
            const { started, skipped } = await downloadPlaylistTracks(
                detail.tracks
            );
            toast.add({
                type: 'info',
                title: t('view.netease_music.download_playlist_started', {
                    count: started
                })
            });
            if (skipped > 0) {
                toast.add({
                    type: 'info',
                    title: t('view.media_tools.tracks_skipped', {
                        count: skipped
                    })
                });
            }
        } catch (downloadError) {
            toast.add({
                type: 'error',
                title:
                    mediaErrorText(downloadError) ||
                    t('view.freegg_music.error_generic')
            });
        } finally {
            setDownloading(false);
        }
    }, [detail.tracks, downloading, t]);

    return (
        <section
            className="flex min-w-0 flex-col gap-3"
            data-testid="netease-playlist-detail"
        >
            <PageBackButton
                label={t('view.netease_music.back')}
                onClick={onBack}
            />

            <div className="flex min-w-0 flex-wrap items-center gap-3">
                <PlaylistCover url={detail.coverImgUrl} size="lg" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <h2
                        className="truncate text-sm font-medium"
                        data-testid="netease-playlist-name"
                    >
                        {detail.name}
                    </h2>
                    <p
                        className="text-muted-foreground text-xs"
                        data-testid="netease-playlist-total"
                    >
                        {t('view.freegg_music.track_total', {
                            count: detail.trackCount
                        })}
                    </p>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    data-testid="netease-local-burn"
                    onClick={() => {
                        setBurnOpen(true);
                    }}
                >
                    <FlameIcon data-icon="inline-start" />
                    {t('view.media_tools.local_burn')}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    disabled={downloading || detail.tracks.length === 0}
                    data-testid="netease-download-playlist"
                    onClick={() => {
                        void handleDownload();
                    }}
                >
                    {downloading ? (
                        <Spinner data-icon="inline-start" />
                    ) : (
                        <DownloadIcon data-icon="inline-start" />
                    )}
                    {t('view.netease_music.download_playlist')}
                </Button>
                <Button
                    type="button"
                    data-testid="netease-generate-playlist"
                    onClick={onGeneratePlaylist}
                >
                    <LinkIcon data-icon="inline-start" />
                    {t('view.freegg_music.generate')}
                </Button>
            </div>

            {detail.tracks.length === 0 ? (
                <p
                    className="text-muted-foreground flex items-center justify-center gap-1.5 rounded-md border border-dashed p-6 text-xs"
                    data-testid="netease-playlist-tracks-empty"
                >
                    <ListMusicIcon className="size-4" />
                    {t('view.freegg_music.tracks_empty')}
                </p>
            ) : (
                <ul
                    className="divide-y rounded-md border"
                    data-testid="netease-song-list"
                >
                    {detail.tracks.map((song, index) => (
                        <SongRow
                            key={song.id}
                            song={song}
                            index={index}
                            preview={preview}
                            onGenerate={onGenerateSong}
                        />
                    ))}
                </ul>
            )}

            <LocalBurnDialog
                detail={detail}
                open={burnOpen}
                onOpenChange={setBurnOpen}
            />
        </section>
    );
}
