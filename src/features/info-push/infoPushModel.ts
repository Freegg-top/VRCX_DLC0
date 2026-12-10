import { isRecord } from '@/shared/utils/record';

/**
 * 官方信息推送（InfoPush）的纯模型层。
 *
 * 口径全部照旧版 `src/views/Tools/dialogs/InfoPushDialog.vue`：分类归属、
 * 名称 / 描述 / 图片的字段优先级、状态判定、正文块、链接动作与可执行性，
 * 一条不增不减。没有任何 IO / store 依赖，便于单测。
 */

/** 横幅类分类：整图铺满渲染，不走可展开列表。 */
export const INFO_PUSH_BANNER_CATEGORIES = [
    'quick-menu-banner',
    'loading-screen-banners'
] as const;

/** 分类排序（帮助文章在前，其次横幅类）；不在表里的 tag 归到 `other`。 */
export const INFO_PUSH_CATEGORY_ORDER = [
    'help-article',
    ...INFO_PUSH_BANNER_CATEGORIES
] as const;

export const INFO_PUSH_OTHER_CATEGORY = 'other';

export type InfoPushCategoryName = string;

export type InfoPushArticleBlock = {
    type: 'image' | 'video' | 'text' | 'heading';
    value: string;
};

export type InfoPushLink = {
    command: string;
    target: string;
    name: string;
};

export type InfoPushStatus = '' | 'disabled' | 'expired' | 'scheduled';

export type InfoPushEntry = {
    id: string;
    type: string;
    tags: string[];
    data: Record<string, unknown>;
    startDate?: string;
    endDate?: string;
    createdAt?: string;
    isEnabled: boolean;
    priority: number | null;
    requireClientTags: string[];
};

export type InfoPushCategorySummary = {
    name: InfoPushCategoryName;
    count: number;
};

