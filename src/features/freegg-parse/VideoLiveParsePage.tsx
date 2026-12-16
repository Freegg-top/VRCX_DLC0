// 「视频/直播解析」页：freegg 网站同款功能的原生界面。
// 解析接口是匿名的，不依赖 VRChat 账号，所以没有账号门控。

import { useTranslation } from 'react-i18next';

import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';

import { VideoLiveParseView } from './videoLiveParse/VideoLiveParseView';

export function VideoLiveParsePage() {
    const { t } = useTranslation();

    return (
        <PageScaffold className="gap-4 overflow-y-auto">
            <div className="min-w-0">
                <PageHeader>
                    <PageTitle>{t('view.freegg_parse.video_title')}</PageTitle>
                    <PageDescription>
                        {t('view.freegg_parse.video_description')}
                    </PageDescription>
                </PageHeader>
            </div>

            <VideoLiveParseView />
        </PageScaffold>
    );
}

export default VideoLiveParsePage;
