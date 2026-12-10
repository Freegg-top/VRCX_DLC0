import {
    entityQueryPolicies,
    fetchCachedData,
    queryKeys
} from '@/lib/entityQueryCache';
import { commands } from '@/platform/tauri/bindings';
import type {
    EmojiUploadParams,
    HttpApiExecuteResponse,
    InventoryItemUpdateRequest,
    InventoryItemsCollectInput,
    InventoryListParams,
    MediaAssetUploadRequest,
    MediaFileListParams,
    PrintUploadParams,
    PrintFavoriteBulkResult,
    PrintFavoriteState,
    ProfileDecorationEquipSlot
} from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { isRecord } from '@/shared/utils/record';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';

import { normalizePlatformError } from '../platform/tauri/errors';
import {
    isVrchatRequestError,
    type QueryParams,
    type VrchatRequestResponse,
    unwrapVrchatResponse
} from './vrchatRequest';

type MediaApiRecord = Record<string, unknown>;
type MediaAssetKind = MediaAssetUploadRequest['assetKind'];

type MediaFileVersion = Record<string, unknown> & {
    created_at?: string;
    file?: { url?: string } | null;
    status?: string;
    version?: number;
};

export type MediaFileRecord = MediaApiRecord & {
    animationStyle?: string;
    displayName?: string;
    extension?: string;
    frames?: number;
    framesOverTime?: number;
    id: string;
    maskTag?: string;
    loopStyle?: string;
    mimeType?: string;
    modifiedThumbnailFileName?: string;
    name?: string;
    ownerId?: string;
    tags?: string[];
    versions?: MediaFileVersion[];
};

type MediaPrintFiles = MediaApiRecord & {
    fileId?: string;
    image?: string;
};

export type MediaPrintRecord = MediaApiRecord & {
    authorId?: string;
    authorName?: string;
    createdAt?: string;
    files?: MediaPrintFiles;
    id: string;
    note?: string;
    ownerId?: string;
    timestamp?: string;
    worldId?: string;
    worldName?: string;
};

type InventoryAttribution = MediaApiRecord & {
    creator?: {
        customName?: string;
        userId?: string;
        [key: string]: unknown;
    } | null;
};

type InventoryAttribute = MediaApiRecord & {
    defaultValue?: unknown;
    validator?: MediaApiRecord;
};

type InventoryAsset = MediaApiRecord & {
    fileId?: string;
    frameCount?: number;
    framesPerSecond?: number;
    loopCount?: number;
    totalDurationMs?: number;
    type?: string;
    url?: string;
};

type InventoryItemMetadata = MediaApiRecord & {
    assets?: InventoryAsset[];
    fileId?: string;
    gradientEnd?: string;
    gradientStart?: string;
    imageUrl?: string;
};

export type InventoryItemRecord = MediaApiRecord & {
    acquisition?: string;
    attribution?: InventoryAttribution | null;
    collections?: unknown[];
    created_at?: string;
    createdAt?: string;
    defaultAttributes?: Record<string, InventoryAttribute>;
    description?: string;
    equipSlot?: string;
    equipSlots?: string[];
    expiryDate?: string | null;
    flags?: string[];
    holderId?: string;
    id: string;
    imageUrl?: string;
    thumbnailUrl?: string;
    isArchived?: boolean;
    archived?: boolean;
    isSeen?: boolean;
    itemType?: string;
    type?: string;
    itemTypeLabel?: string;
    last_equipped?: Record<string, string> | null;
    metadata?: InventoryItemMetadata;
    name?: string;
    templateId?: string;
    item?: InventoryItemRecord | null;
    template?: InventoryItemRecord | null;
};

type InventoryItemsResponse = {
    data: InventoryItemRecord[];
    totalCount: number;
};

type InventoryItemsCollectResult = {
    items: InventoryItemRecord[];
    truncated: boolean;
};

type ProfileDecorationEquipInput = {
    expectedUserId: string;
    inventoryId: string;
    equipSlot: ProfileDecorationEquipSlot;
};

