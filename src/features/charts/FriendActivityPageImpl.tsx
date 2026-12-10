import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { InstanceHistoryPage } from '@/features/instance-history/InstanceHistoryPage';

/**
 * 好友的活动记录（账号绑定页面）。
 *
 * 薄壳：复用「实例历史」的按日活动图表，初始即 day 模式。
 * 门包在薄壳最外层 —— 聚合态整页不可用，标题与说明文案也不显示，
 * 只留锁定态 + 账号快捷选择；聚焦后显示该账号的好友活动记录。
 */
export function FriendActivityPage() {
    return (
        <AccountBoundPageGate>
            <FriendActivityPageContent />
        </AccountBoundPageGate>
    );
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
