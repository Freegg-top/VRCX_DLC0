import { vrchatPasswordUrl, vrchatRegisterUrl } from './vrchatWebUrls';

/** 本项目仓库：VRCX_DLC0（VRCX-0 的改版）。 */
const REPOSITORY_URL = 'https://github.com/Freegg-top/VRCX_DLC0';

export const AVTRDB_AVATAR_SEARCH_URL =
    'https://api.avtrdb.com/v3/avatar/search/vrcx';
export const OPENROUTER_API_BASE_URL = 'https://openrouter.ai/api/v1';

const links: Record<string, string> = {
    // 我们没有启用 GitHub Wiki，使用说明放在仓库的 guides/ 目录。
    wiki: `${REPOSITORY_URL}/tree/master/guides`,
    github: REPOSITORY_URL,
    issues: `${REPOSITORY_URL}/issues`,
    releases: `${REPOSITORY_URL}/releases`,
    contributorsApi:
        'https://api.github.com/repos/Freegg-top/VRCX_DLC0/contributors?per_page=100',
    license: `${REPOSITORY_URL}/blob/master/LICENSE`,
    // 上游出处：只用于「基于 VRCX-0 改版」的署名与致谢，不作为功能入口。
    upstream: 'https://github.com/Map1en/VRCX-0',
    vrchatStatus: 'https://status.vrchat.com/',
    vrchatDocsConfigurationFile:
        'https://docs.vrchat.com/docs/configuration-file',
    vrchatDocsLaunchOptions: 'https://docs.vrchat.com/docs/launch-options',
    vrchatPassword: vrchatPasswordUrl(),
    vrchatRegister: vrchatRegisterUrl(),
    // 社区主题目录与统计接口由上游 VRCX-0 维护，功能依赖它们，保持原样可用。
    communityThemesRepository:
        'https://github.com/Map1en/VRCX-0-Community-Themes',
    communityThemesIndex:
        'https://raw.githubusercontent.com/Map1en/VRCX-0-Community-Themes/master/themes/index.json',
    communityThemesStatsApi: 'https://theme.vrcx-0.dev'
};

export { links };
