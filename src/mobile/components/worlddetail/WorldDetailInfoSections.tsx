import type { TFunction } from 'i18next';
import { ExternalLinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { WorldProfileRecord } from '@/domain/entities/world';
import { formatDateFilterOrFallback } from '@/lib/dateTime';

import {
    mobilePlatformDisplayName,
    mobileWorldTagGroups,
    type MobileWorldTagChip
} from './worldDetailModel';
import { WorldChip, WorldFactRow, WorldSectionCard } from './WorldDetailParts';

/** 桌面 `WORLD_DATE_FALLBACKS`：空值不显示，无法解析的日期原样显示。 */
const WORLD_DATE_FALLBACKS = { empty: '', invalid: String };

function formatWorldDate(value: unknown): string {
    return formatDateFilterOrFallback(value, 'long', WORLD_DATE_FALLBACKS);
}

function chipLabel(chip: MobileWorldTagChip, t: TFunction<'mobile'>) {
    return chip.labelKey ? t(chip.labelKey) : chip.fallbackLabel;
}

function WorldTagChips({
    chips,
    t
}: {
    chips: readonly MobileWorldTagChip[];
    t: TFunction<'mobile'>;
}) {
    if (!chips.length) {
        return null;
    }
    return (
        <div className="flex flex-wrap gap-1.5">
            {chips.map((chip) => (
                <WorldChip key={chip.key}>{chipLabel(chip, t)}</WorldChip>
            ))}
        </div>
    );
}

/**
 * 世界详情的信息分组（桌面 `WorldInfoSections` 的手机版，只保留后端命令能支撑的项）。
 *
 * 保留：发布状态 / 版本 / 最后更新 / 创建时间 / 实验室与正式公开日期 / 支持的平台 /
 * 作者标签 / 内容警告 / 功能限制 / 其他属性 / YouTube 预览 / 允许的视频播放器域名。
 * 放弃（手机端这一波没有对应命令）：上次游玩 / 游玩次数 / 停留时长 / 好友到访 /
 * 持久化数据 / 缓存大小 / 文件分析大小。
 */
export function WorldDetailInfoSections({
    world,
    onOpenPreview
}: {
    world: WorldProfileRecord;
    onOpenPreview: (url: string) => void;
}) {
    const { t } = useTranslation('mobile');
    const tagGroups = mobileWorldTagGroups(world);
    const releaseStatusLabel = world.isLabs
        ? t('worlddetail.tag_labs')
        : world.releaseStatus === 'public'
          ? t('worlddetail.tag_public')
          : world.releaseStatus === 'private'
            ? t('worlddetail.tag_private')
            : '';
    const labsDate =
        world.labsPublicationDate && world.labsPublicationDate !== 'none'
            ? formatWorldDate(world.labsPublicationDate)
            : '';
    const publicationDate =
        world.publicationDate && world.publicationDate !== 'none'
            ? formatWorldDate(world.publicationDate)
            : '';
    const previewUrl = world.previewYoutubeId
        ? `https://www.youtube.com/watch?v=${world.previewYoutubeId}`
        : '';
    const platforms = Array.isArray(world.platforms) ? world.platforms : [];
    const hasTags =
        tagGroups.authorTags.length ||
        tagGroups.warnings.length ||
        tagGroups.restrictions.length ||
        tagGroups.attributes.length ||
        tagGroups.domains.length ||
        Boolean(previewUrl);

    return (
        <div className="flex flex-col gap-3 px-4 pb-3">
            <WorldSectionCard title={t('worlddetail.section_release')}>
                <WorldFactRow
                    label={t('worlddetail.info_release_status')}
                    value={releaseStatusLabel}
                />
                <WorldFactRow
                    label={t('worlddetail.info_version')}
                    value={world.version ? String(world.version) : ''}
                />
                <WorldFactRow
                    label={t('worlddetail.info_last_updated')}
                    value={formatWorldDate(world.updatedAt || world.updated_at)}
                />
                <WorldFactRow
                    label={t('worlddetail.info_created_at')}
                    value={formatWorldDate(world.createdAt || world.created_at)}
                />
                <WorldFactRow
                    label={t('worlddetail.info_labs_publication_date')}
                    value={labsDate}
                />
                <WorldFactRow
                    label={t('worlddetail.info_publication_date')}
                    value={publicationDate}
                />
            </WorldSectionCard>

            {platforms.length ? (
                <WorldSectionCard title={t('worlddetail.info_platform')}>
                    <WorldFactRow label={t('worlddetail.info_platform')}>
                        <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
                            {platforms.map((platform) => (
                                <WorldChip key={platform}>
                                    {mobilePlatformDisplayName(platform)}
                                </WorldChip>
                            ))}
                        </span>
                    </WorldFactRow>
                </WorldSectionCard>
            ) : null}

            {hasTags ? (
                <WorldSectionCard title={t('worlddetail.section_tags')}>
                    {tagGroups.authorTags.length ? (
                        <WorldFactRow label={t('worlddetail.info_author_tags')}>
                            <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
                                {tagGroups.authorTags.map((tag) => (
                                    <WorldChip key={tag}>{tag}</WorldChip>
                                ))}
                            </span>
                        </WorldFactRow>
                    ) : null}
                    {tagGroups.warnings.length ? (
                        <WorldFactRow label={t('worlddetail.info_warnings')}>
                            <WorldTagChips chips={tagGroups.warnings} t={t} />
                        </WorldFactRow>
                    ) : null}
                    {tagGroups.restrictions.length ? (
                        <WorldFactRow
                            label={t('worlddetail.info_restrictions')}
                        >
                            <WorldTagChips
                                chips={tagGroups.restrictions}
                                t={t}
                            />
                        </WorldFactRow>
                    ) : null}
                    {tagGroups.attributes.length ? (
                        <WorldFactRow label={t('worlddetail.info_attributes')}>
                            <WorldTagChips chips={tagGroups.attributes} t={t} />
                        </WorldFactRow>
                    ) : null}
                    {previewUrl ? (
                        <WorldFactRow
                            label={t('worlddetail.info_youtube_preview')}
                        >
                            <button
                                type="button"
                                onClick={() => onOpenPreview(previewUrl)}
                                className="mobile-pressable flex min-h-11 items-center gap-1.5 text-sm"
                            >
                                YouTube
                                <ExternalLinkIcon className="text-muted-foreground size-3.5" />
                            </button>
                        </WorldFactRow>
                    ) : null}
                    {tagGroups.domains.length ? (
                        <WorldFactRow
                            label={t('worlddetail.info_video_domains')}
                        >
                            <span className="flex min-w-0 flex-col items-end gap-1">
                                <span className="text-sm">
                                    {t('worlddetail.info_video_domains_count', {
                                        count: tagGroups.domains.length
                                    })}
                                </span>
                                <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
                                    {tagGroups.domains.map((domain) => (
                                        <WorldChip key={domain}>
                                            {domain}
                                        </WorldChip>
                                    ))}
                                </span>
                            </span>
                        </WorldFactRow>
                    ) : null}
                </WorldSectionCard>
            ) : null}
        </div>
    );
}
