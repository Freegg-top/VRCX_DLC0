import {
    LayoutDashboardIcon,
    PlusIcon,
    SaveIcon,
    Trash2Icon,
    XIcon
} from 'lucide-react';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { EmptyState, PageScaffold } from '@/components/layout/PageScaffold';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { Button } from '@/ui/shadcn/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/ui/shadcn/card';
import { Input } from '@/ui/shadcn/input';
import { ResizablePanel, ResizablePanelGroup } from '@/ui/shadcn/resizable';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import { DashboardEditorWorkspace } from './components/DashboardEditorWorkspace';
import { DashboardResizeHandle } from './components/DashboardResizeHandle';
import { DashboardReadRow } from './components/DashboardViewParts';
import { getDashboardRowKey } from './dashboardConfig';
import { useDashboardPageController } from './useDashboardPageController';

/**
 * 仪表板页（账号绑定页面）。
 *
 * 聚合模式整页不可用（门挡住，页面主体的 hooks 全部不跑）；聚焦某个账号后
 * 显示**该账号**的好友计数与好友 widget。路由与导航项保持可见可点。
 */
export function DashboardPage() {
    return (
        <AccountBoundPageGate>
            <DashboardPageContent />
        </AccountBoundPageGate>
    );
}

function DashboardPageContent() {
    const { t } = useTranslation();
    const {
        actions,
        dashboard,
        dashboardLayout,
        dashboards,
        detail,
        editor,
        id,
        loaded,
        loadStatus
    } = useDashboardPageController();

    if (!loaded && loadStatus !== 'error') {
        return (
            <PageScaffold className="gap-6">
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <LayoutDashboardIcon className="size-5" />
                            {t('dashboard.default_name')}
                        </CardTitle>
                        <CardDescription>
                            {t(
                                'view.dashboard.loading.loading_dashboard_configuration'
                            )}
                        </CardDescription>
                    </CardHeader>
                </Card>
            </PageScaffold>
        );
    }

    if (!dashboard) {
        return (
            <PageScaffold className="gap-6">
                <Card>
                    <CardHeader className="gap-4">
                        <div className="flex flex-col gap-2">
                            <CardTitle className="flex items-center gap-2">
                                <LayoutDashboardIcon className="size-5" />
                                {t('dashboard.default_name')}
                            </CardTitle>
                            <CardDescription>
                                {dashboards.length
                                    ? t(
                                          'view.dashboard.empty.that_dashboard_no_longer_exists_in_the_stored_config'
                                      )
                                    : t(
                                          'view.dashboard.empty.no_dashboard_definitions_are_stored_yet'
                                      )}
                            </CardDescription>
                        </div>
                        {detail ? (
                            <div className="text-muted-foreground text-sm">
                                {userFacingErrorMessage(
                                    detail,
                                    t(
                                        'view.dashboard.toast.failed_to_load_dashboard_configuration'
                                    )
                                )}
                            </div>
                        ) : null}
                    </CardHeader>
                    <CardContent className="flex flex-wrap gap-2">
                        <Button
                            type="button"
                            onClick={actions.createNewDashboard}
                        >
                            <PlusIcon data-icon="inline-start" />
                            {t('dashboard.new_dashboard')}
                        </Button>
                        {dashboards.length ? (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={actions.openFirstDashboard}
                            >
                                {t(
                                    'view.dashboard.action.open_first_dashboard'
                                )}
                            </Button>
                        ) : (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={actions.goToFeed}
                            >
                                {t('view.dashboard.action.back_to_feed')}
                            </Button>
                        )}
                    </CardContent>
                </Card>
            </PageScaffold>
        );
    }

    const rowCount = dashboard.rows?.length || 0;

    return (
        <PageScaffold className="gap-2 p-2">
            {editor.isEditing ? (
                <div className="bg-card flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2">
                    <Input
                        value={editor.editName}
                        onChange={(event) =>
                            editor.setEditName(event.target.value)
                        }
                        placeholder={t('view.dashboard.label.dashboard_name')}
                        className="h-8 max-w-64 min-w-0 text-sm"
                    />
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    className="text-muted-foreground hover:text-destructive"
                                    aria-label={t('common.actions.delete')}
                                    onClick={actions.deleteCurrentDashboard}
                                >
                                    <Trash2Icon data-icon="icon" />
                                </Button>
                            }
                        />
                        <TooltipContent>
                            {t('common.actions.delete')}
                        </TooltipContent>
                    </Tooltip>
                    <div className="ml-auto flex gap-2">
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={editor.cancelEditing}
                        >
                            <XIcon data-icon="inline-start" />
                            {t('common.actions.cancel')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            onClick={editor.handleSave}
                            disabled={editor.isSaving || !editor.isDirty}
                        >
                            <SaveIcon data-icon="inline-start" />
                            {t('common.actions.save')}
                        </Button>
                    </div>
                </div>
            ) : null}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {editor.isEditing ? (
                    <DashboardEditorWorkspace
                        rows={editor.editRows}
                        onAddRow={editor.handleAddRow}
                        onDirectionChange={editor.handleDirectionChange}
                        onPanelChange={editor.handleUpdatePanel}
                        onPanelRemove={editor.handleRemovePanel}
                        onRowRemove={editor.handleRemoveRow}
                    />
                ) : rowCount ? (
                    <ResizablePanelGroup
                        id={`dashboard-${id}`}
                        orientation="vertical"
                        className="bg-card border-border min-h-0 flex-1 overflow-hidden rounded-md border-2"
                        defaultLayout={dashboardLayout.defaultLayout}
                        onLayoutChanged={dashboardLayout.onLayoutChanged}
                    >
                        {dashboard.rows.map((row, rowIndex) => {
                            const rowKey = getDashboardRowKey(row);
                            return (
                                <Fragment key={`row-${rowKey}`}>
                                    <ResizablePanel
                                        id={`dashboard-${id}-row-panel-${rowKey}`}
                                        defaultSize={`${100 / rowCount}%`}
                                        minSize="10%"
                                    >
                                        <DashboardReadRow
                                            row={row}
                                            dashboardId={id}
                                            onPanelChange={(
                                                panelIndex,
                                                nextPanel
                                            ) => {
                                                actions.updateLivePanel(
                                                    rowIndex,
                                                    panelIndex,
                                                    nextPanel
                                                );
                                            }}
                                        />
                                    </ResizablePanel>
                                    {rowIndex < rowCount - 1 ? (
                                        <DashboardResizeHandle />
                                    ) : null}
                                </Fragment>
                            );
                        })}
                    </ResizablePanelGroup>
                ) : (
                    <EmptyState
                        icon={LayoutDashboardIcon}
                        title={t('empty_state.dashboard_title')}
                        description={t('empty_state.dashboard_description')}
                        className="flex-1 rounded-md border"
                    >
                        <Button
                            type="button"
                            variant="link"
                            onClick={() => editor.setIsEditing(true)}
                        >
                            {t('dashboard.actions.start_editing')}
                        </Button>
                    </EmptyState>
                )}
            </div>
        </PageScaffold>
    );
}
