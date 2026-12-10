import { commands } from '@/platform/tauri/bindings';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { resolveActingUserId } from '@/services/actingIdentityService';

import {
    parseInfoPushList,
    sortInfoPushEntries,
    type InfoPushEntry
} from './infoPushModel';

/**
 * 旧版 `InfoPushDialog.loadInfoPush()` 的 query 口径：
 * `require=user-all` + 三个 include；`discover` 旧版对话框不发，这里同样不带。
 */
export const INFO_PUSH_REQUIRE_TAGS = ['user-all'];
export const INFO_PUSH_INCLUDE_TAGS = [
    'help-article',
    'quick-menu-banner',
    'loading-screen-banners'
];

/**
 * 拉取官方信息推送列表。
 *
 * `actingUserId` 是命令的**尾参**（不是 input 字段）：缺省取
 * `resolveActingUserId() ?? null` —— 未聚焦 / 聚焦的就是会话账号 / 单账号
 * → `null`（主会话，零回归）；聚焦其它账号 → 以该账号的隔离客户端读取。
 */
export async function fetchInfoPushList(
    actingUserId: string | null = resolveActingUserId() ?? null
): Promise<InfoPushEntry[]> {
    const response = await commands.appVrchatInfoPushGet(
        {
            params: {
                require: [...INFO_PUSH_REQUIRE_TAGS],
                include: [...INFO_PUSH_INCLUDE_TAGS]
            }
        },
        actingUserId
    );
    const { json } = unwrapVrchatResponse<unknown>(response, 'infoPush');
    return sortInfoPushEntries(parseInfoPushList(json));
}
