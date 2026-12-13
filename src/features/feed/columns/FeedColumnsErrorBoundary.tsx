import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { classifyRouteError } from '@/app/RouteErrorBoundary';
import { recordRouteError } from '@/services/telemetry/telemetryPageReach';
import { Button } from '@/ui/shadcn/button';

type FeedColumnsErrorBoundaryProps = {
    children: ReactNode;
    onSwitchToTable(): void;
    /**
     * 配置变化（列增删改 / 密度）时复位崩溃态：用户改完配置后直接重渲染，
     * 不需要整窗重载。
     */
    resetKey: string;
};

type FeedColumnsErrorBoundaryState = {
    hasError: boolean;
    renderedKey: string;
};

function FeedColumnsErrorFallback({
    onRetry,
    onSwitchToTable
}: {
    onRetry(): void;
    onSwitchToTable(): void;
}) {
    const { t } = useTranslation();
    return (
        <div className="text-muted-foreground flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 px-4 text-center text-sm">
            <p>{t('common.error.page_crashed')}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onSwitchToTable}
                >
                    {t('view.feed.modes.table')}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onRetry}
                >
                    {t('common.actions.refresh')}
                </Button>
            </div>
        </div>
    );
}

/**
 * 分栏模式的局部错误边界。
 *
 * 分栏视图是 `/feed` 内的一个子视图：它崩了不该让整条路由变成「只能整窗重载」
 * 的死状态。这里把崩溃限制在分栏区域，顶栏（视图切换）保持可用，并给出
 * 「切回表格」的恢复动作；`resetKey` 变化（列配置/密度变更）时自动复位。
 */
export class FeedColumnsErrorBoundary extends Component<
    FeedColumnsErrorBoundaryProps,
    FeedColumnsErrorBoundaryState
> {
    state: FeedColumnsErrorBoundaryState = {
        hasError: false,
        renderedKey: this.props.resetKey
    };

    static getDerivedStateFromError(): Partial<FeedColumnsErrorBoundaryState> {
        return { hasError: true };
    }

    static getDerivedStateFromProps(
        props: FeedColumnsErrorBoundaryProps,
        state: FeedColumnsErrorBoundaryState
    ): Partial<FeedColumnsErrorBoundaryState> | null {
        if (props.resetKey !== state.renderedKey) {
            return { hasError: false, renderedKey: props.resetKey };
        }
        return null;
    }

    componentDidCatch(error: unknown, info: ErrorInfo): void {
        // 局部边界先于路由边界接住异常：这里补记一次，否则崩溃会从遥测里消失。
        recordRouteError(classifyRouteError(error), error, info.componentStack);
    }

    private handleRetry = (): void => {
        this.setState({ hasError: false });
    };

    render(): ReactNode {
        if (this.state.hasError) {
            return (
                <FeedColumnsErrorFallback
                    onRetry={this.handleRetry}
                    onSwitchToTable={this.props.onSwitchToTable}
                />
            );
        }
        return this.props.children;
    }
}
