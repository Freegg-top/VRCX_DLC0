import { PencilIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    loadMobileGroupAnnouncement,
    saveMobileGroupAnnouncement
} from '../../../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../../../state/mobileGroupDetailStore';
import { BottomSheet } from '../../feed/BottomSheet';
import { formatTimestamp } from '../../friends/friendFormatters';
import {
    GROUP_PERMISSION_ANNOUNCEMENT_MANAGE,
    hasGroupPermission,
    type MobileGroupAnnouncement,
    type MobileGroupDetailView,
    type MobileGroupProfile
} from './groupDetailModel';
import {
    GroupChip,
    GroupListStateView,
    GroupPrimaryButton,
    GroupSecondaryButton,
    useGroupImageUrl
} from './GroupDetailParts';

/**
 * 公告页签：查看 + 编辑。
 *
 * 桌面口径：公告 = 群组资料里的 `announcement`，没有就是最新一条群组帖子；
 * 编辑走 `app__vrchat_group_post_edit`（`app__vrchat_group_update` 的
 * `GroupProfileUpdate` 里没有公告字段）。只有后端给了公告 id 才能编辑，
 * 编辑权限看 `group-announcement-manage` / 群主身份（桌面 `canManagePosts`）。
 */

function AnnouncementEditor({
    announcement,
    busy,
    onClose
}: {
    announcement: MobileGroupAnnouncement;
    busy: boolean;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [title, setTitle] = useState(announcement.title);
    const [text, setText] = useState(announcement.text);
    const [error, setError] = useState('');

    const handleSave = () => {
        if (!title.trim() || !text.trim()) {
            setError(t('groupdetail.announcement_required'));
            return;
        }
        setError('');
        void saveMobileGroupAnnouncement({
            postId: announcement.id,
            title,
            text,
            visibility: announcement.visibility,
            roleIds: announcement.roleIds,
            sendNotification: announcement.sendNotification,
            imageId: announcement.imageId || null
        }).then((ok) => {
            if (ok) {
                onClose();
            }
        });
    };

    return (
        <BottomSheet
            open
            title={t('groupdetail.announcement_edit')}
            closeLabel={t('groupdetail.action_close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-3 px-2 pt-1">
                <label className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-sm font-medium">
                        {t('groupdetail.announcement_title_label')}
                    </span>
                    <input
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        className="border-input bg-background text-foreground focus-visible:border-ring h-12 w-full rounded-xl border px-3.5 text-base outline-none"
                    />
                </label>
                <label className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-sm font-medium">
                        {t('groupdetail.announcement_text_label')}
                    </span>
                    <textarea
                        value={text}
                        rows={6}
                        onChange={(event) => setText(event.target.value)}
                        className="border-input bg-background text-foreground focus-visible:border-ring min-h-32 w-full rounded-xl border px-3.5 py-2.5 text-base outline-none"
                    />
                </label>
                {error ? (
                    <p className="text-destructive text-sm">{error}</p>
                ) : null}
                <div className="flex gap-2">
                    <GroupPrimaryButton disabled={busy} onClick={handleSave}>
                        {t('groupdetail.announcement_save')}
                    </GroupPrimaryButton>
                    <GroupSecondaryButton onClick={onClose}>
                        {t('common.cancel')}
                    </GroupSecondaryButton>
                </div>
            </div>
        </BottomSheet>
    );
}

export function GroupAnnouncementTab({
    group,
    view,
    groupId,
    busy
}: {
    group: MobileGroupProfile;
    view: MobileGroupDetailView;
    groupId: string;
    busy: boolean;
}) {
    const { t, i18n } = useTranslation('mobile');
    const locale = i18n.resolvedLanguage || i18n.language;
    const state = useMobileGroupDetailStore((state) => state.announcement);
    const [editing, setEditing] = useState(false);

    useEffect(() => {
        if (state.status !== 'idle') {
            return;
        }
        void loadMobileGroupAnnouncement();
    }, [state.status, groupId]);

    const announcement = state.announcement;
    const imageUrl = useGroupImageUrl(announcement?.imageUrl, 512);
    const canManage =
        view.isOwner ||
        hasGroupPermission(group, GROUP_PERMISSION_ANNOUNCEMENT_MANAGE);
    const roleNames = (announcement?.roleIds ?? [])
        .map(
            (roleId) =>
                group.roles.find((role) => role.id === roleId)?.name || roleId
        )
        .filter(Boolean);

    return (
        <div className="flex flex-col pb-4">
            <GroupListStateView
                status={state.status}
                error={state.error}
                errorKind={state.errorKind}
                failureKey="groupdetail.announcement_load_failed"
                emptyKey="groupdetail.announcement_empty"
                isEmpty={!announcement}
                onRetry={() => void loadMobileGroupAnnouncement()}
            >
                {announcement ? (
                    <article className="border-border bg-card mx-4 mt-3 flex flex-col gap-2 rounded-xl border px-4 py-3">
                        <h3 className="text-base font-medium">
                            {announcement.title ||
                                t('groupdetail.tab_announcement')}
                        </h3>
                        {imageUrl ? (
                            <img
                                src={imageUrl}
                                alt=""
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
                                className="max-h-56 w-full rounded-lg object-cover"
                            />
                        ) : null}
                        <p className="text-sm leading-relaxed break-words whitespace-pre-line">
                            {announcement.text}
                        </p>
                        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            {roleNames.length ? (
                                <span className="flex items-center gap-1">
                                    {t('groupdetail.announcement_visible_to')}:
                                    {roleNames.map((name) => (
                                        <GroupChip key={name}>{name}</GroupChip>
                                    ))}
                                </span>
                            ) : null}
                            {announcement.authorLabel ||
                            announcement.authorId ? (
                                <span>
                                    {t('groupdetail.announcement_author')}:{' '}
                                    {announcement.authorLabel ||
                                        announcement.authorId}
                                </span>
                            ) : null}
                            {announcement.editorLabel ||
                            announcement.editorId ? (
                                <span>
                                    {t('groupdetail.announcement_editor')}:{' '}
                                    {announcement.editorLabel ||
                                        announcement.editorId}
                                </span>
                            ) : null}
                            {announcement.createdAt ? (
                                <span>
                                    {t('groupdetail.announcement_created')}:{' '}
                                    {formatTimestamp(
                                        announcement.createdAt,
                                        locale
                                    )}
                                </span>
                            ) : null}
                            {announcement.updatedAt ? (
                                <span>
                                    {t('groupdetail.announcement_updated')}:{' '}
                                    {formatTimestamp(
                                        announcement.updatedAt,
                                        locale
                                    )}
                                </span>
                            ) : null}
                        </div>
                        {canManage && announcement.id ? (
                            <GroupSecondaryButton
                                disabled={busy}
                                className="self-start"
                                onClick={() => setEditing(true)}
                            >
                                <span className="flex items-center gap-2">
                                    <PencilIcon className="size-4" />
                                    {t('groupdetail.announcement_edit')}
                                </span>
                            </GroupSecondaryButton>
                        ) : null}
                        {!canManage ? (
                            <p className="text-muted-foreground text-xs leading-relaxed">
                                {t('groupdetail.announcement_readonly_hint')}
                            </p>
                        ) : null}
                    </article>
                ) : null}
            </GroupListStateView>

            {editing && announcement ? (
                <AnnouncementEditor
                    announcement={announcement}
                    busy={busy}
                    onClose={() => setEditing(false)}
                />
            ) : null}
        </div>
    );
}
