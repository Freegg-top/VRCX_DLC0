import { useTranslation } from 'react-i18next';

import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { InstanceHistoryPage } from '@/features/instance-history/InstanceHistoryPage';

/**
 * 好友的活动记录（聚合 / 聚焦双态）。
 *
 * 薄壳：复用「实例历史」的按日活动图表，初始即 day 模式。
 * 聚合态不再锁页 —— 内层的 InstanceHistoryPage 按 owner scope 合并各账号数据，
 * 目标名单同样按 scope 派生（聚合 = 各账号好友合并去重）。
 */
export function FriendActivityPage() {
    return <FriendActivityPageContent />;
}

function FriendActivityPageContent() {
    const { t } = useTranslation();

    return (
        <PageScaffold id="friend-activity" className="p-0">
            <PageHeader className="px-4 pt-3 pb-1">
                <PageTitle>{t('view.charts.friend_activity.header')}</PageTitle>
                <PageDescription>
                    {t('view.charts.friend_activity.intro')}
                </PageDescription>
            </PageHeader>
            <div className="flex min-h-0 flex-1 flex-col">
                {/* 薄壳：复用「实例历史」的按日活动图表，初始即 day 模式，
                    目标好友用页内工具栏的目标选择器切换。 */}
                <InstanceHistoryPage defaultMode="day" />
            </div>
        </PageScaffold>
    );
}
