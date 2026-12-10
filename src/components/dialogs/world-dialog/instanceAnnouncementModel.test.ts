import { describe, expect, it } from 'vitest';

import {
    announcementImageFromFileRow,
    announcementImagesFromFileRows,
    buildInstanceAnnouncementParams,
    canCreateInstanceAnnouncement,
    canSubmitInstanceAnnouncement,
    sameAnnouncementInstance
} from './instanceAnnouncementModel';

const image = {
    fileId: 'file_1',
    fileVersion: 3,
    imageUrl: 'https://api.vrchat.cloud/api/1/file/file_1/3/file',
    label: 'file_1'
};

describe('buildInstanceAnnouncementParams', () => {
    it('omits the title so the backend default applies', () => {
        expect(
            buildInstanceAnnouncementParams({ message: '  hello  ' })
        ).toEqual({ message: 'hello' });
        expect(
            buildInstanceAnnouncementParams({ title: '   ', message: 'hi' })
        ).toEqual({ message: 'hi' });
    });

    it('sends the title when the user typed one', () => {
        expect(
            buildInstanceAnnouncementParams({
                title: '  Party time ',
                message: 'hi'
            })
        ).toEqual({ title: 'Party time', message: 'hi' });
    });

    it('sends the selected image with its version', () => {
        expect(
            buildInstanceAnnouncementParams({ message: 'hi', image })
        ).toEqual({
            message: 'hi',
            imageId: 'file_1',
            imageVersion: 3
        });
    });

    it('omits an unusable image version', () => {
        expect(
            buildInstanceAnnouncementParams({
                message: 'hi',
                image: { ...image, fileVersion: undefined }
            })
        ).toEqual({ message: 'hi', imageId: 'file_1' });
        expect(
            buildInstanceAnnouncementParams({
                message: 'hi',
                image: { ...image, fileVersion: Number.NaN }
            })
        ).toEqual({ message: 'hi', imageId: 'file_1' });
    });
});

describe('canSubmitInstanceAnnouncement', () => {
    it('requires a non-empty message', () => {
        expect(canSubmitInstanceAnnouncement({ message: '' })).toBe(false);
        expect(canSubmitInstanceAnnouncement({ message: '   ' })).toBe(false);
        expect(canSubmitInstanceAnnouncement({ message: ' hi ' })).toBe(true);
    });

    it('is blocked while busy or locked', () => {
        expect(
            canSubmitInstanceAnnouncement({ message: 'hi', busy: true })
        ).toBe(false);
        expect(
            canSubmitInstanceAnnouncement({ message: 'hi', locked: true })
        ).toBe(false);
    });
});

describe('announcement gallery images', () => {
    it('reads the latest version of a file row', () => {
        expect(
            announcementImageFromFileRow({
                id: 'file_1',
                name: 'Poster',
                versions: [
                    { version: 1, file: { url: 'https://x/1' } },
                    { version: 3, file: { url: 'https://x/3' } }
                ]
            })
        ).toEqual({
            fileId: 'file_1',
            fileVersion: 3,
            imageUrl: 'https://x/3',
            label: 'Poster'
        });
    });

    it('skips rows without an id or a usable file url', () => {
        expect(announcementImageFromFileRow({ versions: [] })).toBeNull();
        expect(
            announcementImageFromFileRow({ id: 'file_1', versions: [{}] })
        ).toBeNull();
        expect(announcementImageFromFileRow(null)).toBeNull();
    });

    it('de-duplicates file ids and tolerates junk lists', () => {
        expect(
            announcementImagesFromFileRows([
                {
                    id: 'file_1',
                    versions: [{ version: 1, file: { url: 'a' } }]
                },
                {
                    id: 'file_1',
                    versions: [{ version: 2, file: { url: 'b' } }]
                },
                {
                    id: 'file_2',
                    versions: [{ version: 1, file: { url: 'c' } }]
                },
                'junk'
            ]).map((row) => row.fileId)
        ).toEqual(['file_1', 'file_2']);
        expect(announcementImagesFromFileRows(null)).toEqual([]);
    });
});

describe('sameAnnouncementInstance', () => {
    it('matches the same world and instance even with different tags', () => {
        expect(
            sameAnnouncementInstance(
                'wrld_a:12345~region(us)',
                'wrld_a:12345~region(eu)~group(grp_x)'
            )
        ).toBe(true);
        expect(sameAnnouncementInstance('wrld_a:12345', 'wrld_a:99999')).toBe(
            false
        );
        expect(sameAnnouncementInstance('', 'wrld_a:12345')).toBe(false);
    });
});

describe('canCreateInstanceAnnouncement', () => {
    const location = 'wrld_a:12345~region(us)~group(grp_a)';
    const groupInstance = {
        ownerId: 'grp_a',
        group: {
            myMember: { permissions: ['group-instance-announcement-create'] }
        }
    };

    it('allows the room the user is currently in', () => {
        expect(
            canCreateInstanceAnnouncement({
                location,
                currentLocation: location,
                instance: groupInstance
            })
        ).toBe(true);
    });

    it('resolves the permission through roles', () => {
        expect(
            canCreateInstanceAnnouncement({
                location,
                currentLocation: location,
                instance: {
                    ownerId: 'grp_a',
                    owner: {
                        myMember: { roleIds: ['grol_1'] },
                        roles: [
                            {
                                id: 'grol_1',
                                permissions: [
                                    'group-instance-announcement-create'
                                ]
                            }
                        ]
                    }
                }
            })
        ).toBe(true);
    });

    it('hides the entry outside the current room', () => {
        expect(
            canCreateInstanceAnnouncement({
                location,
                currentLocation: 'wrld_a:99999',
                instance: groupInstance
            })
        ).toBe(false);
        expect(
            canCreateInstanceAnnouncement({
                location,
                currentLocation: '',
                instance: groupInstance
            })
        ).toBe(false);
    });

    it('hides the entry without the group permission', () => {
        expect(
            canCreateInstanceAnnouncement({
                location,
                currentLocation: location,
                instance: {
                    ownerId: 'grp_a',
                    group: {
                        myMember: { permissions: ['group-instance-manage'] }
                    }
                }
            })
        ).toBe(false);
        expect(
            canCreateInstanceAnnouncement({
                location,
                currentLocation: location,
                instance: { ownerId: 'grp_a' }
            })
        ).toBe(false);
    });

    it('hides the entry for non-group instances', () => {
        expect(
            canCreateInstanceAnnouncement({
                location: 'wrld_a:12345~region(us)',
                currentLocation: 'wrld_a:12345~region(us)',
                instance: {
                    ownerId: 'usr_self',
                    group: {
                        myMember: {
                            permissions: ['group-instance-announcement-create']
                        }
                    }
                }
            })
        ).toBe(false);
    });
});