type ProfileDecorationUnequipInput = {
    expectedUserId: string;
    equipSlot: ProfileDecorationEquipSlot;
};

interface MediaApiOptions {
    force?: boolean;
}

interface MediaUploadResponse {
    json: MediaApiRecord;
    params: QueryParams;
    status?: number;
}

interface LegacyImageUploadOptions {
    avatarId?: string;
    worldId?: string;
    imageUrl?: string;
    base64File: string;
}

type MediaAssetUploadOptions =
    | { assetKind: Extract<MediaAssetKind, 'gallery' | 'icons' | 'stickers'> }
    | { assetKind: 'emojis'; params: EmojiUploadParams }
    | {
          assetKind: 'prints';
          cropWhiteBorder?: boolean;
          params: PrintUploadParams;
      };

interface MediaCommandOptions {
    params?: QueryParams;
    extra?: MediaApiRecord;
    fallbackMessage?: string;
    path?: string;
}

function unwrapMediaResponse(
    response: HttpApiExecuteResponse,
    options?: MediaCommandOptions
): VrchatRequestResponse<MediaApiRecord>;
function unwrapMediaResponse<TJson>(
    response: HttpApiExecuteResponse,
    options?: MediaCommandOptions
): VrchatRequestResponse<TJson>;
function unwrapMediaResponse<TJson = MediaApiRecord>(
    response: HttpApiExecuteResponse,
    {
        params = {},
        extra = {},
        fallbackMessage = 'Media request failed',
        path = 'media'
    }: MediaCommandOptions = {}
): VrchatRequestResponse<TJson> {
    return {
        ...unwrapVrchatResponse<TJson>(response, path, { fallbackMessage }),
        params,
        ...extra,
        status: response.status
    };
}

async function executeMediaCommand(
    command: () => Promise<HttpApiExecuteResponse>,
    options?: MediaCommandOptions
): Promise<VrchatRequestResponse<MediaApiRecord>>;
async function executeMediaCommand<TJson>(
    command: () => Promise<HttpApiExecuteResponse>,
    options?: MediaCommandOptions
): Promise<VrchatRequestResponse<TJson>>;
async function executeMediaCommand<TJson = MediaApiRecord>(
    command: () => Promise<HttpApiExecuteResponse>,
    options: MediaCommandOptions = {}
): Promise<VrchatRequestResponse<TJson>> {
    try {
        return unwrapMediaResponse<TJson>(await command(), options);
    } catch (error) {
        if (isVrchatRequestError(error)) {
            throw error;
        }
        throw normalizePlatformError(
            error,
            options.fallbackMessage ?? 'Media request failed'
        );
    }
}

/**
 * 读命令按动作身份取数后，同一实体在不同账号下的结果不同。
 * 共享缓存（`fetchCachedData`）必须按账号隔离，否则聚焦切换后会把上一个账号的
 * 结果喂给当前账号（装扮索引 / 库存模板的 staleTime 以小时计）。
 * 未切身份（主会话）时键保持原样，零回归。
 */
function accountScopedQueryKey(
    queryKey: readonly unknown[],
    actingUserId: string | undefined
): readonly unknown[] {
    return actingUserId ? [...queryKey, { actingUserId }] : queryKey;
}