function text(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function optionalText(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
}

function record(value: unknown): Record<string, unknown> {
    return isRecord(value) ? value : {};
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : [];
}

/** 旧版 `localize()`：`{ fallback }` 形态取 fallback，其余按原样字符串。 */
function localize(value: unknown): string {
    if (typeof value === 'string') {
        return value;
    }
    return text(record(value).fallback);
}

/** 把 `GET infoPush` 的原始 JSON 收敛成模型行（非对象项直接丢弃）。 */
export function parseInfoPushList(json: unknown): InfoPushEntry[] {
    if (!Array.isArray(json)) {
        return [];
    }
    return json.filter(isRecord).map((row) => ({
        id: text(row.id),
        type: text(row.type),
        tags: stringList(row.tags),
        data: record(row.data),
        startDate: optionalText(row.startDate),
        endDate: optionalText(row.endDate),
        createdAt: optionalText(row.createdAt),
        isEnabled: Boolean(row.isEnabled),
        priority: typeof row.priority === 'number' ? row.priority : null,
        requireClientTags: stringList(row.requireClientTags)
    }));
}

export function getInfoPushCategory(
    entry: InfoPushEntry
): InfoPushCategoryName {
    return (
        entry.tags.find((tag) =>
            (INFO_PUSH_CATEGORY_ORDER as readonly string[]).includes(tag)
        ) ?? INFO_PUSH_OTHER_CATEGORY
    );
}

export function getInfoPushCategoryRank(name: InfoPushCategoryName): number {
    const index = (INFO_PUSH_CATEGORY_ORDER as readonly string[]).indexOf(name);
    return index === -1 ? INFO_PUSH_CATEGORY_ORDER.length : index;
}

export function getInfoPushSortDate(entry: InfoPushEntry): number {
    return Date.parse(entry.startDate ?? entry.createdAt ?? '') || 0;
}

/** 旧版 `toSorted((a, b) => getSortDate(b) - getSortDate(a))`：新的在前。 */
export function sortInfoPushEntries(
    entries: readonly InfoPushEntry[]
): InfoPushEntry[] {
    return [...entries].sort(
        (left, right) => getInfoPushSortDate(right) - getInfoPushSortDate(left)
    );
}

export function buildInfoPushCategories(
    entries: readonly InfoPushEntry[]
): InfoPushCategorySummary[] {
    const counts = new Map<InfoPushCategoryName, number>();
    for (const entry of entries) {
        const category = getInfoPushCategory(entry);
        counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return [...counts]
        .map(([name, count]) => ({ name, count }))
        .sort(
            (left, right) =>
                getInfoPushCategoryRank(left.name) -
                    getInfoPushCategoryRank(right.name) ||
                right.count - left.count ||
                left.name.localeCompare(right.name)
        );
}

export function getInfoPushCategoryLabel(
    name: InfoPushCategoryName,
    translate: (key: string) => string
): string {
    return (INFO_PUSH_CATEGORY_ORDER as readonly string[]).includes(name)
        ? translate(`dialog.info_push.categories.${name}`)
        : name;
}

export function isInfoPushBannerCategory(name: InfoPushCategoryName): boolean {
    return (INFO_PUSH_BANNER_CATEGORIES as readonly string[]).includes(name);
}

export function getInfoPushName(entry: InfoPushEntry): string {
    const data = entry.data;
    return (
        localize(data.name) ||
        text(data.title) ||
        localize(record(data.contentList).name) ||
        text(data.finalName) ||
        text(data.worldTag) ||
        text(data.version) ||
        entry.id
    );
}

export function getInfoPushDescription(entry: InfoPushEntry): string {
    const data = entry.data;
    return (
        localize(data.description) ||
        text(data.subtitle) ||
        localize(data.tooltipDescription) ||
        text(data.disclaimerText) ||
        text(data.body) ||
        text(record(data.search).searchQuery) ||
        text(data.authorName) ||
        ''
    );
}

export function getInfoPushImageUrl(entry: InfoPushEntry): string {
    const data = entry.data;
    return (
        text(data.imageUrl) ||
        text(data.thumbnailImageUrl) ||
        text(data.bannerImageUrl) ||
        text(data.iconImageUrl) ||
        ''
    );
}

export function getInfoPushStatus(
    entry: InfoPushEntry,
    now: number = Date.now()
): InfoPushStatus {
    if (!entry.isEnabled) {
        return 'disabled';
    }
    if (entry.endDate && Date.parse(entry.endDate) < now) {
        return 'expired';
    }
    if (entry.startDate && Date.parse(entry.startDate) > now) {
        return 'scheduled';
    }
    return '';
}

export function toPlainText(value: string): string {
    return value
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .trim();
}

export function getInfoPushArticleBlocks(
    entry: InfoPushEntry
): InfoPushArticleBlock[] {
    const blocks: InfoPushArticleBlock[] = [];
    const article = record(entry.data.article);
    const contents = Array.isArray(article.content) ? article.content : [];
    for (const rawContent of contents) {
        const content = record(rawContent);
        const imageUrl = text(content.imageUrl);
        const videoUrl = text(content.videoUrl);
        const rawText = text(content.text);
        if (imageUrl) {
            blocks.push({ type: 'image', value: imageUrl });
        } else if (videoUrl) {
            blocks.push({ type: 'video', value: videoUrl });
        } else if (rawText) {
            const value = toPlainText(rawText);
            if (value) {
                const isHeading = /^<size=[^>]+>\s*<b>/i.test(rawText.trim());
                blocks.push({ type: isHeading ? 'heading' : 'text', value });
            }
        }
    }
    return blocks;
}

function toInfoPushLink(source: unknown): InfoPushLink | null {
    const link = record(source);
    const command = text(link.command);
    if (!command) {
        return null;
    }
    const parameters = Array.isArray(link.parameters) ? link.parameters : [];
    return {
        command,
        target: text(parameters[0]),
        name: text(link.name)
    };
}

export function getInfoPushAction(entry: InfoPushEntry): InfoPushLink | null {
    const onPressed = record(entry.data.onPressed);
    return onPressed.command ? toInfoPushLink(onPressed) : null;
}

export function getInfoPushLinks(entry: InfoPushEntry): InfoPushLink[] {
    const article = record(entry.data.article);
    const sources = [
        ...(Array.isArray(article.moreInfoLinks) ? article.moreInfoLinks : []),
        ...(Array.isArray(article.embeddedLinkData)
            ? article.embeddedLinkData
            : [])
    ];
    const links = new Map<string, InfoPushLink>();
    for (const source of sources) {
        const link = toInfoPushLink(source);
        if (!link) {
            continue;
        }
        const key = `${link.command}:${link.target}`;
        if (!links.has(key)) {
            links.set(key, link);
        }
    }
    return [...links.values()];
}

export function getInfoPushDomains(entry: InfoPushEntry): string[] {
    const domainList = entry.data.domainList;
    if (!Array.isArray(domainList)) {
        return [];
    }
    return domainList
        .map((item) => text(record(item).domain))
        .filter((domain) => Boolean(domain));
}

export function isInfoPushLinkActionable(
    link: InfoPushLink | null,
    itemsById: ReadonlyMap<string, InfoPushEntry>
): boolean {
    if (!link) {
        return false;
    }
    if (link.command === 'OpenURL') {
        return Boolean(link.target);
    }
    return link.command === 'OpenHelpArticle' && itemsById.has(link.target);
}

export function getInfoPushLinkLabel(
    link: InfoPushLink,
    itemsById: ReadonlyMap<string, InfoPushEntry>,
    translate: (key: string) => string
): string {
    if (link.name) {
        return link.name;
    }
    if (link.command === 'OpenHelpArticle') {
        const target = itemsById.get(link.target);
        if (target) {
            return getInfoPushName(target);
        }
    }
    if (link.command === 'OpenURL') {
        return translate('dialog.info_push.open_link');
    }
    return link.command;
}
