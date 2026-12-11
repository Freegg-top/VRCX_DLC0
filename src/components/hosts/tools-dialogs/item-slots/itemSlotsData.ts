import {
    resolveInventoryImageUrl,
    resolveInventoryName
} from '@/domain/entities/inventory';
import { commands } from '@/platform/tauri/bindings';
import { invoke } from '@/platform/tauri/generatedInvoke';
import vrchatMediaRepository from '@/repositories/vrchatMediaRepository';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';

import type { ItemSlotsEntry, ItemSlotsKind } from './itemSlotsModel';

/**
 * 物品栏位的数据层：候选区（库存）与注册表读写。
 *
 * 候选区照旧版 `galleryStore.refreshEmojiTable / refreshStickerTable`：
 * 取该类型的**全部**未归档库存条目（UGC 与 VRChat 官方都要），由界面按 `isUgc` 分两段。
 * 读命令走仓储封装，仓储层自己带 `actingUserId`（聚焦非活跃账号 → 以该账号读库存）。
 *
 * 注册表：
 * - 写：既有命令 `app__set_vrchat_registry_key(key, value, typeInt)`，命令级尾参、
 *   没有 actingUserId —— 账号身份体现在键名里的账号 id（`{账号 id}_UI.…`）。
 * - 读：**后端目前没有读单个注册表键的命令**（`vrcx_0_host_desktop::vrchat_registry::
 *   get_registry_key` 未暴露成 Tauri 命令，bindings 里只有写 / 备份 / 删目录）。
 *   这里按契约调用 `app__get_vrchat_registry_key({ key })`（应返回该键的值，字符串或 null）；
 *   后端补齐命令后前端无需改动，命令不存在时错误原样透出到界面（不吞错、不静默当空）。
 */

function readNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}

function readString(value: unknown): string | undefined {
    return typeof value === 'string' && value ? value : undefined;
}

/** 库存条目 → 栏位候选条目（旧版 `toInventoryImageEntry`）。 */
export async function fetchItemSlotsEntries(
    kind: ItemSlotsKind
): Promise<ItemSlotsEntry[]> {
    const { items } = await vrchatMediaRepository.collectInventoryItems({
        types: [kind],
        archived: false
    });
    return items.map((item) => {
        const imageUrl = resolveInventoryImageUrl(item);
        return {
            id: item.id,
            name: resolveInventoryName(item),
            imageUrl: imageUrl ? convertFileUrlToImageUrl(imageUrl, 128) : '',
            frames: readNumber(item.metadata?.frames),
            framesOverTime: readNumber(item.metadata?.framesOverTime),
            loopStyle: readString(item.metadata?.loopStyle),
            isUgc: item.flags?.includes('ugc') ?? false
        };
    });
}

/** 读单个 VRChat 注册表键（后端命令待补，见文件头注释）。 */
export function readVrchatRegistryKey(key: string): Promise<unknown> {
    return invoke<unknown>('app__get_vrchat_registry_key', { key });
}

/**
 * 写单个 VRChat 注册表键（字符串值，type 3）。
 * 命令返回 false 视为失败（旧版行为：抛错 → 保存失败提示）。
 */
export async function writeVrchatRegistryKey(
    key: string,
    value: string
): Promise<void> {
    const success = await commands.appSetVrchatRegistryKey(key, value, 3);
    if (success === false) {
        throw new Error(`Failed to write ${key}`);
    }
}
