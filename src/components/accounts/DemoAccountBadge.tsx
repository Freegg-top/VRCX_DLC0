import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Badge } from '@/ui/shadcn/badge';

/**
 * 「示例账号」小标签（小号 outline/secondary 徽章，沿用现有徽章样式）。
 *
 * 只做展示：调用方按 `isDemoAccountUserId` 判定后再渲染，
 * 用于账号列表 / 账号菜单 / 账号概览里紧挨示例账号名称的位置。
 */
export function DemoAccountBadge({ className }: { className?: string }) {
    const { t } = useTranslation();
    return (
        <Badge
            variant="secondary"
            data-demo-account-badge=""
            className={cn(
                'h-4 shrink-0 rounded-md px-1 text-[10px] leading-none shadow-none',
                className
            )}
        >
            {t('accounts.demo.badge')}
        </Badge>
    );
}
