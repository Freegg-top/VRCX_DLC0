// 播放条与歌词页共用的歌曲展示：封面、歌名、歌手。
// 两处的显示必须一致，所以统一抽在这里。

import { MusicIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

import { coverUrl } from '../client/neteaseClient';
import type { NeteaseTrack } from '../client/types';
import { NE_COVER_CLASS, joinArtistNames } from '../neteaseTheme';

/** 歌名；没有名字时退到别名。 */
export function trackTitle(track: NeteaseTrack | null): string {
    if (!track) {
        return '';
    }
    return track.name.trim() || (track.alias[0]?.trim() ?? '');
}

/** 歌手名用「 / 」连接（给只读的地方用）。 */
export function trackArtistsText(track: NeteaseTrack | null): string {
    if (!track) {
        return '';
    }
    return joinArtistNames(track.artists.map((artist) => artist.name));
}

/** 封面：圆角 10；没有封面时给一块深色底 + 音符图标。 */
export function TrackCover({
    cover,
    alt,
    pixelSize,
    className
}: {
    cover: string;
    alt: string;
    /** 取图尺寸（像素），按显示尺寸的两倍取。 */
    pixelSize: number;
    className?: string;
}) {
    const src = coverUrl(cover, pixelSize);
    return (
        <div
            className={cn(NE_COVER_CLASS, className)}
            data-testid="netease-track-cover"
        >
            {src ? (
                <img
                    src={src}
                    alt={alt}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                />
            ) : (
                <div className="flex size-full items-center justify-center text-white/50">
                    <MusicIcon className="size-1/2" />
                </div>
            )}
        </div>
    );
}

/** 歌手：每位可点，点开歌手页；没有 id 的只显示名字。 */
export function TrackArtists({
    track,
    onOpenArtist,
    className
}: {
    track: NeteaseTrack;
    onOpenArtist: (id: number) => void;
    className?: string;
}) {
    const artists = track.artists.filter((artist) => artist.name !== '');
    if (artists.length === 0) {
        return (
            <span
                className={cn('truncate text-xs text-(--ne-text-2)', className)}
            >
                —
            </span>
        );
    }
    return (
        <span
            className={cn(
                'flex min-w-0 flex-wrap items-center text-xs text-(--ne-text-2)',
                className
            )}
            data-testid="netease-track-artists"
        >
            {artists.map((artist, index) => (
                <span
                    key={`${artist.id}-${index}`}
                    className="inline-flex min-w-0 items-center"
                >
                    {index > 0 ? <span className="px-1">/</span> : null}
                    {artist.id > 0 ? (
                        <button
                            type="button"
                            className="truncate transition-colors hover:text-(--ne-accent-text)"
                            data-testid={`netease-track-artist-${artist.id}`}
                            onClick={() => onOpenArtist(artist.id)}
                        >
                            {artist.name}
                        </button>
                    ) : (
                        <span className="truncate">{artist.name}</span>
                    )}
                </span>
            ))}
        </span>
    );
}
