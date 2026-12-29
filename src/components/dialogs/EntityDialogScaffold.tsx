import {
    ChevronRightIcon,
    CopyIcon,
    MoreHorizontalIcon,
    ExternalLinkIcon
} from 'lucide-react';
import {
    type ComponentProps,
    type ComponentType,
    type CSSProperties,
    createContext,
    type ReactNode,
    use,
    useEffect,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';
import { collapseAllNested, JsonView } from 'react-json-view-lite';

import { BioLinkFavicon } from '@/components/media/BioLinkFavicon';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { cn } from '@/lib/utils';
import { copyTextToClipboard } from '@/services/clipboardService';
import { toast } from '@/services/toastService';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';
import { Card, CardContent, CardHeader } from '@/ui/shadcn/card';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Spinner } from '@/ui/shadcn/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { Textarea } from '@/ui/shadcn/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

type ClassNameAndChildren = {
    className?: string;
    children?: ReactNode;
};

function EntityDialogScaffold({
    className,
    style,
    children
}: ClassNameAndChildren & { style?: CSSProperties }) {
    return (
        <div
            className={cn(
                'flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4',
                className
            )}
            style={style}
        >
            {children}
        </div>
    );
}

function EntityDialogTwoColumnLayout({
    rail,
    children,
    railWidth = '20rem',
    railMaxHeight = '42vh',
    className,
    railClassName,
    contentClassName
}: ClassNameAndChildren & {
    rail: ReactNode;
    railWidth?: string;
    railMaxHeight?: string;
    railClassName?: string;
    contentClassName?: string;
}) {
    const layoutStyle: CSSProperties & {
        '--entity-dialog-rail-width': string;
        '--entity-dialog-rail-max-height': string;
    } = {
        '--entity-dialog-rail-width': railWidth,
        '--entity-dialog-rail-max-height': railMaxHeight
    };
    return (
        <div
            className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-hidden min-[880px]:grid min-[880px]:grid-cols-[var(--entity-dialog-rail-width)_minmax(0,1fr)]',
                className
            )}
            style={layoutStyle}
        >
            <div
                className={cn(
                    'max-h-[var(--entity-dialog-rail-max-height)] min-h-0 min-w-0 shrink-0 overflow-auto p-px min-[880px]:max-h-none min-[880px]:shrink min-[880px]:overflow-y-auto',
                    railClassName
                )}
            >
                {rail}
            </div>
            <div
                className={cn(
                    'flex min-h-0 min-w-0 flex-1 flex-col',
                    contentClassName
                )}
            >
                {children}
            </div>
        </div>
    );
}

function EntityOverviewCard({
    media,
    children,
    className,
    headerClassName,
    contentClassName,
    style,
    onPointerEnter,
    onPointerLeave
}: ClassNameAndChildren &
    Pick<ComponentProps<'div'>, 'onPointerEnter' | 'onPointerLeave'> & {
        media?: ReactNode;
        headerClassName?: string;
        contentClassName?: string;
        style?: CSSProperties;
    }) {
    return (
        <Card
            size="sm"
            style={style}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            className={cn(
                'ring-stroke-subtle min-w-0 overflow-visible border-0 shadow-none',
                className
            )}
        >
            <CardHeader className={cn('gap-3', headerClassName)}>
                {media}
            </CardHeader>
            <CardContent
                className={cn('flex flex-col gap-3', contentClassName)}
            >
                {children}
            </CardContent>
        </Card>
    );
}

export type EntityDialogTab = {
    value: string;
    label: ReactNode;
};

const EMPTY_KEPT_TABS: ReadonlySet<string> = new Set();
const EntityDialogKeptTabsContext = createContext(EMPTY_KEPT_TABS);

