import {
    ArchiveIcon,
    ClipboardPasteIcon,
    GiftIcon,
    ImageIcon,
    PackageIcon,
    RotateCcwIcon,
    SlidersHorizontalIcon,
    Trash2Icon,
    UploadIcon
} from 'lucide-react';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { FileDropOverlay } from '@/components/file-drop/FileDropOverlay';
import {
    EmptyState,
    LoadingState,
    PageBody,
    PageScaffold
} from '@/components/layout/PageScaffold';
import { ToolbarRefreshButton } from '@/components/layout/ToolbarControls';
import { ToolPageHeader } from '@/components/layout/ToolPageHeader';
import { ImageCropDialog } from '@/components/media/ImageCropDialog';
import {
    isArchivedInventoryItem,
    isEquippedProfileDecoration,
    resolveInventoryDescription,
    resolveInventoryImageUrl,
    resolveInventoryName,
    resolveInventoryType,
    resolveProfileDecorationMutation,
    resolveProfileDecorationPreviewUrl,
    resolveProfileDecorationTypeLabelKey
} from '@/domain/entities/inventory';
import { formatDateFilter } from '@/lib/dateTime';
import type {
    InventoryItemRecord,
    MediaFileRecord
} from '@/repositories/vrchatMediaRepository';
import { openExternalLink } from '@/services/entityMediaService';
import { IMAGE_UPLOAD_ACCEPT } from '@/shared/constants/imageUpload';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import {
    Popover,
    PopoverContent,
    PopoverHeader,
    PopoverTitle,
    PopoverTrigger
} from '@/ui/shadcn/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import {
    ToggleGroup,
    ToggleGroupItem,
    ToggleGroupSeparator
} from '@/ui/shadcn/toggle-group';

import { GalleryEmojiImage } from './components/GalleryEmojiImage';
import { GalleryEmojiUploadSettings } from './components/GalleryEmojiUploadSettings';
import { GalleryGridDensityMenu } from './components/GalleryGridDensityMenu';
import { InventoryItemTile } from './components/InventoryItemTile';
import { MediaAssetTile, shortAssetId } from './components/MediaAssetTile';
import type {
    MediaAssetBadge,
    MediaPreviewOptions
} from './components/MediaAssetTile';
import { MediaLibraryToolbar } from './components/MediaLibraryToolbar';
import { type getGalleryGridDensityConfig } from './galleryDensity';
import {
    CATEGORY_DEFINITIONS,
    CATEGORY_ORDER,
    getLatestFileUrl,
    getUsefulDisplayName,
    scopeKey,
    type InventoryCategory,
    type InventorySource
} from './inventoryHelpers';
import {
    useInventoryPageState,
    type InventoryRow
} from './useInventoryPageState';

type PreviewHandler = (options: MediaPreviewOptions) => void;

function InventoryFileCard({
    category,
    file,
    mutatingKey,
    onPreview,
    onDelete
}: {
    category: InventoryCategory;
    file: MediaFileRecord;
    mutatingKey: string;
    onPreview: PreviewHandler;
    onDelete: (fileId: string) => void;
}) {
    const { t } = useTranslation();
    // 聚合态只读：删除文件要落到某个账号的媒体库上。
    const { locked: accountActionsLocked } = useAccountBoundActionLock();
    const imageUrl = getLatestFileUrl(file);
    const displayName = getUsefulDisplayName(file);
    const isMutating = mutatingKey === `file:${file.id}`;
    const hideFileName = category === 'emojis' || category === 'stickers';
    const badges =
        category === 'emojis'
            ? [
                  file.loopStyle
                      ? { key: 'loopStyle', label: file.loopStyle }
                      : null,
                  file.animationStyle
                      ? { key: 'animationStyle', label: file.animationStyle }
                      : null,
                  file.framesOverTime
                      ? {
                            key: 'fps',
                            label: `${file.framesOverTime}${t('view.tools.label.fps')}`
                        }
                      : null,
                  file.frames
                      ? {
                            key: 'frames',
                            label: `${file.frames}${t('view.tools.label.frames')}`
                        }
                      : null
              ].filter(Boolean)
            : [];

    return (
        <MediaAssetTile
            title={displayName || shortAssetId(file.id)}
            subtitle={displayName ? shortAssetId(file.id) : ''}
            badges={badges}
            imageUrl={imageUrl}
            alt={displayName || file.id}
            imageFit="contain"
            hideContent={hideFileName}
            placeholderIcon={ImageIcon}
            renderMedia={
                category === 'emojis' && imageUrl
                    ? ({ className }: { className: string }) => (
                          <GalleryEmojiImage
                              file={category === 'emojis' ? file : null}
                              imageUrl={imageUrl}
                              alt={displayName || file.id}
                              className={className}
                          />
                      )
                    : null
            }
            onPreview={() =>
                onPreview({
                    id: file.id,
                    title: displayName || file.id,
                    url: imageUrl
                })
            }
            menuLabel={t('accessibility.more')}
            menuActions={[
                {
                    key: 'delete',
                    label: t('common.actions.delete'),
                    icon: Trash2Icon,
                    destructive: true,
                    disabled: isMutating || accountActionsLocked,
                    onSelect: () => onDelete(file.id)
                }
            ]}
        />
    );
}

