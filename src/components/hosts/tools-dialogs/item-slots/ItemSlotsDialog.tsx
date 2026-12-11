import {
    DndContext,
    DragOverlay,
    PointerSensor,
    pointerWithin,
    rectIntersection,
    useSensor,
    useSensors,
    type CollisionDetection,
    type DragEndEvent,
    type DragStartEvent,
    type DropAnimation
} from '@dnd-kit/core';
import { LockIcon, RefreshCwIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { cn } from '@/lib/utils';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Alert, AlertDescription } from '@/ui/shadcn/alert';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';

import {
    fetchItemSlotsEntries,
    readVrchatRegistryKey,
    writeVrchatRegistryKey
} from './itemSlotsData';
import { ItemSlotsImage } from './ItemSlotsImage';
import {
    GROUP_COUNT,
    MAX_SLOTS_PER_GROUP,
    applyItemSlotsDrop,
    createDefaultGroups,
    hasOverLimitGroup,
    itemSlotsGroupKey,
    parseItemSlotsGroup,
    renameGroupAt,
    serializeItemSlotsGroup,
    splitPaletteSections,
    type ItemSlotsDropSource,
    type ItemSlotsDropTarget,
    type ItemSlotsEntry,
    type ItemSlotsGroup,
    type ItemSlotsKind
} from './itemSlotsModel';
import { SlotPaletteItem } from './SlotPaletteItem';
import { SlotRadialGroup } from './SlotRadialGroup';

type ItemSlotsDragData = {
    source?: ItemSlotsDropSource;
    target?: ItemSlotsDropTarget;
};

function readDragSource(
    active: DragEndEvent['active']
): ItemSlotsDropSource | null {
    const data = active.data.current as ItemSlotsDragData | undefined;
    return data?.source ?? null;
}

function readDropTarget(
    over: DragEndEvent['over']
): ItemSlotsDropTarget | null {
    if (!over) {
        return null;
    }
    const data = over.data.current as ItemSlotsDragData | undefined;
    return data?.target ?? null;
}

/** 指针优先（落哪放哪），指针不在任何落点上时退到矩形相交。 */
const itemSlotsCollisionDetection: CollisionDetection = (args) => {
    const pointerCollisions = pointerWithin(args);
    return pointerCollisions.length > 0
        ? pointerCollisions
        : rectIntersection(args);
};

/** 表情栏位（工具入口用，kind 固定）。 */
export function EmojiSlotsDialog(props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return <ItemSlotsDialog {...props} kind="emoji" />;
}

/** 贴纸栏位（工具入口用，kind 固定）。 */
export function StickerSlotsDialog(props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return <ItemSlotsDialog {...props} kind="sticker" />;
}

const paletteSectionLabelKey: Record<'ugc' | 'vrc', string> = {
    ugc: 'your_items',
    vrc: 'vrchat_items'
};

/**
 * 物品栏位（表情 / 贴纸快捷栏）。
 *
 * 机制照旧版 `src/views/Tools/dialogs/ItemSlotsDialog/*`（逐条保留）：
 * 3 个自定义分组 + 环形栏位、组名重命名、候选区两段（我的 / VRChat 官方）、
 * 拖拽放置（同组移动 / 跨组移动 / 落到组中心追加 / 落到具体栏位顶替）、
 * 拖到组外 = 移出栏位、游戏运行时整体锁定（提示 + 全部禁用 + 保存被拦）、
 * 每组 9 个上限与超限提示、保存写 3 个注册表键、刷新（强制重拉候选区）、
 * 游戏退出后自动重读分组、未知条目显示占位。
 *
 * 多账号：视角账号 = 聚焦账号，否则会话账号；聚合态下全部编辑动作禁用并提示
 * 「聚焦账号后可用」（保存另有动作守卫兜底）。注册表键自带账号 id，
 * 库存读命令由仓储层带 `actingUserId`。
 *
 * 读注册表键的命令后端尚未提供（见 `itemSlotsData.ts` 文件头）：命令不存在时
 * 错误原样显示在对话框顶部，不会静默当成空分组。
 */