async function getFiles(
    params: MediaFileListParams = {}
): Promise<VrchatRequestResponse<MediaFileRecord[]>> {
    const normalizedParams = { ...params };
    return executeMediaCommand<MediaFileRecord[]>(
        () =>
            commands.appVrchatMediaFilesGet({
                params: normalizedParams,
                // 聚焦非活跃账号 → 以该账号读相册；缺省不带字段（零回归）。
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: normalizedParams
        }
    );
}

async function getFileList(params: MediaFileListParams = {}) {
    return getFiles(params);
}

async function deleteFile(fileId: string) {
    // 聚合态只读：删除文件要落到某个账号的媒体库上。
    throwIfAccountBoundActionLocked();
    const normalizedFileId = fileId.trim();
    if (!normalizedFileId) {
        throw new Error('MediaRepository.deleteFile requires a file id.');
    }

    return executeMediaCommand(
        () =>
            commands.appVrchatMediaFileDelete({
                fileId: normalizedFileId,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            extra: {
                fileId: normalizedFileId
            }
        }
    );
}

async function uploadGalleryImage(imageData: string) {
    // 聚合态只读：上传要写进某个账号的相册。
    throwIfAccountBoundActionLocked();
    const params: QueryParams = {
        tag: 'gallery'
    };
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaGalleryImageUpload({
                imageData,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params
        }
    );
}

async function uploadAvatarGalleryImage(imageData: string, avatarId: string) {
    const normalizedAvatarId = avatarId.trim();
    if (!normalizedAvatarId) {
        throw new Error(
            'MediaRepository.uploadAvatarGalleryImage requires an avatar id.'
        );
    }
    const params: QueryParams = {
        tag: 'avatargallery',
        galleryId: normalizedAvatarId
    };
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaAvatarGalleryImageUpload({
                imageData,
                avatarId: normalizedAvatarId
            }),
        {
            params
        }
    );
}

async function uploadVrcPlusIcon(imageData: string) {
    // 聚合态只读：VRC+ 图标上传要写进某个账号。
    throwIfAccountBoundActionLocked();
    const params: QueryParams = {
        tag: 'icon'
    };
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaVrcPlusIconUpload({
                imageData,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params
        }
    );
}

async function uploadEmoji(imageData: string, params: EmojiUploadParams) {
    // 聚合态只读：表情上传要写进某个账号。
    throwIfAccountBoundActionLocked();
    const normalizedParams = { ...params };
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaEmojiUpload({
                imageData,
                params: normalizedParams,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: normalizedParams
        }
    );
}

async function uploadSticker(imageData: string) {
    // 聚合态只读：贴纸上传要写进某个账号。
    throwIfAccountBoundActionLocked();
    const params: QueryParams = {
        tag: 'sticker',
        maskTag: 'square'
    };
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaStickerUpload({
                imageData,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params
        }
    );
}

async function uploadPrint(
    imageData: string,
    {
        cropWhiteBorder = true,
        params
    }: {
        cropWhiteBorder?: boolean;
        params: PrintUploadParams;
    }
): Promise<MediaUploadResponse> {
    // 聚合态只读：打印上传要写进某个账号。
    throwIfAccountBoundActionLocked();
    const normalizedParams = { ...params };
    const response = await executeMediaCommand(
        () =>
            commands.appVrchatMediaPrintUpload({
                imageData,
                cropWhiteBorder,
                params: normalizedParams,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: normalizedParams,
            fallbackMessage: 'Print upload failed'
        }
    );
    return {
        ...response,
        params: response.params ?? normalizedParams
    };
}

async function uploadAssetImage(
    imageData: string,
    options: MediaAssetUploadOptions
): Promise<MediaUploadResponse> {
    // 聚合态只读：相册 / 图标 / 表情 / 贴纸 / 打印上传都要写进某个账号。
    throwIfAccountBoundActionLocked();
    let input: MediaAssetUploadRequest;
    let normalizedParams: QueryParams = {};
    switch (options.assetKind) {
        case 'gallery':
            input = { assetKind: 'gallery', imageData };
            break;
        case 'icons':
            input = { assetKind: 'icons', imageData };
            break;
        case 'emojis':
            normalizedParams = { ...options.params };
            input = {
                assetKind: 'emojis',
                imageData,
                params: options.params
            };
            break;
        case 'stickers':
            input = { assetKind: 'stickers', imageData };
            break;
        case 'prints':
            normalizedParams = { ...options.params };
            input = {
                assetKind: 'prints',
                imageData,
                cropWhiteBorder: options.cropWhiteBorder ?? false,
                params: options.params
            };
            break;
    }
    const response = await executeMediaCommand(
        () =>
            commands.appVrchatMediaAssetUpload({
                ...input,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: normalizedParams,
            fallbackMessage: 'Media asset upload failed'
        }
    );
    return {
        ...response,
        params: response.params ?? normalizedParams
    };
}

async function getPrints({
    userId,
    n = 100
}: { userId?: string; n?: number } = {}): Promise<
    VrchatRequestResponse<MediaPrintRecord[]>
> {
    const normalizedUserId = userId?.trim() ?? '';
    if (!normalizedUserId) {
        throw new Error('MediaRepository.getPrints requires a user id.');
    }

    return executeMediaCommand<MediaPrintRecord[]>(
        () =>
            commands.appVrchatMediaPrintsGet({
                userId: normalizedUserId,
                n,
                // 聚焦非活跃账号 → 以该账号读打印；缺省不带字段（零回归）。
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: {
                n
            },
            extra: {
                userId: normalizedUserId
            }
        }
    );
}

async function getPrint(printId: string) {
    const normalizedPrintId = printId.trim();
    if (!normalizedPrintId) {
        throw new Error('MediaRepository.getPrint requires a print id.');
    }

    return executeMediaCommand(
        () =>
            commands.appVrchatMediaPrintGet({
                printId: normalizedPrintId,
                // 聚焦非活跃账号 → 以该账号读打印；缺省不带字段（零回归）。
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            extra: {
                printId: normalizedPrintId
            }
        }
    );
}

async function deletePrint(printId: string) {
    // 聚合态只读：删除打印要落到某个账号的媒体库上。
    throwIfAccountBoundActionLocked();
    const normalizedPrintId = printId.trim();
    if (!normalizedPrintId) {
        throw new Error('MediaRepository.deletePrint requires a print id.');
    }

    return executeMediaCommand(
        () =>
            commands.appVrchatMediaPrintDelete({
                printId: normalizedPrintId,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            extra: {
                printId: normalizedPrintId
            }
        }
    );
}

/**
 * 打印收藏夹是账号维度的本地数据（per-owner 分表）。
 *
 * 后端 `app__vrchat_prints_favorites_list` 的动作身份是**命令级位置参数**
 * （第 1 位、类型 `OwnerId | null`），不是 input 结构字段，所以这里按位置传
 * `resolveActingUserId() ?? null`（`null` = 主会话，零回归）。
 *
 * 注意：当前 `src/platform/tauri/bindings.ts` 里该命令仍是零参包装
 * （`() => invoke(name)`，实参不会进入 invoke payload），重新生成 bindings 后本调用才真正生效；
 * 断言只是为了让调用形态先按契约落地并通过类型检查。
 */
async function getPrintFavorites(): Promise<PrintFavoriteState> {
    const listPrintFavorites =
        commands.appVrchatPrintsFavoritesList as unknown as (
            actingUserId: string | null
        ) => Promise<PrintFavoriteState>;
    return listPrintFavorites(resolveActingUserId() ?? null);
}

async function setPrintFavorite(
    printId: string,
    favoriteValue: boolean
): Promise<PrintFavoriteState> {
    // 聚合态只读：收藏打印是账号维度的收藏夹。
    throwIfAccountBoundActionLocked();
    const normalizedPrintId = printId.trim();
    if (!normalizedPrintId) {
        throw new Error(
            'MediaRepository.setPrintFavorite requires a print id.'
        );
    }

    return commands.appVrchatPrintsFavoriteSet({
        printId: normalizedPrintId,
        favorite: favoriteValue,
        ...actingUserIdFields(resolveActingUserId())
    });
}

async function setPrintFavorites(
    printIds: string[],
    favoriteValue: boolean
): Promise<PrintFavoriteBulkResult> {
    // 聚合态只读：批量收藏打印是账号维度的收藏夹。
    throwIfAccountBoundActionLocked();
    const normalizedPrintIds = printIds
        .map((printId) => printId.trim())
        .filter((printId) => printId.length > 0);

    return commands.appVrchatPrintsFavoritesSet({
        printIds: normalizedPrintIds,
        favorite: favoriteValue,
        ...actingUserIdFields(resolveActingUserId())
    });
}

async function getInventoryItems(
    params: InventoryListParams = {}
): Promise<VrchatRequestResponse<InventoryItemsResponse>> {
    const normalizedParams = { ...params };
    return executeMediaCommand<InventoryItemsResponse>(
        () =>
            commands.appVrchatMediaInventoryItemsGet({
                params: normalizedParams,
                // 聚焦非活跃账号 → 以该账号读库存；缺省不带字段（零回归）。
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: normalizedParams
        }
    );
}

async function collectInventoryItems(
    input: InventoryItemsCollectInput = {}
): Promise<InventoryItemsCollectResult> {
    try {
        const result = await commands.appVrchatMediaInventoryItemsCollect({
            ...input,
            // 聚焦非活跃账号 → 以该账号读库存；缺省不带字段（零回归）。
            ...actingUserIdFields(resolveActingUserId())
        });
        const items = result.items.flatMap((value) => {
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
                return [];
            }
            const record: Record<string, unknown> = Object.fromEntries(
                Object.entries(value)
            );
            return typeof record.id === 'string'
                ? [{ ...record, id: record.id }]
                : [];
        });
        return {
            items,
            truncated: result.truncated
        };
    } catch (error) {
        throw normalizePlatformError(error, 'Media request failed');
    }
}

async function getInventoryTemplate(
    inventoryTemplateId: string
): Promise<VrchatRequestResponse<InventoryItemRecord>> {
    const normalizedInventoryTemplateId = inventoryTemplateId.trim();
    if (!normalizedInventoryTemplateId) {
        throw new Error(
            'MediaRepository.getInventoryTemplate requires an inventory template id.'
        );
    }

    // 键与载荷取同一个动作身份：聚焦在请求飞行途中切换也不会串账号。
    const actingUserId = resolveActingUserId();
    return fetchCachedData({
        queryKey: accountScopedQueryKey(
            queryKeys.inventoryTemplate(
                normalizedInventoryTemplateId,
                DEFAULT_VRCHAT_API_ENDPOINT
            ),
            actingUserId
        ),
        policy: entityQueryPolicies.inventoryTemplate,
        queryFn: () =>
            executeMediaCommand<InventoryItemRecord>(
                () =>
                    commands.appVrchatMediaInventoryTemplateGet({
                        inventoryTemplateId: normalizedInventoryTemplateId,
                        // 聚焦非活跃账号 → 以该账号读库存；缺省不带字段（零回归）。
                        ...actingUserIdFields(actingUserId)
                    }),
                {
                    extra: {
                        inventoryTemplateId: normalizedInventoryTemplateId
                    }
                }
            )
    });
}

function isInventoryItemRecord(value: unknown): value is InventoryItemRecord {
    return isRecord(value) && typeof value.id === 'string';
}

async function getCosmeticsIndex(
    itemType: ProfileDecorationEquipSlot
): Promise<InventoryItemRecord[]> {
    // 键与载荷取同一个动作身份：装扮索引是账号维度数据，缓存必须按账号隔离。
    const actingUserId = resolveActingUserId();
    return fetchCachedData({
        queryKey: accountScopedQueryKey(
            queryKeys.cosmeticsIndex(itemType, DEFAULT_VRCHAT_API_ENDPOINT),
            actingUserId
        ),
        policy: entityQueryPolicies.cosmeticsIndex,
        queryFn: async () => {
            try {
                const response = await executeMediaCommand<unknown>(
                    () =>
                        commands.appVrchatMediaCosmeticsIndexGet({
                            itemType,
                            // 聚焦非活跃账号 → 以该账号读装扮索引；缺省不带字段。
                            ...actingUserIdFields(actingUserId)
                        }),
                    { extra: { itemType } }
                );
                return Array.isArray(response.json)
                    ? response.json.filter(isInventoryItemRecord)
                    : [];
            } catch {
                return [];
            }
        }
    });
}

async function getProfileDecorationTemplate(
    itemType: ProfileDecorationEquipSlot,
    templateId: string
): Promise<InventoryItemRecord> {
    const normalizedTemplateId = templateId.trim();
    const cosmetics = await getCosmeticsIndex(itemType);
    const item = cosmetics.find(
        (cosmetic) => cosmetic.id === normalizedTemplateId
    );
    if (item) {
        return item;
    }
    return (await getInventoryTemplate(normalizedTemplateId)).json;
}

async function equipProfileDecoration({
    expectedUserId,
    inventoryId,
    equipSlot
}: ProfileDecorationEquipInput) {
    // 聚合态只读：装扮要装备到某个账号的资料上。
    throwIfAccountBoundActionLocked();
    const normalizedExpectedUserId = expectedUserId.trim();
    const normalizedInventoryId = inventoryId.trim();
    if (!normalizedExpectedUserId) {
        throw new Error(
            'MediaRepository.equipProfileDecoration requires a user id.'
        );
    }
    if (!normalizedInventoryId) {
        throw new Error(
            'MediaRepository.equipProfileDecoration requires an inventory id.'
        );
    }
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaProfileDecorationEquip({
                inventoryId: normalizedInventoryId,
                equipSlot,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            extra: {
                inventoryId: normalizedInventoryId,
                equipSlot
            }
        }
    );
}

async function unequipProfileDecoration({
    expectedUserId,
    equipSlot
}: ProfileDecorationUnequipInput) {
    // 聚合态只读：卸下装扮要改某个账号的资料。
    throwIfAccountBoundActionLocked();
    const normalizedExpectedUserId = expectedUserId.trim();
    if (!normalizedExpectedUserId) {
        throw new Error(
            'MediaRepository.unequipProfileDecoration requires a user id.'
        );
    }
    return executeMediaCommand<string>(
        () =>
            commands.appVrchatMediaProfileDecorationUnequip({
                equipSlot,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            extra: {
                equipSlot
            }
        }
    );
}

async function getUserInventoryItem(
    { inventoryId, userId }: { inventoryId?: string; userId?: string } = {},
    options: MediaApiOptions = {}
) {
    const normalizedInventoryId = inventoryId?.trim() ?? '';
    const normalizedUserId = userId?.trim() ?? '';
    if (!normalizedInventoryId || !normalizedUserId) {
        throw new Error(
            'MediaRepository.getUserInventoryItem requires inventory and user ids.'
        );
    }

    // 键与载荷取同一个动作身份：物品是否可见取决于用谁的凭据读，缓存必须按账号隔离。
    const actingUserId = resolveActingUserId();
    return fetchCachedData({
        queryKey: accountScopedQueryKey(
            queryKeys.userInventoryItem(
                {
                    inventoryId: normalizedInventoryId,
                    userId: normalizedUserId
                },
                DEFAULT_VRCHAT_API_ENDPOINT
            ),
            actingUserId
        ),
        policy: entityQueryPolicies.inventoryCollection,
        force: options.force,
        queryFn: () =>
            executeMediaCommand(
                () =>
                    commands.appVrchatMediaUserInventoryItemGet({
                        userId: normalizedUserId,
                        inventoryId: normalizedInventoryId,
                        // 聚焦非活跃账号 → 以该账号读库存物品；缺省不带字段（零回归）。
                        ...actingUserIdFields(actingUserId)
                    }),
                {
                    extra: {
                        inventoryId: normalizedInventoryId,
                        userId: normalizedUserId
                    }
                }
            )
    });
}

async function updateInventoryItem(
    inventoryId: string,
    params: InventoryItemUpdateRequest
) {
    // 聚合态只读：更新物品（归档等）要改某个账号的库存。
    throwIfAccountBoundActionLocked();
    const normalizedInventoryId = inventoryId.trim();
    if (!normalizedInventoryId) {
        throw new Error(
            'MediaRepository.updateInventoryItem requires an inventory id.'
        );
    }

    const normalizedParams = { ...params };
    return executeMediaCommand(
        () =>
            commands.appVrchatMediaInventoryItemUpdate({
                inventoryId: normalizedInventoryId,
                params: normalizedParams,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: normalizedParams
        }
    );
}

async function consumeInventoryBundle(inventoryId: string) {
    // 聚合态只读：消耗捆绑包要扣某个账号的库存。
    throwIfAccountBoundActionLocked();
    const normalizedInventoryId = inventoryId.trim();
    if (!normalizedInventoryId) {
        throw new Error(
            'MediaRepository.consumeInventoryBundle requires an inventory id.'
        );
    }

    return executeMediaCommand(
        () =>
            commands.appVrchatMediaInventoryBundleConsume({
                inventoryId: normalizedInventoryId,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: {
                inventoryId: normalizedInventoryId
            }
        }
    );
}

async function redeemReward(code: string) {
    // 聚合态只读：兑换码要兑到某个账号上。
    throwIfAccountBoundActionLocked();
    const normalizedCode = code.trim();
    if (!normalizedCode) {
        throw new Error('MediaRepository.redeemReward requires a reward code.');
    }

    return executeMediaCommand(
        () =>
            commands.appVrchatMediaRewardRedeem({
                code: normalizedCode,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            params: {
                code: normalizedCode
            }
        }
    );
}

async function uploadAvatarImageLegacy({
    avatarId,
    imageUrl = '',
    base64File
}: LegacyImageUploadOptions) {
    const normalizedAvatarId = avatarId?.trim() ?? '';
    if (!normalizedAvatarId) {
        throw new Error(
            'MediaRepository.uploadAvatarImageLegacy requires an avatar id.'
        );
    }

    // 聚合态只读：换模型图要写进某个账号的模型。
    throwIfAccountBoundActionLocked();
    const response = await executeMediaCommand(
        () =>
            commands.appVrchatMediaAvatarImageUploadLegacy({
                entityId: normalizedAvatarId,
                imageUrl,
                base64File,
                fileSizeInBytes: null,
                ...actingUserIdFields(resolveActingUserId())
            }),
        {
            fallbackMessage: 'Avatar image upload failed'
        }
    );

    return {
        avatar: response.json?.avatar,
        imageUrl: response.json?.imageUrl,
        fileId: response.json?.fileId,
        fileVersion: response.json?.fileVersion
    };
}

async function uploadWorldImageLegacy({
    worldId,
    imageUrl = '',
    base64File
}: LegacyImageUploadOptions) {
    const normalizedWorldId = worldId?.trim() ?? '';
    if (!normalizedWorldId) {
        throw new Error(
            'MediaRepository.uploadWorldImageLegacy requires a world id.'
        );
    }

    const response = await executeMediaCommand(
        () =>
            commands.appVrchatMediaWorldImageUploadLegacy({
                entityId: normalizedWorldId,
                imageUrl,
                base64File,
                fileSizeInBytes: null
            }),
        {
            fallbackMessage: 'World image upload failed'
        }
    );

    return {
        world: response.json?.world,
        imageUrl: response.json?.imageUrl,
        fileId: response.json?.fileId,
        fileVersion: response.json?.fileVersion
    };
}

const vrchatMediaRepository = Object.freeze({
    getFiles,
    getFileList,
    deleteFile,
    uploadGalleryImage,
    uploadAvatarGalleryImage,
    uploadVrcPlusIcon,
    uploadEmoji,
    uploadSticker,
    uploadPrint,
    uploadAssetImage,
    getPrints,
    getPrint,
    deletePrint,
    getPrintFavorites,
    setPrintFavorite,
    setPrintFavorites,
    getInventoryItems,
    collectInventoryItems,
    getInventoryTemplate,
    getProfileDecorationTemplate,
    equipProfileDecoration,
    unequipProfileDecoration,
    getUserInventoryItem,
    updateInventoryItem,
    consumeInventoryBundle,
    redeemReward,
    uploadAvatarImageLegacy,
    uploadWorldImageLegacy
});

export default vrchatMediaRepository;