function EntityDialogTabs({
    value,
    onValueChange,
    tabs,
    actions,
    keptTabs = EMPTY_KEPT_TABS,
    barClassName,
    activeColor,
    children
}: {
    value: string;
    onValueChange: (value: string) => void;
    tabs: EntityDialogTab[];
    actions?: ReactNode;
    keptTabs?: ReadonlySet<string>;
    /**
     * 整条标签栏的额外类名：带 actions 时加在外层行（页签 + actions 同一段），
     * 不带 actions 时加在 `TabsList` 本身。不传时与改动前完全一致。
     */
    barClassName?: string;
    /**
     * 页签主题色（老版 `TabsUnderline` 的 `activeColor`）：**只有激活的页签**文字
     * 用这个色（老版 `:style="innerValue === it.value ? triggerStyle : undefined"`），
     * 活动指示条的底色也用它；未选中的页签保持默认。不传时与改动前完全一致。
     */
    activeColor?: string;
    children?: ReactNode;
}) {
    const tabList = (
        <TabsList
            variant="underline"
            className={cn(
                'no-scrollbar relative flex h-11 min-h-11 w-full justify-start overflow-x-auto overflow-y-hidden rounded-none bg-transparent p-0',
                actions ? 'min-w-0 flex-1' : cn('border-b', barClassName)
            )}
            indicatorStyle={
                activeColor ? { backgroundColor: activeColor } : undefined
            }
        >
            {tabs.map((tab) => (
                <TabsTrigger
                    key={tab.value}
                    value={tab.value}
                    style={
                        activeColor && tab.value === value
                            ? { color: activeColor }
                            : undefined
                    }
                    className="text-muted-foreground hover:text-foreground h-11 flex-none rounded-none border-0 bg-transparent px-2.5 shadow-none after:hidden data-active:bg-transparent data-active:shadow-none"
                >
                    {tab.label}
                </TabsTrigger>
            ))}
        </TabsList>
    );
    return (
        <Tabs
            value={value}
            onValueChange={onValueChange}
            className="flex min-h-0 flex-1 flex-col gap-0"
        >
            {actions ? (
                <div
                    className={cn(
                        'flex min-w-0 items-center gap-2 border-b',
                        barClassName
                    )}
                >
                    {tabList}
                    <div className="flex shrink-0 items-center gap-1">
                        {actions}
                    </div>
                </div>
            ) : (
                tabList
            )}
            <EntityDialogKeptTabsContext value={keptTabs}>
                {children}
            </EntityDialogKeptTabsContext>
        </Tabs>
    );
}

function EntityDialogTabContent({
    value,
    className,
    children,
    forceMount = false,
    frame = false
}: ClassNameAndChildren & {
    value: string;
    forceMount?: boolean;
    /**
     * `true` 时页签面板只当外框（不滚动、不加左右 / 底部内边距，只留 8px 顶距），
     * 由内容自己铺一张撑满的卡片并在卡片内部滚动；`false` 保持原样（面板自己滚动）。
     */
    frame?: boolean;
}) {
    const keptTabs = use(EntityDialogKeptTabsContext);
    return (
        <TabsContent
            value={value}
            keepMounted={forceMount || keptTabs.has(value) || undefined}
            className={cn(
                frame
                    ? 'm-0 flex min-h-0 flex-1 flex-col overflow-hidden pt-2 data-hidden:hidden'
                    : 'm-0 min-h-0 flex-1 overflow-auto px-1 pt-4 pb-1 data-hidden:hidden',
                className
            )}
        >
            {children}
        </TabsContent>
    );
}

function EntityMemoTextarea({
    label = '',
    value = '',
    placeholder = '',
    onSave
}: {
    label?: ReactNode;
    value?: string;
    placeholder?: string;
    onSave?: (value: string) => void | Promise<void>;
}) {
    const { t } = useTranslation();
    const normalizedValue = typeof value === 'string' ? value : '';
    const [draft, setDraft] = useState(normalizedValue);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        setDraft(normalizedValue);
    }, [normalizedValue]);

    async function saveDraft() {
        if (!onSave || saving || draft === normalizedValue) {
            return;
        }
        setSaving(true);
        try {
            await onSave(draft);
        } catch (error) {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    error,
                    t('common.error.failed_to_save_memo')
                )
            });
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="col-span-full flex w-full min-w-0 flex-col gap-0.5 py-1.5 text-sm">
            <span className="text-muted-foreground block truncate text-xs leading-snug">
                {label}
            </span>
            <Textarea
                value={draft}
                rows={1}
                placeholder={placeholder}
                disabled={saving}
                className="-mx-2 min-h-0 w-[calc(100%+1rem)] resize-none border-transparent bg-transparent px-2 py-1 text-sm shadow-none hover:bg-(--state-hover-surface) focus-visible:bg-transparent md:text-sm dark:bg-transparent"
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => {
                    saveDraft();
                }}
            />
        </div>
    );
}

