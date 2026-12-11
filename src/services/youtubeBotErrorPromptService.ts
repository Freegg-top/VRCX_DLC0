import configRepository from '@/repositories/configRepository';
import { openExternalLink } from '@/services/entityMediaService';
import i18n from '@/services/i18nService';
import { useModalStore } from '@/state/modalStore';

/**
 * YouTube Bot 错误提示（旧版 `checkYoutubeBotError`）。
 *
 * VRChat 日志里出现 `VideoError: ... Sign in to confirm ...`（YouTube 反爬拦截）时，
 * 提示可以用 VRCVideoCacher 修复并可跳转其 Steam 商店页。
 * `VRCX_hideYoutubeBotErrorPrompt` 打开后不再提示（会话内同样只提示一次）。
 */

const VRC_VIDEO_CACHER_STEAM_URL = 'https://store.steampowered.com/app/4296960';
const YOUTUBE_BOT_ERROR_MARKER = 'Sign in to confirm';

let prompted = false;

export function resetYoutubeBotErrorPromptState() {
    prompted = false;
}

/**
 * `addGameLogEvent` 的 `raw` 是兼容行：`[文件名, 时间, 类型, ...参数]`，
 * 视频错误落在 `event` 类型里，参数即 `VideoError: <消息>`。
 */
export function isYoutubeBotErrorRow(raw: readonly string[]): boolean {
    if (raw[2] !== 'event') {
        return false;
    }
    const message = raw[3] ?? '';
    return (
        message.startsWith('VideoError:') &&
        message.includes(YOUTUBE_BOT_ERROR_MARKER)
    );
}

export async function handleYoutubeBotErrorRow(
    raw: readonly string[]
): Promise<void> {
    if (prompted || !isYoutubeBotErrorRow(raw)) {
        return;
    }
    prompted = true;
    if (
        await configRepository.getBool('VRCX_hideYoutubeBotErrorPrompt', false)
    ) {
        return;
    }
    const { ok } = await useModalStore.getState().confirm({
        title: i18n.t('confirm.youtube_bot_error_title'),
        description: i18n.t('confirm.youtube_bot_error'),
        confirmText: i18n.t('common.actions.confirm'),
        cancelText: i18n.t('common.actions.cancel')
    });
    if (ok) {
        void openExternalLink(VRC_VIDEO_CACHER_STEAM_URL);
    }
}
