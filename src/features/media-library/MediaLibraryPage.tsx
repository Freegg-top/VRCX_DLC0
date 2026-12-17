// 「下载管理」页：解析历史、下载进度与本机链接服务。
// 下载与本机链接都只读写本机，不需要登录 VRChat 账号，所以没有账号门控。

import { useTranslation } from 'react-i18next';

import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';

import { MediaLibraryView } from './MediaLibraryView';

export function MediaLibraryPage() {
    const { t } = useTranslation();

    return (
        <PageScaffold className="gap-4 overflow-y-auto">
            <div className="min-w-0">
                <PageHeader>
                    <PageTitle>{t('view.media_library.title')}</PageTitle>
                    <PageDescription>
                        {t('view.media_library.description')}
                    </PageDescription>
                </PageHeader>
            </div>

            <MediaLibraryView />
        </PageScaffold>
    );
}

export default MediaLibraryPage;