function EntityActionDropdown({
    children,
    busy = false,
    dangerous = false,
    indicator = false,
    triggerStyle
}: {
    children?: ReactNode;
    busy?: boolean;
    dangerous?: boolean;
    indicator?: boolean;
    /** 触发按钮的内联样式（资料页用它套玩家的主题图标色）。 */
    triggerStyle?: CSSProperties;
}) {
    const { t } = useTranslation();
    return (
        <DropdownMenu>
            <HintTooltip label={t('common.actions.more_actions')}>
                <DropdownMenuTrigger
                    render={
                        <Button
                            type="button"
                            size="icon-lg"
                            variant={dangerous ? 'destructive' : 'outline'}
                            className="relative"
                            style={triggerStyle}
                        >
                            {busy ? (
                                <Spinner data-icon="inline-start" />
                            ) : (
                                <MoreHorizontalIcon data-icon="inline-start" />
                            )}
                            {indicator ? (
                                <span className="bg-primary absolute top-1.5 right-1.5 size-2 rounded-full" />
                            ) : null}
                        </Button>
                    }
                />
            </HintTooltip>
            <DropdownMenuContent
                align="end"
                className="**:data-[variant=destructive]:text-destructive! **:data-[variant=destructive]:**:text-destructive! min-w-56"
            >
                <DropdownMenuGroup>{children}</DropdownMenuGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function EntityActionItem({
    children,
    icon: Icon,
    destructive = false,
    disabled = false,
    shortcut = null,
    title,
    onClick
}: {
    children?: ReactNode;
    icon?: ComponentType;
    destructive?: boolean;
    disabled?: boolean;
    shortcut?: ReactNode;
    /** 禁用原因提示（菜单项禁用时不接收指针事件，主要给读屏 / 提示行兜底）。 */
    title?: string;
    onClick?: ComponentProps<typeof DropdownMenuItem>['onClick'];
}) {
    return (
        <DropdownMenuItem
            title={title}
            disabled={disabled}
            variant={destructive ? 'destructive' : 'default'}
            onClick={(event) => {
                if (disabled) {
                    event.preventDefault();
                    return;
                }
                onClick?.(event);
            }}
        >
            {Icon ? <Icon /> : null}
            <span className="min-w-0 flex-1">{children}</span>
            {shortcut ? <span className="ml-auto">{shortcut}</span> : null}
        </DropdownMenuItem>
    );
}

function EntityActionSeparator() {
    return <DropdownMenuSeparator />;
}

function EntityActionSub({
    children,
    icon: Icon,
    label,
    disabled = false
}: {
    children?: ReactNode;
    icon?: ComponentType;
    label: ReactNode;
    disabled?: boolean;
}) {
    return (
        <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={disabled}>
                {Icon ? <Icon /> : null}
                <span className="min-w-0 flex-1">{label}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent
                side="right"
                align="start"
                className="min-w-56"
            >
                <DropdownMenuGroup>{children}</DropdownMenuGroup>
            </DropdownMenuSubContent>
        </DropdownMenuSub>
    );
}

type EntityRawJsonProps = {
    value: Record<string, unknown>;
    /**
     * `true` 时 JSON 框撑满外层给的高度并自己滚动（复制按钮留在顶部不跟着滚）；
     * 不传时保持原样（55vh 封顶）。
     */
    fill?: boolean;
};

const entityJsonViewStyles = {
    container: 'entity-json-view',
    childFieldsContainer: 'entity-json-view-fields',
    basicChildStyle: 'entity-json-view-row',
    collapseIcon: 'entity-json-view-collapse',
    expandIcon: 'entity-json-view-expand',
    collapsedContent: 'entity-json-view-collapsed',
    label: 'entity-json-view-label',
    clickableLabel: 'entity-json-view-clickable-label',
    nullValue: 'entity-json-view-null',
    undefinedValue: 'entity-json-view-null',
    numberValue: 'entity-json-view-number',
    stringValue: 'entity-json-view-string',
    booleanValue: 'entity-json-view-boolean',
    otherValue: 'entity-json-view-value',
    punctuation: 'entity-json-view-punctuation',
    quotesForFieldNames: true,
    stringifyStringValues: true
};

function EntityRawJson({ value, fill = false }: EntityRawJsonProps) {
    const { t } = useTranslation();
    const rawValue = Object.fromEntries(
        Object.entries(value).filter(([key]) => !key.startsWith('$'))
    );

    return (
        <div
            className={cn(
                'flex min-h-0 min-w-0 flex-col gap-2',
                fill && 'flex-1'
            )}
        >
            <div className="flex shrink-0 justify-end">
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                        await copyTextToClipboard(
                            JSON.stringify(rawValue, null, 2)
                        );
                    }}
                >
                    <CopyIcon data-icon="inline-start" />
                    {t('common.actions.copy')}
                </Button>
            </div>
            <div
                className={cn(
                    'bg-muted/20 overflow-auto rounded-md border p-3 text-xs',
                    // fill：撑满外层给的剩余高度。`contain-[size]` 让 JSON 全文不再参与
                    // 外层的固有高度计算（否则切到 JSON 页签会把整个对话框顶高），
                    // `min-h-[12rem]` 兜底：外层高度不定时至少保留一块可滚动的区域。
                    fill
                        ? 'min-h-[12rem] flex-1 contain-[size]'
                        : 'max-h-[55vh]'
                )}
            >
                <JsonView
                    data={rawValue}
                    style={entityJsonViewStyles}
                    shouldExpandNode={collapseAllNested}
                    clickToExpandNode
                />
            </div>
        </div>
    );
}

