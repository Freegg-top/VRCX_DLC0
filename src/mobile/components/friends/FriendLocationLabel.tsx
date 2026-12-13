import { useTranslation } from 'react-i18next';

import type { FriendRecord } from '@/domain/friends/types';

import {
    friendLocationWorldId,
    resolveFriendLocationInfo
} from './friendLocation';
import { useMobileWorldName } from './useMobileWorldName';

/**
 * 好友位置文案。
 *
 * - 私人世界 / 传送中：本地化文案（沿用第 0 波口径）；
 * - 真实实例：世界名（本地 world 摘要表解析）；
 * - 解析不到世界名：行内不显示；资料页可选回退到原始实例 tag（`fallbackToTag`）。
 */
export function FriendLocationLabel({
    friend,
    fallbackToTag = false
}: {
    friend: FriendRecord;
    fallbackToTag?: boolean;
}) {
    const { t } = useTranslation('mobile');
    const info = resolveFriendLocationInfo(friend);
    const worldName = useMobileWorldName(friendLocationWorldId(info));

    if (info.kind === 'none') {
        return null;
    }
    if (info.kind === 'private') {
        return <>{t('friends.location_private')}</>;
    }
    if (info.kind === 'traveling') {
        const label = t('friends.location_traveling');
        return <>{worldName ? `${label} · ${worldName}` : label}</>;
    }
    if (worldName) {
        return <>{worldName}</>;
    }
    return fallbackToTag && info.tag ? <>{info.tag}</> : null;
}