export function InventoryItemCard({
    item,
    currentUserId,
    mutatingKey,
    profileDecorationMutationPending,
    onPreview,
    onArchive,
    onConsumeBundle,
    onSetProfileDecorationEquipped
}: {
    item: InventoryItemRecord;
    currentUserId: string | null;
    mutatingKey: string;
    profileDecorationMutationPending: boolean;
    onPreview: PreviewHandler;
    onArchive: (inventoryId: string, archived: boolean) => void;
    onConsumeBundle: (inventoryId: string) => void;
    onSetProfileDecorationEquipped: (item: InventoryItemRecord) => void;
}) {
    const { t } = useTranslation();
    // 聚合态只读：装备 / 卸下装扮、消耗捆绑包、归档都要改某个账号的库存。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const imageUrl = resolveInventoryImageUrl(item);
    const name = resolveInventoryName(item);
    const description = resolveInventoryDescription(item);
    const itemType = resolveInventoryType(item);
    const archived = isArchivedInventoryItem(item);
    const profileDecorationTypeLabelKey =
        resolveProfileDecorationTypeLabelKey(itemType);
    const profileDecorationMutation = resolveProfileDecorationMutation(
        item,
        currentUserId
    );
    const previewUrl = profileDecorationTypeLabelKey
        ? resolveProfileDecorationPreviewUrl(item)
        : imageUrl;
    const isMutating = mutatingKey === `inventory:${item.id}`;
    const timestamp =
        item.created_at || item.createdAt
            ? formatDateFilter(item.created_at || item.createdAt, 'long')
            : '';
    const isUnequip = profileDecorationMutation?.action === 'unequip';
    const profileDecorationAction = profileDecorationMutation
        ? {
              label: t(
                  isUnequip
                      ? 'dialog.inventory.unequip'
                      : 'dialog.inventory.equip'
              ),
              variant: isUnequip ? ('ghost' as const) : ('outline' as const),
              title: lockHint || undefined,
              disabled:
                  isMutating ||
                  profileDecorationMutationPending ||
                  accountActionsLocked,
              onClick: () => onSetProfileDecorationEquipped(item)
          }
        : null;
    const primaryAction =
        itemType === 'bundle'
            ? {
                  label: t('dialog.gallery_icons.consume_bundle'),
                  icon: GiftIcon,
                  title: lockHint || undefined,
                  disabled: isMutating || accountActionsLocked,
                  onClick: () => onConsumeBundle(item.id)
              }
            : profileDecorationAction;
    const badges: Array<MediaAssetBadge | null> = [
        itemType
            ? {
                  key: 'type',
                  label: profileDecorationTypeLabelKey
                      ? t(profileDecorationTypeLabelKey)
                      : itemType
              }
            : null,
        archived
            ? {
                  key: 'archived',
                  label: t('dialog.inventory.archived'),
                  variant: 'secondary'
              }
            : null
    ];

    return (
        <InventoryItemTile
            title={name || shortAssetId(item.id)}
            description={description}
            timestamp={timestamp}
            badges={badges}
            imageUrl={imageUrl}
            alt={name || item.id}
            isCurrent={isEquippedProfileDecoration(item)}
            currentLabel={t('dialog.inventory.equipped')}
            onPreview={() =>
                onPreview({
                    id: item.id,
                    url: previewUrl,
                    title: name || item.id
                })
            }
            primaryAction={primaryAction}
            menuLabel={t('accessibility.more')}
            menuActions={[
                {
                    key: archived ? 'unarchive' : 'archive',
                    label: archived
                        ? t('dialog.inventory.unarchive')
                        : t('dialog.inventory.archive'),
                    icon: archived ? RotateCcwIcon : ArchiveIcon,
                    title: lockHint || undefined,
                    disabled: isMutating || accountActionsLocked,
                    onSelect: () => onArchive(item.id, !archived)
                }
            ]}
        />
    );
}