function EntityBlank({ children = '—' }: { children?: ReactNode }) {
    return <div className="text-muted-foreground text-sm">{children}</div>;
}

function EntityFactList({ children, className }: ClassNameAndChildren) {
    return (
        <div
            className={cn(
                'text-content-secondary flex min-w-0 flex-col text-xs',
                className
            )}
        >
            {children}
        </div>
    );
}

function EntityFactRow({
    label,
    value,
    children
}: {
    label: ReactNode;
    value?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <div className="flex min-h-6 min-w-0 items-center justify-between gap-2">
            <span className="text-content-secondary min-w-0 truncate">
                {label}
            </span>
            {children || (
                <span className="text-content-secondary min-w-0 truncate text-right">
                    {value || '—'}
                </span>
            )}
        </div>
    );
}

function EntityFactValue({
    display,
    title,
    mono = true,
    children
}: {
    display: ReactNode;
    title?: string;
    mono?: boolean;
    children?: ReactNode;
}) {
    return (
        <span className="-mr-1 flex min-w-0 items-center justify-end gap-1">
            <span
                className={cn(
                    'text-content-secondary min-w-0 truncate',
                    mono && 'font-mono text-[11px]'
                )}
                title={title}
            >
                {display}
            </span>
            {children}
        </span>
    );
}

function EntityFactAction({
    label,
    icon: Icon,
    onClick
}: {
    label: string;
    icon: ComponentType;
    onClick?: () => void;
}) {
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <Button
                        type="button"
                        aria-label={label}
                        size="icon-xs"
                        variant="ghost"
                        onClick={onClick}
                    >
                        <Icon />
                    </Button>
                }
            />
            <TooltipContent>{label}</TooltipContent>
        </Tooltip>
    );
}

function linkHost(link: string) {
    try {
        return new URL(link).host.replace(/^www\./, '');
    } catch {
        return link;
    }
}

function linkPath(link: string) {
    try {
        const url = new URL(link);
        const path = `${url.pathname}${url.search}`.replace(/^\/$/, '');
        return path.length > 18 ? `${path.slice(0, 14)}\u2026` : path;
    } catch {
        return '';
    }
}

