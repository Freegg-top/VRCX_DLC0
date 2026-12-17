// 单曲行：序号 / 名称 / 艺人 / 专辑 / 时长，外加试听、歌词、生成播放链接三个操作。
// 试听与歌词都是单曲级状态，留在行内，列表滚动时不互相牵连。

import {
    FileTextIcon,
    LinkIcon,
    PlayIcon,
    SquareIcon,
    TriangleAlertIcon
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    formatArtists,
    formatSongDuration,
    mapSongUrlState,
    NETEASE_PREVIEW_LEVEL,
    neteaseErrorKind,
    neteaseErrorMessage,
    parseLyricLines,
    type MergedLyricLine,
    type NeteaseSong
} from './neteaseMusicModel';
import type { NeteaseMusicController } from './useNeteaseMusic';

type PreviewController = NeteaseMusicController['preview'];

type PreviewStatus =
    | 'idle'
    | 'loading'
    | 'playing'
    | 'no_copyright'
    | 'vip_only'
    | 'error';

type PreviewState = {
    status: PreviewStatus;
    url: string;
    message: string;
};

type LyricState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    lines: MergedLyricLine[];
    message: string;
};

const INITIAL_PREVIEW: PreviewState = {
    status: 'idle',
    url: '',
    message: ''
};

const INITIAL_LYRIC: LyricState = {
    status: 'idle',
    lines: [],
    message: ''
};

/** 同一时间只放一首歌：别的行开始播放时，这行要停下。 */
const PREVIEW_EVENT = 'netease-music:preview-start';

function announcePreview(id: number) {
    window.dispatchEvent(
        new CustomEvent<number>(PREVIEW_EVENT, { detail: id })
    );
}

