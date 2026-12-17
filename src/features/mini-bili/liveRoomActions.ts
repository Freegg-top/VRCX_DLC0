// 直播间卡片与直播观看页共用的三个动作：复制稳定播放链接、起一个录制任务、在浏览器里打开。

import { useCallback, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { freeggUrl } from '@/features/freegg-parse/freeggApiRepository';
import { startRecordLive } from '@/features/media-tools/mediaJobActions';
import { sanitizeFileName } from '@/features/media-tools/mediaJobModel';
import { useJobStarter } from '@/features/media-tools/useJobStarter';
import { copyTextToClipboard } from '@/services/clipboardService';
import { openExternalLink } from '@/services/entityMediaService';

import { buildBiliLiveRoomUrl, buildBiliLiveStablePath } from './miniBiliModel';
import type { BiliLiveRoom } from './miniBiliRepository';

export type LiveRoomActions = {
    /** 正在起录制任务的房间号；null = 空闲。 */
    recordingRoomId: number | null;
    /** 复制稳定播放链接：贴进 VRChat 播放器，房间里所有人都能一起看。 */
    copyLink: (room: BiliLiveRoom) => void;
    record: (room: BiliLiveRoom) => Promise<void>;
    open: (room: BiliLiveRoom) => void;
    /** 安装对话框：必须渲染出来。 */
    dialog: ReactElement;
};

export function useLiveRoomActions(): LiveRoomActions {
    const { t } = useTranslation();
    const { start, dialog } = useJobStarter();
    const [recordingRoomId, setRecordingRoomId] = useState<number | null>(null);

    const copyLink = useCallback(
        (room: BiliLiveRoom) => {
            void copyTextToClipboard(
                freeggUrl(buildBiliLiveStablePath(room.roomId)),
                {
                    successMessage: t('view.mini_bili.link_copied'),
                    errorMessage: t('view.mini_bili.link_copy_failed')
                }
            );
        },
        [t]
    );

    const record = useCallback(
        async (room: BiliLiveRoom) => {
            if (recordingRoomId !== null) {
                return;
            }
            setRecordingRoomId(room.roomId);
            try {
                await start(
                    () =>
                        startRecordLive({
                            videoUrl: freeggUrl(
                                buildBiliLiveStablePath(room.roomId)
                            ),
                            referer: null,
                            fileName:
                                sanitizeFileName(room.title || room.uname) ||
                                'live'
                        }),
                    { openJobs: true }
                );
            } finally {
                setRecordingRoomId(null);
            }
        },
        [recordingRoomId, start]
    );

    const open = useCallback((room: BiliLiveRoom) => {
        void openExternalLink(buildBiliLiveRoomUrl(room.roomId));
    }, []);

    return { recordingRoomId, copyLink, record, open, dialog };
}