export function ItemSlotsDialog({
    open,
    onOpenChange,
    kind
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    kind: ItemSlotsKind;
}) {
    const { t } = useTranslation();
    const i18nPrefix = `dialog.gallery_icons.${kind}_slots`;
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const ownerScope = useOwnerDataScope();
    // 视角账号：聚焦 → 聚焦账号；单账号 / 聚合 → 会话账号（聚合态编辑禁用）。
    const currentUserId =
        (ownerScope?.length === 1 ? ownerScope[0] : '') || authUserId;
    const isGameRunning = useRuntimeStore(
        (state) => state.gameState.isGameRunning === true
    );
    const { locked, lockHint } = useAccountBoundActionLock();
    const disabled = isGameRunning || locked;

    const [groups, setGroups] = useState<ItemSlotsGroup[]>(createDefaultGroups);
    const [entries, setEntries] = useState<ItemSlotsEntry[]>([]);
    const [isDirty, setIsDirty] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState<unknown>(null);
    const [saving, setSaving] = useState(false);
    const [activeDrag, setActiveDrag] = useState<ItemSlotsDropSource | null>(
        null
    );
    const [dropAnimation, setDropAnimation] = useState<
        DropAnimation | null | undefined
    >(undefined);
    // 候选区是否已取过：只给 `reload` 读，避免它进 effect 依赖造成重复拉取。
    const entriesRef = useRef<ItemSlotsEntry[]>([]);
    const wasGameRunningRef = useRef(isGameRunning);
    const sensors = useSensors(
        // 小位移才起拖：单纯点一下不会变成「拖到组外 = 移出栏位」。
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
    );

    const loadGroups = useCallback(async () => {
        if (!currentUserId) {
            setGroups(createDefaultGroups());
            setIsDirty(false);
            return;
        }
        const values = await Promise.all(
            Array.from({ length: GROUP_COUNT }, (_, index) =>
                readVrchatRegistryKey(
                    itemSlotsGroupKey(currentUserId, kind, index)
                )
            )
        );
        setGroups(
            values.map((value, index) => parseItemSlotsGroup(value, index))
        );
        setIsDirty(false);
    }, [currentUserId, kind]);

    const loadEntries = useCallback(async () => {
        const next = await fetchItemSlotsEntries(kind);
        entriesRef.current = next;
        setEntries(next);
    }, [kind]);

    const reload = useCallback(
        async (refreshItems: boolean) => {
            setIsLoading(true);
            const shouldRefreshItems =
                refreshItems || entriesRef.current.length === 0;
            const results = await Promise.allSettled([
                loadGroups(),
                shouldRefreshItems ? loadEntries() : Promise.resolve()
            ]);
            const failure = results.find(
                (result) => result.status === 'rejected'
            );
            setLoadError(failure ? failure.reason : null);
            setIsLoading(false);
        },
        [loadEntries, loadGroups]
    );

    useEffect(() => {
        if (open) {
            void reload(false);
        }
    }, [open, reload]);

    useEffect(() => {
        const wasRunning = wasGameRunningRef.current;
        wasGameRunningRef.current = isGameRunning;
        // 游戏退出后重读分组（游戏运行期间的改动没有保存过）。
        if (open && wasRunning && !isGameRunning) {
            void loadGroups();
        }
    }, [isGameRunning, loadGroups, open]);

    const entryById = useMemo(
        () => new Map(entries.map((entry) => [entry.id, entry])),
        [entries]
    );
    const paletteSections = useMemo(
        () => splitPaletteSections(entries),
        [entries]
    );
    const getEntry = useCallback(
        (id: string) => entryById.get(id) ?? null,
        [entryById]
    );

    const canSave =
        isDirty &&
        !isGameRunning &&
        !locked &&
        !saving &&
        Boolean(currentUserId) &&
        !hasOverLimitGroup(groups);

    function updateGroups(next: ItemSlotsGroup[]) {
        setGroups(next);
        setIsDirty(true);
    }

    function renameGroup(groupIndex: number, name: string) {
        if (disabled) {
            return;
        }
        updateGroups(renameGroupAt(groups, groupIndex, name));
    }

    function handleDragStart({ active }: DragStartEvent) {
        setActiveDrag(readDragSource(active));
    }

    function handleDragEnd({ active, over }: DragEndEvent) {
        const source = readDragSource(active);
        const target = readDropTarget(over);
        const next = disabled
            ? null
            : applyItemSlotsDrop(groups, source, target);
        // 旧版：落点被接受 → 不播回落动画（直接就位）；被拒绝 → 播回落动画。
        setDropAnimation(next ? null : undefined);
        setActiveDrag(null);
        if (next) {
            updateGroups(next);
        }
    }

    function handleDragCancel() {
        setActiveDrag(null);
    }

    async function save() {
        if (isGameRunning) {
            toast.add({
                type: 'error',
                title: t(`${i18nPrefix}.game_running_locked`)
            });
            return;
        }
        if (!currentUserId || saving) {
            return;
        }
        setSaving(true);
        try {
            // 聚合态只读：保存要改某个账号的注册表快捷栏。
            throwIfAccountBoundActionLocked();
            for (const [index, group] of groups.entries()) {
                await writeVrchatRegistryKey(
                    itemSlotsGroupKey(currentUserId, kind, index),
                    serializeItemSlotsGroup(group, index)
                );
            }
            setIsDirty(false);
            onOpenChange(false);
            toast.add({ type: 'success', title: t(`${i18nPrefix}.saved`) });
        } catch (error) {
            console.error(error);
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t(`${i18nPrefix}.save_failed`),
                    // 聚焦副号：透出后端文案（凭据过期等）。
                    resolveActingUserId()
                )
            });
        } finally {
            setSaving(false);
        }
    }

    const activeDragEntryId =
        activeDrag?.type === 'palette'
            ? activeDrag.itemId
            : activeDrag
              ? (groups[activeDrag.group]?.ids[activeDrag.index] ?? '')
              : '';

    const saveButton = (
        <Button
            type="button"
            size="sm"
            title={lockHint || undefined}
            disabled={!canSave}
            onClick={() => void save()}
        >
            {t(`${i18nPrefix}.save`)}
        </Button>
    );

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="flex max-h-[85vh] flex-col sm:max-w-4xl"
                showCloseButton={false}
                initialFocus={false}
            >
                <DialogHeader>
                    <DialogTitle>{t(`${i18nPrefix}.header`)}</DialogTitle>
                </DialogHeader>

                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
                    {isGameRunning ? (
                        <Alert>
                            <LockIcon />
                            <AlertDescription>
                                {t(`${i18nPrefix}.game_running_locked`)}
                            </AlertDescription>
                        </Alert>
                    ) : null}
                    {locked ? (
                        <Alert>
                            <LockIcon />
                            <AlertDescription>{lockHint}</AlertDescription>
                        </Alert>
                    ) : null}
                    {loadError ? (
                        <Alert variant="destructive">
                            <AlertDescription>
                                {actionErrorTitle(
                                    loadError,
                                    t('common.error.failed_to_load_data'),
                                    resolveActingUserId()
                                )}
                            </AlertDescription>
                        </Alert>
                    ) : null}

                    <DndContext
                        sensors={sensors}
                        collisionDetection={itemSlotsCollisionDetection}
                        onDragStart={handleDragStart}
                        onDragEnd={handleDragEnd}
                        onDragCancel={handleDragCancel}
                    >
                        <div className="flex flex-wrap justify-center gap-6">
                            {groups.map((group, groupIndex) => (
                                <SlotRadialGroup
                                    key={groupIndex}
                                    group={group}
                                    groupIndex={groupIndex}
                                    maxSlots={MAX_SLOTS_PER_GROUP}
                                    getEntry={getEntry}
                                    unknownLabel={t(
                                        `${i18nPrefix}.unknown_item`
                                    )}
                                    overLimitLabel={t(
                                        `${i18nPrefix}.over_limit`
                                    )}
                                    disabled={disabled}
                                    onRename={(name) =>
                                        renameGroup(groupIndex, name)
                                    }
                                />
                            ))}
                        </div>

                        {paletteSections.map((section) => (
                            <div
                                key={section.key}
                                className="flex flex-col gap-2"
                            >
                                <span className="text-sm font-medium">
                                    {t(
                                        `${i18nPrefix}.${paletteSectionLabelKey[section.key]}`
                                    )}
                                </span>
                                <div
                                    className="grid gap-2"
                                    style={{
                                        gridTemplateColumns:
                                            'repeat(auto-fill, minmax(64px, 1fr))'
                                    }}
                                >
                                    {section.items.map((item) => (
                                        <SlotPaletteItem
                                            key={item.id}
                                            item={item}
                                            disabled={disabled}
                                        />
                                    ))}
                                </div>
                            </div>
                        ))}

                        <DragOverlay dropAnimation={dropAnimation}>
                            {activeDrag ? (
                                <ItemSlotsImage
                                    entry={
                                        entryById.get(activeDragEntryId) ?? null
                                    }
                                />
                            ) : null}
                        </DragOverlay>
                    </DndContext>
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="sm:mr-auto"
                        disabled={isLoading}
                        onClick={() => void reload(true)}
                    >
                        <RefreshCwIcon
                            className={cn(isLoading && 'animate-spin')}
                        />
                        {t('common.actions.refresh')}
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onOpenChange(false)}
                    >
                        {t('common.actions.cancel')}
                    </Button>
                    {locked ? (
                        <AccountBoundActionTooltip locked>
                            {saveButton}
                        </AccountBoundActionTooltip>
                    ) : (
                        saveButton
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