export function SongRow({
    song,
    index,
    preview,
    onGenerate
}: {
    song: NeteaseSong;
    index: number;
    preview: PreviewController;
    onGenerate: (song: NeteaseSong) => void;
}) {
    const { t } = useTranslation();
    const [previewState, setPreviewState] =
        useState<PreviewState>(INITIAL_PREVIEW);
    const [lyricOpen, setLyricOpen] = useState(false);
    const [lyric, setLyric] = useState<LyricState>(INITIAL_LYRIC);
    const { loadUrls, loadLyric } = preview;
    const artists = formatArtists(song.artists);

    useEffect(() => {
        const onOtherPreview = (event: Event) => {
            if ((event as CustomEvent<number>).detail !== song.id) {
                setPreviewState(INITIAL_PREVIEW);
            }
        };
        window.addEventListener(PREVIEW_EVENT, onOtherPreview);
        return () => {
            window.removeEventListener(PREVIEW_EVENT, onOtherPreview);
        };
    }, [song.id]);

    const togglePreview = useCallback(async () => {
        if (
            previewState.status === 'playing' ||
            previewState.status === 'loading'
        ) {
            setPreviewState(INITIAL_PREVIEW);
            return;
        }
        announcePreview(song.id);
        setPreviewState({ status: 'loading', url: '', message: '' });
        try {
            const items = await loadUrls([song.id], NETEASE_PREVIEW_LEVEL);
            const item =
                items.find((entry) => entry.id === song.id) ?? items[0] ?? null;
            const state = mapSongUrlState(item);
            if (state === 'playable' && item) {
                setPreviewState({
                    status: 'playing',
                    url: item.url,
                    message: ''
                });
                return;
            }
            // 只有无版权 / 仅 VIP 有专门的提示，其余（拿不到地址等）按通用失败处理
            setPreviewState({
                status:
                    state === 'no_copyright' || state === 'vip_only'
                        ? state
                        : 'error',
                url: '',
                message: ''
            });
        } catch (error) {
            const kind = neteaseErrorKind(error);
            // 程序侧把无版权 / 仅 VIP 也当成错误抛出来，界面要落到对应提示
            if (kind === 'no_copyright' || kind === 'vip_only') {
                setPreviewState({ status: kind, url: '', message: '' });
                return;
            }
            setPreviewState({
                status: 'error',
                url: '',
                message: neteaseErrorMessage(error)
            });
        }
    }, [loadUrls, previewState.status, song.id]);

    // 歌词对话框打开时才拉，拉过一次就留着。
    // 用 ref 记「哪首歌已经发起过请求」：状态本身不能进依赖，否则 loading 一变
    // effect 就会清理掉在途的请求，结果永远回不来。
    const lyricRequestRef = useRef<number | null>(null);
    useEffect(() => {
        if (!lyricOpen || lyricRequestRef.current === song.id) {
            return;
        }
        lyricRequestRef.current = song.id;
        let active = true;
        setLyric({ status: 'loading', lines: [], message: '' });
        const load = async () => {
            try {
                const data = await loadLyric(song.id);
                if (active) {
                    setLyric({
                        status: 'ready',
                        lines: parseLyricLines(data),
                        message: ''
                    });
                }
            } catch (error) {
                if (active) {
                    setLyric({
                        status: 'error',
                        lines: [],
                        message: neteaseErrorMessage(error)
                    });
                }
            } finally {
                if (!active) {
                    // 弹窗中途关掉了：下次打开重新拉
                    lyricRequestRef.current = null;
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [loadLyric, lyricOpen, song.id]);

    const previewNote =
        previewState.status === 'no_copyright'
            ? t('view.netease_music.preview_no_copyright')
            : previewState.status === 'vip_only'
              ? t('view.netease_music.preview_vip_only')
              : previewState.status === 'error'
                ? previewState.message || t('view.freegg_music.error_generic')
                : '';

    return (
        <li
            className="flex min-w-0 flex-col gap-1.5 px-2 py-1.5"
            data-testid={`netease-song-${song.id}`}
        >
            <div className="flex min-w-0 items-center gap-2">
                <span className="text-muted-foreground w-6 shrink-0 text-right text-xs tabular-nums">
                    {index + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{song.name}</span>
                    <span className="text-muted-foreground truncate text-xs">
                        {artists}
                    </span>
                </div>
                <span className="text-muted-foreground hidden w-48 shrink-0 truncate text-xs lg:block">
                    {song.album}
                </span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    {formatSongDuration(song.durationMs)}
                </span>
                <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    data-testid={`netease-preview-${song.id}`}
                    onClick={() => void togglePreview()}
                >
                    {previewState.status === 'loading' ? (
                        <Spinner data-icon="inline-start" />
                    ) : previewState.status === 'playing' ? (
                        <SquareIcon data-icon="inline-start" />
                    ) : (
                        <PlayIcon data-icon="inline-start" />
                    )}
                    {previewState.status === 'playing'
                        ? t('view.netease_music.preview_stop')
                        : t('view.netease_music.preview')}
                </Button>
                <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    data-testid={`netease-lyric-open-${song.id}`}
                    onClick={() => setLyricOpen(true)}
                >
                    <FileTextIcon data-icon="inline-start" />
                    {t('view.netease_music.lyric')}
                </Button>
                <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    data-testid={`netease-generate-song-${song.id}`}
                    onClick={() => onGenerate(song)}
                >
                    <LinkIcon data-icon="inline-start" />
                    {t('view.freegg_music.generate')}
                </Button>
            </div>

            {previewState.status === 'playing' ? (
                // oxlint-disable-next-line jsx-a11y/media-has-caption -- 试听直链没有字幕轨可给
                <audio
                    controls
                    autoPlay
                    src={previewState.url}
                    className="h-8 w-full"
                    data-testid={`netease-audio-${song.id}`}
                />
            ) : null}

            {previewNote ? (
                <p
                    className="text-muted-foreground flex items-center gap-1.5 pl-8 text-xs break-words"
                    data-testid={`netease-preview-status-${song.id}`}
                >
                    <TriangleAlertIcon className="size-3.5 shrink-0" />
                    <span className="min-w-0">{previewNote}</span>
                </p>
            ) : null}

            <Dialog open={lyricOpen} onOpenChange={setLyricOpen}>
                <DialogContent
                    className="sm:max-w-md"
                    data-testid="netease-lyric-dialog"
                >
                    <DialogHeader>
                        <DialogTitle>
                            {t('view.netease_music.lyric_title', {
                                name: song.name
                            })}
                        </DialogTitle>
                        <DialogDescription>{artists}</DialogDescription>
                    </DialogHeader>
                    {lyric.status === 'loading' ? (
                        <div className="text-muted-foreground flex items-center gap-2 text-xs">
                            <Spinner className="size-3.5" />
                            {t('view.netease_music.lyric_loading')}
                        </div>
                    ) : null}
                    {lyric.status === 'error' ? (
                        <p
                            className="text-destructive text-xs break-words"
                            role="alert"
                            data-testid="netease-lyric-error"
                        >
                            {lyric.message ||
                                t('view.freegg_music.error_generic')}
                        </p>
                    ) : null}
                    {lyric.status === 'ready' && lyric.lines.length === 0 ? (
                        <p
                            className="text-muted-foreground text-xs"
                            data-testid="netease-lyric-empty"
                        >
                            {t('view.netease_music.lyric_empty')}
                        </p>
                    ) : null}
                    {lyric.lines.length > 0 ? (
                        <ul
                            className="flex max-h-80 flex-col gap-1.5 overflow-y-auto pr-1"
                            data-testid="netease-lyric-lines"
                        >
                            {lyric.lines.map((line) => (
                                <li
                                    key={line.timeMs}
                                    className="flex min-w-0 flex-col"
                                    data-testid="netease-lyric-line"
                                >
                                    {line.original ? (
                                        <span className="text-sm break-words">
                                            {line.original}
                                        </span>
                                    ) : null}
                                    {line.translation ? (
                                        <span className="text-muted-foreground text-xs break-words">
                                            {line.translation}
                                        </span>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </DialogContent>
            </Dialog>
        </li>
    );
}
