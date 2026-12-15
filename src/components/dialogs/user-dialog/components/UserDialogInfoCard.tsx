import { ChevronRightIcon } from 'lucide-react';
import { createContext, useContext, type ReactNode } from 'react';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import {
    Card,
    CardAction,
    CardContent,
    CardHeader,
    CardTitle
} from '@/ui/shadcn/card';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import { useUserDialogThemeColors } from '../userDialogThemeContext';

/** 空值统一显示破折号（U+2014，不是连字符）。 */
export const INFO_DASH = '\u2014';

/**
 * 「当前资料页有没有铺背景」：由 UserDialogTabbedView 提供，卡片据此决定底色浓淡。
 *
 * 默认 false（= 没有背景），脱离 provider 使用时行为与改动前一致。
 */
const UserDialogProfileBackgroundContext = createContext(false);

export function UserDialogProfileBackgroundProvider({
    active,
    children
}: {
    active: boolean;
    children: ReactNode;
}) {
    return (
        <UserDialogProfileBackgroundContext.Provider value={active}>
            {children}
        </UserDialogProfileBackgroundContext.Provider>
    );
}

export function useHasUserDialogProfileBackground() {
    return useContext(UserDialogProfileBackgroundContext);
}

/**
 * 资料页信息框（VRCX-0 版式）：标准 Card + 14px 加粗标题（不带下边框），
 * 内容区纵向排列，行与行之间用行自身的内边距分隔。
 *
 * 底色：没有资料页背景时保持 40%（用户确认过的观感）；有背景时按老版
 * `--profile-card` 的口径调到 80%，否则亮色贴图会把次级文字冲淡到看不清。
 */
export function UserDialogInfoCard({
    title,
    action,
    children,
    className,
    contentClassName
}: {
    title: ReactNode;
    action?: ReactNode;
    children?: ReactNode;
    className?: string;
    contentClassName?: string;
}) {
    const hasProfileBackground = useHasUserDialogProfileBackground();
    // 老版信息页的分区标题用玩家主题的 subtextColor（没有主题色时保持默认）。
    const themeColors = useUserDialogThemeColors();
    const titleStyle = themeColors?.subtextColor
        ? { color: themeColors.subtextColor }
        : undefined;
    return (
        <Card
            size="sm"
            className={cn(
                hasProfileBackground ? 'bg-card/80' : 'bg-card/40',
                'min-w-0 border shadow-none ring-0',
                className
            )}
        >
            <CardHeader>
                <CardTitle
                    style={titleStyle}
                    className="text-foreground min-w-0 truncate text-sm font-semibold"
                >
                    {title}
                </CardTitle>
                {action ? <CardAction>{action}</CardAction> : null}
            </CardHeader>
            <CardContent
                className={cn('flex flex-col gap-3', contentClassName)}
            >
                {children}
            </CardContent>
        </Card>
    );
}

/**
 * 信息行（VRCX-0 版式）：标签在上、值在下的上下结构；可点击时整行是 ghost 按钮，
 * 右侧带一个 hover 才显形的箭头。tooltip 包住整行。
 */
export function UserDialogInfoRow({
    label,
    value,
    children,
    mono = false,
    onClick,
    tooltip,
    tooltipSide = 'right',
    className
}: {
    label: ReactNode;
    value?: string;
    children?: ReactNode;
    mono?: boolean;
    onClick?: () => void;
    tooltip?: ReactNode;
    tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
    className?: string;
}) {
    // 老版信息页的标签文字用玩家主题的 subtextColor（没有主题色时保持默认）。
    const themeColors = useUserDialogThemeColors();
    const labelStyle = themeColors?.subtextColor
        ? { color: themeColors.subtextColor }
        : undefined;
    const body = (
        <>
            <div className="min-w-0 flex-1">
                <span
                    style={labelStyle}
                    className="text-content-tertiary block truncate text-xs leading-snug"
                >
                    {label}
                </span>
                {children || (
                    <span
                        className={cn(
                            'text-content-secondary block truncate text-sm leading-snug',
                            mono ? 'font-mono text-xs font-normal' : ''
                        )}
                    >
                        {value || INFO_DASH}
                    </span>
                )}
            </div>
            {onClick ? (
                <ChevronRightIcon
                    data-icon="inline-end"
                    className="text-muted-foreground ml-2 shrink-0 opacity-40 transition-[opacity,transform] group-hover/info-stat:translate-x-0.5 group-hover/info-stat:opacity-80 group-focus-visible/info-stat:opacity-80"
                />
            ) : null}
        </>
    );
    const row = onClick ? (
        <Button
            type="button"
            variant="ghost"
            className={cn(
                'group/info-stat -mx-2 h-auto justify-start px-2 py-1.5 text-left font-normal',
                className
            )}
            onClick={onClick}
        >
            {body}
        </Button>
    ) : (
        <div
            className={cn(
                '-mx-2 flex min-w-0 items-start px-2 py-1.5',
                className
            )}
        >
            {body}
        </div>
    );

    if (!tooltip) {
        return row;
    }

    return (
        <Tooltip>
            <TooltipTrigger render={row} />
            <TooltipContent side={tooltipSide}>{tooltip}</TooltipContent>
        </Tooltip>
    );
}
