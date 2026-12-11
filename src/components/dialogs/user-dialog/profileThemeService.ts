import { commands } from '@/platform/tauri/bindings';
import type { ProfileThemeOutput } from '@/platform/tauri/bindings';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { resolveActingUserId } from '@/services/actingIdentityService';

import {
    buildProfileThemeCreateInput,
    buildProfileThemeUpdateParams,
    normalizeProfileThemeCatalog,
    normalizeProfileThemeOutput,
    type ProfileTheme,
    type ProfileThemeCatalog,
    type ProfileThemeDraft
} from './profileThemeModel';

/**
 * VRC+ 个人资料主题命令封装。
 *
 * 契约（后端已就绪）：
 * - `appVrchatProfileThemesGet(actingUserId)` → 目录（非 2xx 直接转 `vrchat_api` 错误）；
 * - `appVrchatProfileThemeCreate({ name, buttonColor, iconColor, subtextColor }, actingUserId)`；
 * - `appVrchatProfileThemeUpdate({ themeId, params }, actingUserId)`（200 的 data 是 `"ok"`）；
 * - `appVrchatProfileThemeDelete(themeId, actingUserId)`。
 *
 * 动作身份走命令尾参 `resolveActingUserId() ?? null`（null = 主会话）。
 * 写操作都是账号维度：聚合态由 `throwIfAccountBoundActionLocked()` 兜底拦截。
 */

function requireThemeId(themeId: string): string {
    const id = String(themeId ?? '').trim();
    if (!id) {
        throw new Error('Profile theme requires a theme id.');
    }
    return id;
}

/** 读取当前账号的主题目录（只读，聚合态也允许）。 */
export async function fetchProfileThemeCatalog(): Promise<ProfileThemeCatalog> {
    const output = await commands.appVrchatProfileThemesGet(
        resolveActingUserId() ?? null
    );
    return normalizeProfileThemeCatalog(output);
}

/** 新建主题，返回后端给出的主题条目（含 id）。 */
export async function createProfileTheme(name: string): Promise<ProfileTheme> {
    throwIfAccountBoundActionLocked();
    const input = buildProfileThemeCreateInput(name);
    const response = await commands.appVrchatProfileThemeCreate(
        input,
        resolveActingUserId() ?? null
    );
    const { json } = unwrapVrchatResponse<ProfileThemeOutput>(
        response,
        'profile/theme'
    );
    const theme = normalizeProfileThemeOutput(json);
    if (!theme) {
        throw new Error('Profile theme create response is missing an id.');
    }
    return theme;
}

/** 保存主题（名称 + 三个颜色），返回写回的最终取值。 */
export async function updateProfileTheme(
    themeId: string,
    draft: ProfileThemeDraft
): Promise<ProfileTheme> {
    throwIfAccountBoundActionLocked();
    const id = requireThemeId(themeId);
    const params = buildProfileThemeUpdateParams(draft);
    const response = await commands.appVrchatProfileThemeUpdate(
        { themeId: id, params },
        resolveActingUserId() ?? null
    );
    // 200 的 data 是 `"ok"`（可能是纯文本），按文本解包。
    unwrapVrchatResponse(response, `profile/theme/${id}`, {
        responseType: 'text'
    });
    return {
        id,
        name: params.name ?? '',
        buttonColor: params.buttonColor ?? '',
        iconColor: params.iconColor ?? '',
        subtextColor: params.subtextColor ?? ''
    };
}

/** 删除主题。 */
export async function deleteProfileTheme(themeId: string): Promise<void> {
    throwIfAccountBoundActionLocked();
    const id = requireThemeId(themeId);
    const response = await commands.appVrchatProfileThemeDelete(
        id,
        resolveActingUserId() ?? null
    );
    unwrapVrchatResponse(response, `profile/theme/${id}`, {
        responseType: 'text'
    });
}