function InventoryRows({
    category,
    rows,
    source,
    loading,
    densityConfig,
    currentUserId,
    mutatingKey,
    profileDecorationMutationPending,
    onPreview,
    onDeleteFile,
    onArchive,
    onConsumeBundle,
    onSetProfileDecorationEquipped
}: {
    category: InventoryCategory;
    rows: InventoryRow[];
    source?: InventorySource;
    loading?: boolean;
    densityConfig: ReturnType<typeof getGalleryGridDensityConfig>;
    currentUserId: string | null;
    mutatingKey: string;
    profileDecorationMutationPending: boolean;
    onPreview: PreviewHandler;
    onDeleteFile: (fileId: string) => void;
    onArchive: (inventoryId: string, archived: boolean) => void;
    onConsumeBundle: (inventoryId: string) => void;
    onSetProfileDecorationEquipped: (item: InventoryItemRecord) => void;
}) {
    const { t } = useTranslation();

    if (loading) {
        return <LoadingState className="min-h-72" />;
    }

    if (!rows.length) {
        return (
            <EmptyState
                icon={source === 'file' ? ImageIcon : PackageIcon}
                title={t('dialog.inventory.empty_title')}
                description={t('dialog.inventory.empty_description')}
                className="min-h-72"
            />
        );
    }

    return (
        <div className={`${densityConfig.inventoryGridClass} p-1`}>
            {rows.map((row) =>
                source === 'file' ? (
                    <InventoryFileCard
                        key={row.id}
                        category={category}
                        file={row}
                        mutatingKey={mutatingKey}
                        onPreview={onPreview}
                        onDelete={onDeleteFile}
                    />
                ) : (
                    <InventoryItemCard
                        key={row.id}
                        item={row}
                        currentUserId={currentUserId}
                        mutatingKey={mutatingKey}
                        profileDecorationMutationPending={
                            profileDecorationMutationPending
                        }
                        onPreview={onPreview}
                        onArchive={onArchive}
                        onConsumeBundle={onConsumeBundle}
                        onSetProfileDecorationEquipped={
                            onSetProfileDecorationEquipped
                        }
                    />
                )
            )}
        </div>
    );
}

export function InventoryPage() {
    // 聚合态整页不可用：装备 / 卸下装扮 / 消耗 / 兑换 / 更新物品 / 上传都要写某个账号。
    return (
        <AccountBoundPageGate>
            <InventoryPageContent />
        </AccountBoundPageGate>
    );
}

