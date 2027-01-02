import { PauseCircleIcon, PlayIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

import { useMediaAutoPauseStore } from './mediaAutoPauseStore';

export function BackgroundPlaybackSwitch({
    testId = 'media-background-playback'
}: {
    testId?: string;
}) {
    const { t } = useTranslation();
    const hydrate = useMediaAutoPauseStore((state) => state.hydrate);
    const backgroundPlayback = useMediaAutoPauseStore(
        (state) => state.backgroundPlayback
    );
    const setBackgroundPlayback = useMediaAutoPauseStore(
        (state) => state.setBackgroundPlayback
    );

    useEffect(() => {
        void hydrate();
    }, [hydrate]);

    return (
        <Switch
            size="sm"
            checked={backgroundPlayback}
            aria-label={t('view.media_auto_pause.background_playback')}
            data-testid={testId}
            onCheckedChange={setBackgroundPlayback}
        />
    );
}

/** 页头紧凑开关：标签 + 开关。 */
export function BackgroundPlaybackToggle({
    testId = 'media-background-playback',
    compact = true
}: {
    testId?: string;
    compact?: boolean;
}) {
    const { t } = useTranslation();

    return (
        <div
            className={
                compact
                    ? 'text-muted-foreground flex shrink-0 items-center gap-2 text-xs'
                    : 'flex flex-wrap items-center justify-center gap-2 text-sm'
            }
            title={t('view.media_auto_pause.background_playback_hint')}
        >
            <BackgroundPlaybackSwitch testId={testId} />
            <span>{t('view.media_auto_pause.background_playback')}</span>
        </div>
    );
}

/** 自动暂停期间唯一挂载的内容：没有列表、播放器或任何轮询副作用。 */
export function MediaAutoPausedPlaceholder({
    target
}: {
    target: 'bili' | 'netease';
}) {
    const { t } = useTranslation();
    const resumeForSession = useMediaAutoPauseStore(
        (state) => state.resumeForSession
    );

    return (
        <div
            className="flex h-full min-h-[240px] w-full items-center justify-center p-6"
            data-testid={`media-auto-paused-${target}`}
        >
            <div className="bg-background flex max-w-md flex-col items-center gap-4 rounded-xl border border-dashed p-8 text-center">
                <PauseCircleIcon className="text-muted-foreground size-9" />
                <p className="text-sm leading-6">
                    {t(
                        target === 'bili'
                            ? 'view.media_auto_pause.bili_paused'
                            : 'view.media_auto_pause.netease_paused'
                    )}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                    <Button
                        type="button"
                        size="sm"
                        data-testid={`media-auto-pause-resume-${target}`}
                        onClick={() => resumeForSession(target)}
                    >
                        <PlayIcon data-icon="inline-start" />
                        {t('view.media_auto_pause.resume_now')}
                    </Button>
                    <BackgroundPlaybackToggle
                        compact={false}
                        testId={`${target}-placeholder-background-playback`}
                    />
                </div>
                <p className="text-muted-foreground text-xs">
                    {t('view.media_auto_pause.background_playback_hint')}
                </p>
            </div>
        </div>
    );
}
