import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { JobsTab } from '@/features/media-tools/JobsTab';
import { useMediaJobs } from '@/features/media-tools/useMediaJobs';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/ui/shadcn/tabs';

import { DownloadsTab } from './DownloadsTab';
import { HistoryTab } from './HistoryTab';
import {
    isMediaLibraryTab,
    MEDIA_LIBRARY_TABS,
    TAB_LABEL_KEYS,
    type MediaLibraryTab
} from './mediaLibraryModel';
import { SettingsTab } from './SettingsTab';
import { useMediaDownloadJobs } from './useMediaDownloadJobs';

/** 「处理任务」页签的取值不在页签模型里：它属于媒体处理模块，页签列表只在这里拼。 */
const JOBS_TAB = 'jobs';

type MediaLibraryTabValue = MediaLibraryTab | typeof JOBS_TAB;

const TAB_VALUES: readonly MediaLibraryTabValue[] = [
    ...MEDIA_LIBRARY_TABS,
    JOBS_TAB
];

function isTabValue(value: unknown): value is MediaLibraryTabValue {
    return value === JOBS_TAB || isMediaLibraryTab(value);
}

function tabLabelKey(tab: MediaLibraryTabValue): string {
    return tab === JOBS_TAB ? 'view.media_tools.tab_jobs' : TAB_LABEL_KEYS[tab];
}

/** 其它页面用 `#/media-library?tab=jobs` 直接跳到处理任务。 */
function readTabFromHash(): MediaLibraryTabValue | null {
    if (typeof window === 'undefined') {
        return null;
    }
    const query = window.location.hash.split('?')[1] ?? '';
    const tab = new URLSearchParams(query).get('tab');
    return isTabValue(tab) ? tab : null;
}

export function MediaLibraryView() {
    const { t } = useTranslation();
    const [tab, setTab] = useState<MediaLibraryTabValue>(
        () => readTabFromHash() ?? 'history'
    );
    // 进度订阅放在页面级：切页签不会断掉下载与处理事件的接收。
    const downloads = useMediaDownloadJobs();
    const mediaJobs = useMediaJobs();

    useEffect(() => {
        // 已经在这个页面上时点「查看任务」只会改 hash，页签得跟着换。
        const onHashChange = () => {
            const next = readTabFromHash();
            if (next) {
                setTab(next);
            }
        };
        window.addEventListener('hashchange', onHashChange);
        return () => {
            window.removeEventListener('hashchange', onHashChange);
        };
    }, []);

    return (
        <Tabs
            className="min-w-0"
            value={tab}
            onValueChange={(value) => {
                if (isTabValue(value)) {
                    setTab(value);
                }
            }}
        >
            <TabsList className="max-w-full overflow-x-auto">
                {TAB_VALUES.map((item) => (
                    <TabsTab
                        key={item}
                        value={item}
                        data-testid={`media-library-tab-${item}`}
                    >
                        {t(tabLabelKey(item))}
                    </TabsTab>
                ))}
            </TabsList>

            <TabsPanel value="history" className="min-w-0">
                <HistoryTab />
            </TabsPanel>
            <TabsPanel value="downloads" className="min-w-0">
                <DownloadsTab downloads={downloads} />
            </TabsPanel>
            <TabsPanel value={JOBS_TAB} className="min-w-0">
                <JobsTab mediaJobs={mediaJobs} />
            </TabsPanel>
            <TabsPanel value="settings" className="min-w-0">
                <SettingsTab />
            </TabsPanel>
        </Tabs>
    );
}