function InventoryPageContent() {
    const { t } = useTranslation();
    // 聚合态只读：兑换 / 上传都要写进某个账号。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const { pasteScopeRef, uploadInputRef, ...inventory } =
        useInventoryPageState();

    return (
        <PageScaffold ref={pasteScopeRef} className="gallery-page">
            <FileDropOverlay
                active={inventory.fileDropActive}
                label={t('view.tools.file_drop.upload_to', {
                    target: t(
                        CATEGORY_DEFINITIONS[inventory.activeCategory].labelKey
                    )
                })}
            />
            <Input
                ref={uploadInputRef}
                type="file"
                accept={IMAGE_UPLOAD_ACCEPT}
                className="hidden"
                onChange={inventory.uploadSelectedFile}
            />
            <ToolPageHeader
                toolKey="inventory"
                status={
                    inventory.uploadingTarget ? (
                        <Badge variant="outline">
                            {t('message.upload.loading')}{' '}
                            {inventory.uploadingTarget}
                        </Badge>
                    ) : null
                }
                actions={
                    <>
                        <GalleryGridDensityMenu
                            gridDensity={inventory.gridDensity}
                            onGridDensityChange={inventory.changeGridDensity}
                        />
                        <ToolbarRefreshButton
                            onRefresh={() => {
                                inventory.refreshScope(
                                    inventory.activeCategory,
                                    inventory.activeSubTab
                                );
                            }}
                        />
                        <AccountBoundActionTooltip
                            locked={accountActionsLocked}
                        >
                            <Button
                                variant="outline"
                                size="sm"
                                title={lockHint || undefined}
                                disabled={
                                    inventory.mutatingKey ===
                                        'inventory:redeem' ||
                                    accountActionsLocked
                                }
                                onClick={() => {
                                    inventory.redeemReward();
                                }}
                            >
                                <GiftIcon data-icon="inline-start" />
                                {t('dialog.gallery_icons.redeem')}
                            </Button>
                        </AccountBoundActionTooltip>
                    </>
                }
            />
            <PageBody>
                <Tabs
                    value={inventory.activeCategory}
                    onValueChange={inventory.setActiveCategory}
                    className="min-h-0 flex-1"
                >
                    <TabsList className="max-w-full flex-wrap justify-start">
                        {CATEGORY_ORDER.map((category) => (
                            <TabsTrigger
                                key={category}
                                value={category}
                                className="flex-none"
                            >
                                {t(CATEGORY_DEFINITIONS[category].labelKey)}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {CATEGORY_ORDER.map((category) => {
                        const visibleTabs =
                            inventory.visibleTabsByCategory[category];
                        const categorySubTab = visibleTabs.some(
                            (entry) =>
                                entry.key === inventory.activeSubTabs[category]
                        )
                            ? inventory.activeSubTabs[category]
                            : (visibleTabs[0]?.key ?? '');
                        const selectedTab = visibleTabs.find(
                            (entry) => entry.key === categorySubTab
                        );
                        const selectedScopeKey = scopeKey(
                            category,
                            categorySubTab
                        );
                        const rows =
                            inventory.rowsByScope[selectedScopeKey] || [];
                        const loading =
                            inventory.loadingByScope[selectedScopeKey];
                        const selectedUploadTarget = selectedTab?.uploadTarget;
                        const uploadDisabled =
                            !inventory.isVrcPlusSupporter ||
                            Boolean(inventory.uploadingTarget) ||
                            inventory.clipboardPasting ||
                            accountActionsLocked;
                        const showEmojiUploadOptions =
                            category === 'emojis' &&
                            categorySubTab === 'custom';
                        return (
                            <TabsContent
                                key={category}
                                value={category}
                                className="mt-2 flex min-h-0 flex-1 data-hidden:hidden"
                            >
                                <div className="flex min-h-0 flex-1 flex-col gap-3">
                                    <MediaLibraryToolbar
                                        leading={
                                            <ToggleGroup
                                                value={[categorySubTab]}
                                                onValueChange={(next) => {
                                                    const selected =
                                                        visibleTabs.find(
                                                            (tab) =>
                                                                tab.key ===
                                                                next[0]
                                                        );
                                                    if (selected) {
                                                        inventory.setActiveSubTabs(
                                                            (current) => ({
                                                                ...current,
                                                                [category]:
                                                                    selected.key
                                                            })
                                                        );
                                                    }
                                                }}
                                                variant="outline"
                                                size="sm"
                                            >
                                                {visibleTabs.map(
                                                    (tab, index) => (
                                                        <Fragment key={tab.key}>
                                                            {index > 0 ? (
                                                                <ToggleGroupSeparator />
                                                            ) : null}
                                                            <ToggleGroupItem
                                                                value={tab.key}
                                                            >
                                                                {t(
                                                                    tab.labelKey
                                                                )}
                                                            </ToggleGroupItem>
                                                        </Fragment>
                                                    )
                                                )}
                                            </ToggleGroup>
                                        }
                                        actions={
                                            showEmojiUploadOptions ||
                                            selectedUploadTarget ? (
                                                <>
                                                    {showEmojiUploadOptions ? (
                                                        <Popover>
                                                            <PopoverTrigger
                                                                render={
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                    >
                                                                        <SlidersHorizontalIcon data-icon="inline-start" />
                                                                        {t(
                                                                            'dialog.gallery_icons.upload_options'
                                                                        )}
                                                                    </Button>
                                                                }
                                                            />
                                                            <PopoverContent
                                                                align="end"
                                                                className="w-80"
                                                            >
                                                                <PopoverHeader>
                                                                    <PopoverTitle>
                                                                        {t(
                                                                            'dialog.gallery_icons.upload_options'
                                                                        )}
                                                                    </PopoverTitle>
                                                                </PopoverHeader>
                                                                <GalleryEmojiUploadSettings
                                                                    compact
                                                                    emojiAnimType={
                                                                        inventory.emojiAnimType
                                                                    }
                                                                    emojiAnimationStyle={
                                                                        inventory.emojiAnimationStyle
                                                                    }
                                                                    emojiAnimFps={
                                                                        inventory.emojiAnimFps
                                                                    }
                                                                    emojiAnimFrameCount={
                                                                        inventory.emojiAnimFrameCount
                                                                    }
                                                                    emojiAnimLoopPingPong={
                                                                        inventory.emojiAnimLoopPingPong
                                                                    }
                                                                    onEmojiAnimTypeChange={
                                                                        inventory.setEmojiAnimType
                                                                    }
                                                                    onEmojiAnimationStyleChange={
                                                                        inventory.setEmojiAnimationStyle
                                                                    }
                                                                    onEmojiAnimFpsChange={
                                                                        inventory.setEmojiAnimFps
                                                                    }
                                                                    onEmojiAnimFrameCountChange={
                                                                        inventory.setEmojiAnimFrameCount
                                                                    }
                                                                    onEmojiAnimLoopPingPongChange={
                                                                        inventory.setEmojiAnimLoopPingPong
                                                                    }
                                                                    onCreateAnimatedEmoji={() => {
                                                                        openExternalLink(
                                                                            'https://vrcemoji.com'
                                                                        );
                                                                    }}
                                                                />
                                                            </PopoverContent>
                                                        </Popover>
                                                    ) : null}
                                                    {selectedUploadTarget ? (
                                                        <>
                                                            <AccountBoundActionTooltip
                                                                locked={
                                                                    accountActionsLocked
                                                                }
                                                            >
                                                                <Button
                                                                    variant="outline"
                                                                    size="sm"
                                                                    title={
                                                                        lockHint ||
                                                                        undefined
                                                                    }
                                                                    disabled={
                                                                        uploadDisabled
                                                                    }
                                                                    onClick={() =>
                                                                        inventory.beginUpload(
                                                                            selectedUploadTarget
                                                                        )
                                                                    }
                                                                >
                                                                    <UploadIcon data-icon="inline-start" />
                                                                    {t(
                                                                        'dialog.gallery_icons.upload'
                                                                    )}
                                                                </Button>
                                                            </AccountBoundActionTooltip>
                                                            <AccountBoundActionTooltip
                                                                locked={
                                                                    accountActionsLocked
                                                                }
                                                            >
                                                                <Button
                                                                    variant="outline"
                                                                    size="sm"
                                                                    title={
                                                                        lockHint ||
                                                                        undefined
                                                                    }
                                                                    disabled={
                                                                        uploadDisabled
                                                                    }
                                                                    onClick={() => {
                                                                        void inventory.pasteClipboardUpload(
                                                                            selectedUploadTarget
                                                                        );
                                                                    }}
                                                                >
                                                                    <ClipboardPasteIcon data-icon="inline-start" />
                                                                    {t(
                                                                        'dialog.gallery_icons.paste_upload'
                                                                    )}
                                                                </Button>
                                                            </AccountBoundActionTooltip>
                                                        </>
                                                    ) : null}
                                                </>
                                            ) : null
                                        }
                                    />
                                    <div className="min-h-0 flex-1 overflow-y-auto p-1">
                                        <InventoryRows
                                            category={category}
                                            rows={rows}
                                            source={selectedTab?.source}
                                            loading={loading}
                                            densityConfig={
                                                inventory.gridDensityConfig
                                            }
                                            currentUserId={
                                                inventory.currentUserId
                                            }
                                            mutatingKey={inventory.mutatingKey}
                                            profileDecorationMutationPending={
                                                inventory.profileDecorationMutationPending
                                            }
                                            onPreview={
                                                inventory.openImagePreview
                                            }
                                            onDeleteFile={(fileId) => {
                                                inventory.deleteFileAsset(
                                                    fileId
                                                );
                                            }}
                                            onArchive={(
                                                inventoryId,
                                                archived
                                            ) => {
                                                inventory.archiveInventoryItem(
                                                    inventoryId,
                                                    archived
                                                );
                                            }}
                                            onConsumeBundle={(inventoryId) => {
                                                inventory.consumeInventoryBundle(
                                                    inventoryId
                                                );
                                            }}
                                            onSetProfileDecorationEquipped={
                                                inventory.setProfileDecorationEquipped
                                            }
                                        />
                                    </div>
                                </div>
                            </TabsContent>
                        );
                    })}
                </Tabs>
            </PageBody>
            <ImageCropDialog
                open={Boolean(inventory.cropRequest)}
                file={inventory.cropRequest?.file || null}
                aspectRatio={inventory.cropRequest?.aspectRatio || 1}
                title={t('dialog.change_content_image.upload')}
                onOpenChange={(open) => {
                    if (!open) {
                        inventory.closeCropRequest();
                    }
                }}
                onConfirm={inventory.confirmCroppedUpload}
            />
        </PageScaffold>
    );
}