function EntityLinkFactRow({
    link,
    onOpen,
    onCopy
}: {
    link: string;
    onOpen: (link: string) => void;
    onCopy: (link: string) => void;
}) {
    const { t } = useTranslation();
    return (
        <EntityFactRow
            label={
                <span className="flex min-w-0 items-center gap-1.5">
                    <BioLinkFavicon
                        link={link}
                        className="size-3.5"
                        fallback={<ExternalLinkIcon className="size-3.5" />}
                    />
                    <span className="truncate">{linkHost(link)}</span>
                </span>
            }
        >
            <EntityFactValue display={linkPath(link)} title={link}>
                <EntityFactAction
                    label={t('common.actions.open_link')}
                    icon={ExternalLinkIcon}
                    onClick={() => onOpen(link)}
                />
                <EntityFactAction
                    label={t('common.actions.copy')}
                    icon={CopyIcon}
                    onClick={() => onCopy(link)}
                />
            </EntityFactValue>
        </EntityFactRow>
    );
}

function EntityInfoSections({ children, className }: ClassNameAndChildren) {
    return (
        <div className={cn('flex min-w-0 flex-col gap-6', className)}>
            {children}
        </div>
    );
}

function EntityInfoSection({
    title,
    children,
    className
}: ClassNameAndChildren & { title: ReactNode }) {
    return (
        <section className={cn('flex min-w-0 flex-col gap-2.5', className)}>
            <h3 className="text-foreground px-2 text-sm font-semibold">
                {title}
            </h3>
            <EntityInfoGrid>{children}</EntityInfoGrid>
        </section>
    );
}

function EntityInfoGrid({ children, className }: ClassNameAndChildren) {
    return (
        <div
            className={cn(
                'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] items-start gap-x-6 gap-y-1 px-2',
                className
            )}
        >
            {children}
        </div>
    );
}

function EntityInfoBlock({
    label,
    value,
    hint,
    mono = false,
    full = false,
    wide = false,
    onClick,
    children
}: {
    label: ReactNode;
    value?: ReactNode;
    hint?: ReactNode;
    mono?: boolean;
    full?: boolean;
    wide?: boolean;
    onClick?: () => void;
    children?: ReactNode;
}) {
    const Component = onClick ? 'button' : 'div';
    return (
        <Component
            type={onClick ? 'button' : undefined}
            onClick={onClick}
            className={cn(
                'group/info-item -mx-2 flex min-w-0 items-start rounded-lg px-2 py-1.5 text-left text-sm transition-colors outline-none [&>svg:not([class*=size-])]:size-3.5',
                full ? 'col-span-full' : wide ? 'col-span-2' : '',
                onClick
                    ? 'focus-visible:border-ring focus-visible:ring-ring/50 cursor-pointer hover:bg-(--state-hover-surface) focus-visible:ring-3 active:bg-(--state-pressed-surface)'
                    : 'cursor-default'
            )}
        >
            <div className="min-w-0 flex-1 overflow-hidden">
                <span className="text-content-tertiary block truncate text-xs leading-snug">
                    {label}
                </span>
                {children || (
                    <span className="flex min-w-0 items-baseline gap-1.5">
                        <span
                            className={cn(
                                'text-content-secondary text-sm leading-snug',
                                hint ? 'shrink-0' : 'min-w-0 truncate',
                                mono ? 'font-mono text-xs font-normal' : ''
                            )}
                        >
                            {value || '—'}
                        </span>
                        {hint ? (
                            <span className="text-content-tertiary min-w-0 truncate text-xs">
                                {hint}
                            </span>
                        ) : null}
                    </span>
                )}
            </div>
            {onClick ? (
                <ChevronRightIcon
                    data-icon="inline-end"
                    className="text-muted-foreground mt-0.5 ml-2 shrink-0 opacity-40 transition-[opacity,transform] group-hover/info-item:translate-x-0.5 group-hover/info-item:opacity-80 group-focus-visible/info-item:opacity-80"
                />
            ) : null}
        </Component>
    );
}

export {
    EntityActionDropdown,
    EntityActionItem,
    EntityActionSeparator,
    EntityActionSub,
    EntityBlank,
    EntityDialogScaffold,
    EntityDialogTabContent,
    EntityDialogTabs,
    EntityDialogTwoColumnLayout,
    EntityFactAction,
    EntityFactList,
    EntityFactRow,
    EntityLinkFactRow,
    EntityFactValue,
    EntityInfoBlock,
    EntityInfoGrid,
    EntityInfoSection,
    EntityInfoSections,
    EntityMemoTextarea,
    EntityOverviewCard,
    EntityRawJson
};
