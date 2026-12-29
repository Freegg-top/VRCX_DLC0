import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Alert, AlertDescription } from '@/ui/shadcn/alert';
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyTitle
} from '@/ui/shadcn/empty';
import { Spinner } from '@/ui/shadcn/spinner';

export function GroupListState({
    title = 'No rows',
    description,
    loading = false,
    error = '',
    className = ''
}: {
    title?: string;
    description?: string;
    loading?: boolean;
    error?: string;
    className?: string;
}) {
    const { t } = useTranslation();
    // 未传 description 时用现成的中文空态文案（传空串则保持不显示）。
    const resolvedDescription = description ?? t('common.no_matching_entries');

    if (loading) {
        return (
            <div
                className={cn(
                    'text-muted-foreground flex min-h-32 items-center justify-center gap-2 text-sm',
                    className
                )}
            >
                <Spinner className="size-4" />
                <span>{t('dialog.group.loading.loading')}</span>
            </div>
        );
    }

    if (error) {
        return (
            <Alert variant="destructive" className={className}>
                <AlertDescription>{error}</AlertDescription>
            </Alert>
        );
    }

    return (
        <Empty className={cn('min-h-32 border', className)}>
            <EmptyHeader>
                <EmptyTitle>{title}</EmptyTitle>
                {resolvedDescription ? (
                    <EmptyDescription>{resolvedDescription}</EmptyDescription>
                ) : null}
            </EmptyHeader>
        </Empty>
    );
}
